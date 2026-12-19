import hashlib
import re
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from psycopg.types.json import Jsonb

from app.transaction import Transaction

router = APIRouter(prefix="/api/v1/memory")
MAX_LIMIT = 50
FactKind = Literal["fact", "decision", "commitment", "risk", "status", "preference"]


class EntityRef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: str = Field(min_length=1, max_length=50)
    key: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)


class FactInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    subject: str = Field(min_length=1, max_length=200)
    predicate: str = Field(min_length=1, max_length=120)
    value: str = Field(min_length=1, max_length=2000)
    fact_kind: FactKind = "fact"
    entity_type: str | None = Field(default=None, max_length=50)
    entity_key: str | None = Field(default=None, max_length=200)
    topics: list[str] = Field(default_factory=list, max_length=20)
    entities: list[EntityRef] = Field(default_factory=list, max_length=20)
    sentiment: Literal["positive", "neutral", "negative"] | None = None
    due_at: AwareDatetime | None = None
    source_type: str = Field(min_length=1, max_length=50)
    source_id: str = Field(min_length=1, max_length=200)
    source_ref: dict = Field(default_factory=dict)
    confidence: float = Field(default=0.7, ge=0, le=1)
    observed_at: AwareDatetime | None = None
    supersedes: UUID | None = None


class Fact(FactInput):
    model_config = ConfigDict(extra="ignore")
    id: UUID
    status: str
    recorded_at: AwareDatetime
    score: float | None = None


class IngestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    facts: list[FactInput] = Field(min_length=1, max_length=100)


class IngestResult(BaseModel):
    items: list[Fact]
    inserted: int
    superseded: int
    deduped: int


class ExtractRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    text: str = Field(min_length=1, max_length=10000)
    source_type: str = Field(min_length=1, max_length=50)
    source_id: str = Field(min_length=1, max_length=200)
    subject: str = Field(default="project", min_length=1, max_length=200)
    entity_type: str | None = Field(default=None, max_length=50)
    entity_key: str | None = Field(default=None, max_length=200)
    source_ref: dict = Field(default_factory=dict)


def _norm(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip().lower())


def _fingerprint(fact: FactInput) -> str:
    raw = "|".join([_norm(fact.subject), _norm(fact.predicate), _norm(fact.value), _norm(fact.source_type), _norm(fact.source_id)])
    return hashlib.sha256(raw.encode()).hexdigest()


def audit(tx, action, target, fact_id=None):
    db, workspace, actor, correlation = tx
    db.execute(
        """INSERT INTO audit_event(workspace_id,actor,target,action,correlation_id)
           VALUES (%s,%s,%s,%s,%s)""",
        (workspace, actor, target[:200], action, correlation),
    )


def _upsert_entity(db, workspace_id, ref: EntityRef):
    return db.execute(
        """INSERT INTO memory_entity(workspace_id,entity_type,entity_key,name,metadata)
           VALUES (%s,%s,%s,%s,%s)
           ON CONFLICT (workspace_id,entity_type,entity_key)
           DO UPDATE SET name=EXCLUDED.name, updated_at=clock_timestamp()
           RETURNING id""",
        (workspace_id, ref.type, ref.key, ref.name, Jsonb({"name": ref.name})),
    ).fetchone()["id"]


def _link_entities(db, workspace_id, fact_id, fact: FactInput):
    if not fact.entities:
        return
    ids = []
    for ref in fact.entities:
        ids.append((ref, _upsert_entity(db, workspace_id, ref)))
    for i, (from_ref, from_id) in enumerate(ids):
        for to_ref, to_id in ids[i + 1:]:
            db.execute(
                """INSERT INTO memory_edge(workspace_id,from_entity_id,to_entity_id,relation,fact_id,confidence,observed_at)
                   VALUES (%s,%s,%s,%s,%s,%s,coalesce(%s,clock_timestamp()))
                   ON CONFLICT DO NOTHING""",
                (workspace_id, from_id, to_id, fact.predicate[:120], fact_id, fact.confidence, fact.observed_at),
            )
    # also link main entity to mentioned entities
    if fact.entity_type and fact.entity_key:
        root = _upsert_entity(db, workspace_id, EntityRef(type=fact.entity_type, key=fact.entity_key, name=fact.entity_key))
        for ref, ent_id in ids:
            if ent_id == root:
                continue
            db.execute(
                """INSERT INTO memory_edge(workspace_id,from_entity_id,to_entity_id,relation,fact_id,confidence,observed_at)
                   VALUES (%s,%s,%s,%s,%s,%s,coalesce(%s,clock_timestamp()))
                   ON CONFLICT DO NOTHING""",
                (workspace_id, root, ent_id, "mentions", fact_id, fact.confidence, fact.observed_at),
            )


def _find_duplicate(db, workspace_id, actor, fact: FactInput):
    return db.execute(
        """SELECT * FROM memory_fact
           WHERE workspace_id=%s AND actor=%s AND status='active'
             AND lower(subject)=%s AND lower(predicate)=%s AND lower(value)=%s
             AND source_type=%s AND source_id=%s
           ORDER BY recorded_at DESC LIMIT 1""",
        (workspace_id, actor, _norm(fact.subject), _norm(fact.predicate), _norm(fact.value), fact.source_type, fact.source_id),
    ).fetchone()


def _supersede_conflicts(db, workspace_id, actor, fact: FactInput, new_id: UUID):
    # supersede active facts for same subject+predicate (+entity when present) with different value
    params: list = [workspace_id, actor, _norm(fact.subject), _norm(fact.predicate), _norm(fact.value), new_id]
    entity_clause = ""
    if fact.entity_type and fact.entity_key:
        entity_clause = " AND entity_type=%s AND entity_key=%s"
        params.extend([fact.entity_type, fact.entity_key])
    rows = db.execute(
        f"""UPDATE memory_fact SET status='superseded'
            WHERE workspace_id=%s AND actor=%s AND status='active'
              AND lower(subject)=%s AND lower(predicate)=%s AND lower(value) <> %s
              AND id <> %s {entity_clause}
            RETURNING id""",
        params,
    ).fetchall()
    return len(rows)


@router.post("/facts", response_model=IngestResult)
def ingest(payload: IngestRequest, tx: Transaction, idempotency_key: Annotated[UUID, Header()]):
    db, workspace, actor, _ = tx
    items = []
    inserted = superseded = deduped = 0
    for idx, fact in enumerate(payload.facts):
        req_id = idempotency_key if len(payload.facts) == 1 else UUID(hashlib.sha256(f"{idempotency_key}:{idx}:{_fingerprint(fact)}".encode()).hexdigest()[:32])
        existing_req = db.execute(
            "SELECT * FROM memory_fact WHERE workspace_id=%s AND actor=%s AND request_id=%s",
            (workspace, actor, req_id),
        ).fetchone()
        if existing_req:
            items.append(existing_req)
            deduped += 1
            continue
        dup = _find_duplicate(db, workspace, actor, fact)
        if dup:
            items.append(dup)
            deduped += 1
            continue
        row = db.execute(
            """INSERT INTO memory_fact(workspace_id,actor,subject,predicate,value,fact_kind,entity_type,entity_key,topics,entities,sentiment,due_at,
                 source_type,source_id,source_ref,confidence,observed_at,supersedes,request_id)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,coalesce(%s,clock_timestamp()),%s,%s)
               RETURNING *""",
            (workspace, actor, fact.subject, fact.predicate, fact.value, fact.fact_kind, fact.entity_type, fact.entity_key,
             fact.topics, Jsonb([e.model_dump() for e in fact.entities]), fact.sentiment, fact.due_at,
             fact.source_type, fact.source_id, Jsonb(fact.source_ref), fact.confidence, fact.observed_at, fact.supersedes, req_id),
        ).fetchone()
        inserted += 1
        if fact.supersedes:
            db.execute("UPDATE memory_fact SET status='superseded' WHERE workspace_id=%s AND id=%s AND status='active'", (workspace, fact.supersedes))
            superseded += 1
        superseded += _supersede_conflicts(db, workspace, actor, fact, row["id"])
        _link_entities(db, workspace, row["id"], fact)
        items.append(row)
    audit(tx, "memory.ingest", f"{len(items)} facts")
    return IngestResult(items=items, inserted=inserted, superseded=superseded, deduped=deduped)


@router.get("/facts", response_model=list[Fact])
def list_facts(tx: Transaction,
               entity_type: Annotated[str | None, Query(max_length=50)] = None,
               entity_key: Annotated[str | None, Query(max_length=200)] = None,
               status: Annotated[str, Query(pattern="^(active|superseded|retracted|all)$")] = "active",
               limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 20):
    db, workspace, actor, _ = tx
    clauses = ["workspace_id=%s"]
    params = [workspace]
    if status != "all":
        clauses.append("status=%s")
        params.append(status)
    if entity_type:
        clauses.append("entity_type=%s")
        params.append(entity_type)
    if entity_key:
        clauses.append("entity_key=%s")
        params.append(entity_key)
    params.append(limit)
    rows = db.execute(
        f"""SELECT *, NULL::float AS score FROM memory_fact WHERE {' AND '.join(clauses)}
            ORDER BY recorded_at DESC, id DESC LIMIT %s""",
        params,
    ).fetchall()
    audit(tx, "memory.list", entity_key or entity_type or "facts")
    return rows


@router.get("/search", response_model=list[Fact])
def search(tx: Transaction,
           q: Annotated[str, Query(min_length=1, max_length=500)],
           entity_type: Annotated[str | None, Query(max_length=50)] = None,
           entity_key: Annotated[str | None, Query(max_length=200)] = None,
           status: Annotated[str, Query(pattern="^(active|superseded|retracted|all)$")] = "active",
           limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 20):
    db, workspace, _actor, _ = tx
    clauses = ["workspace_id=%s"]
    params: list = [workspace]
    if status != "all":
        clauses.append("status=%s")
        params.append(status)
    if entity_type:
        clauses.append("entity_type=%s")
        params.append(entity_type)
    if entity_key:
        clauses.append("entity_key=%s")
        params.append(entity_key)
    # Hybrid ranking: full-text + token match + confidence + recency decay (30-day window).
    # Embedding cosine can be added when embeddings are populated (pgvector-ready column exists).
    like = f"%{q.lower()}%"
    sql = f"""
        SELECT *,
          (
            ts_rank(
              to_tsvector('simple', coalesce(subject,'') || ' ' || coalesce(predicate,'') || ' ' || coalesce(value,'') || ' ' || coalesce(array_to_string(topics,' '),'' ) || ' ' || coalesce(entity_key,'')),
              plainto_tsquery('simple', %s)
            ) * 3
            + CASE WHEN lower(value) LIKE %s THEN 1.0 ELSE 0 END
            + CASE WHEN lower(subject) LIKE %s OR lower(predicate) LIKE %s OR lower(coalesce(entity_key,'')) LIKE %s THEN 0.5 ELSE 0 END
            + confidence * 0.2
            + GREATEST(0, 1 - EXTRACT(EPOCH FROM (clock_timestamp() - recorded_at)) / 86400 / 30) * 0.3
          ) AS score
        FROM memory_fact
        WHERE {' AND '.join(clauses)}
          AND (
            to_tsvector('simple', coalesce(subject,'') || ' ' || coalesce(predicate,'') || ' ' || coalesce(value,'') || ' ' || coalesce(array_to_string(topics,' '),'' ) || ' ' || coalesce(entity_key,''))
              @@ plainto_tsquery('simple', %s)
            OR lower(value) LIKE %s
            OR lower(subject) LIKE %s
            OR lower(predicate) LIKE %s
            OR lower(coalesce(entity_key,'')) LIKE %s
            OR lower(array_to_string(topics,' ')) LIKE %s
          )
        ORDER BY score DESC, recorded_at DESC
        LIMIT %s
    """
    rows = db.execute(sql, [q, like, like, like, like, *params, q, like, like, like, like, like, limit]).fetchall()
    audit(tx, "memory.search", q[:200])
    return rows


_SENTENCE = re.compile(r"(?<=[.!?])\s+|\n+")
_DECISION = re.compile(r"\b(decided|decision|chose|choose|will use|agreed)\b", re.I)
_COMMIT = re.compile(r"\b(will|must|should|need to|by\s+\w+\s+\d{1,2}|\d{4}-\d{2}-\d{2})\b", re.I)
_RISK = re.compile(r"\b(risk|blocked|blocker|delay|slip|concern|problem)\b", re.I)


@router.post("/extract", response_model=IngestResult)
def extract(payload: ExtractRequest, tx: Transaction, idempotency_key: Annotated[UUID, Header()]):
    # Deterministic extraction fallback (no external LLM required). Produces auditable structured facts.
    parts = [p.strip() for p in _SENTENCE.split(payload.text) if p.strip()]
    facts: list[FactInput] = []
    for i, part in enumerate(parts[:20]):
        kind: FactKind = "fact"
        predicate = "stated"
        if _DECISION.search(part):
            kind, predicate = "decision", "decided"
        elif _RISK.search(part):
            kind, predicate = "risk", "reported_risk"
        elif _COMMIT.search(part):
            kind, predicate = "commitment", "committed"
        facts.append(FactInput(
            subject=payload.subject,
            predicate=predicate,
            value=part[:2000],
            fact_kind=kind,
            entity_type=payload.entity_type,
            entity_key=payload.entity_key,
            source_type=payload.source_type,
            source_id=payload.source_id,
            source_ref={**payload.source_ref, "extractor": "deterministic-v1", "index": i},
            confidence=0.55 if kind == "fact" else 0.65,
        ))
    if not facts:
        raise HTTPException(400, "No extractable facts found")
    return ingest(IngestRequest(facts=facts), tx, idempotency_key)
