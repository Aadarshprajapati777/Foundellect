import hashlib
import json
from typing import Annotated, Literal
from uuid import UUID, uuid4
from app.memory.retrieval import content, embed, model, rank

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from psycopg.types.json import Jsonb

from app.transaction import Transaction
from app.membership import require_member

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
    topics: list[Annotated[str, Field(max_length=200)]] = Field(default_factory=list, max_length=20)
    entities: list[EntityRef] = Field(default_factory=list, max_length=20)
    sentiment: Literal["positive", "neutral", "negative"] | None = None
    due_at: AwareDatetime | None = None
    source_type: str = Field(min_length=1, max_length=50)
    source_id: str = Field(min_length=1, max_length=200)
    source_ref: dict = Field(default_factory=dict)
    confidence: float = Field(default=0.7, ge=0, le=1)
    observed_at: AwareDatetime | None = None
    claim_key: str | None = Field(default=None, min_length=1, max_length=120)
    owner: str | None = Field(default=None, min_length=1, max_length=200)
    supersedes: UUID | None = None


class Fact(FactInput):
    mine: bool = False
    model_config = ConfigDict(extra="ignore")
    id: UUID
    status: str
    recorded_at: AwareDatetime
    score: float | None = None
    related_via: list[str] = Field(default_factory=list)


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


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _event(fact):
    # Ignore transport/extraction metadata. Preserve the identity of repeated, independent sources.
    return digest([fact.source_type, fact.source_id, fact.entity_type, fact.entity_key,
                   fact.subject.casefold(), fact.predicate.casefold(), fact.claim_key,
                   fact.source_ref.get("issueId"),
                   fact.value, fact.owner, str(fact.due_at), fact.fact_kind,
                   fact.source_ref.get("version"), fact.source_ref.get("start"), str(fact.supersedes)])


def _previous(db, workspace, actor, fact):
    # Free-form notes, decisions and commitments are additive unless explicitly revised.
    if "extractor" in fact.source_ref and not fact.supersedes:
        return None
    if not (fact.supersedes or fact.claim_key or fact.predicate.casefold() in
            {"status", "launch_date", "due_date"} or fact.source_type == "confirmed_brief"):
        return None
    rows = db.execute(
        """SELECT * FROM memory_fact WHERE workspace_id=%s AND actor=%s AND status='active'
           AND lower(subject)=lower(%s) AND lower(predicate)=lower(%s)
           AND entity_type IS NOT DISTINCT FROM %s AND entity_key IS NOT DISTINCT FROM %s
           AND source_ref->>'issueId' IS NOT DISTINCT FROM %s
           AND claim_key IS NOT DISTINCT FROM %s
           AND (%s::uuid IS NULL OR id=%s)
           ORDER BY recorded_at DESC LIMIT 2""",
        (workspace, actor, fact.subject, fact.predicate, fact.entity_type, fact.entity_key,
         fact.source_ref.get("issueId"), fact.claim_key, fact.supersedes, fact.supersedes),
    ).fetchall()
    if len(rows) > 1 or (fact.supersedes and not rows):
        raise HTTPException(409, "Choose a current claim you authored")
    if rows and fact.observed_at and fact.observed_at < rows[0]["observed_at"]:
        raise HTTPException(409, "An older observation cannot replace the current claim")
    return rows[0] if rows else None


@router.post("/facts", response_model=IngestResult)
def ingest(payload: IngestRequest, tx: Transaction, idempotency_key: Annotated[UUID, Header()]):
    db, workspace, actor, _ = tx
    require_member(tx)
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (f"facts:{workspace}:{actor}",))
    key = (workspace, actor, idempotency_key)
    fingerprint = digest(payload.model_dump(mode="json"))
    batch = db.execute(
        "SELECT * FROM memory_batch WHERE workspace_id=%s AND actor=%s AND request_id=%s", key
    ).fetchone()
    if batch:
        if batch["digest"] != fingerprint:
            raise HTTPException(409, "Request ID already used for different facts")
        rows = db.execute("SELECT * FROM memory_fact WHERE workspace_id=%s AND actor=%s AND id=ANY(%s)",
                          (workspace, actor, batch["fact_ids"])).fetchall()
        by_id = {r["id"]: r for r in rows}
        if any(i not in by_id or by_id[i]["status"] == "retracted" for i in batch["fact_ids"]):
            raise HTTPException(410, "Memory removed")
        return IngestResult(items=[by_id[i] for i in batch["fact_ids"]], inserted=0,
                            superseded=0, deduped=len(batch["fact_ids"]))
    items = []
    inserted = superseded = 0
    for fact in payload.facts:
        event = _event(fact)
        dup = db.execute(
            """SELECT * FROM memory_fact WHERE workspace_id=%s AND actor=%s AND event_hash=%s
               ORDER BY recorded_at DESC LIMIT 1""", (workspace, actor, event)
        ).fetchone()
        if dup:
            if dup["status"] == "retracted":
                raise HTTPException(410, "Memory removed")
            items.append(dup)
            continue
        previous = _previous(db, workspace, actor, fact)
        if previous and fact.source_type == "confirmed_brief" and previous["value"] == fact.value:
            items.append(previous)
            continue
        row = db.execute(
            """INSERT INTO memory_fact(workspace_id,actor,subject,predicate,value,fact_kind,entity_type,entity_key,topics,entities,sentiment,due_at,
                 source_type,source_id,source_ref,confidence,observed_at,supersedes,request_id,claim_key,owner,event_hash)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,coalesce(%s,clock_timestamp()),%s,%s,%s,%s,%s)
               RETURNING *""",
            (workspace, actor, fact.subject, fact.predicate, fact.value, fact.fact_kind, fact.entity_type, fact.entity_key,
             fact.topics, Jsonb([e.model_dump() for e in fact.entities]), fact.sentiment, fact.due_at,
             fact.source_type, fact.source_id, Jsonb(fact.source_ref), fact.confidence, fact.observed_at,
             previous["id"] if previous else None, uuid4(), fact.claim_key, fact.owner, event),
        ).fetchone()
        inserted += 1
        if previous:
            db.execute("UPDATE memory_fact SET status='superseded' WHERE id=%s", (previous["id"],))
            superseded += 1
            previous_id = previous["id"]
            for prior in items:
                if prior["id"] == previous_id:
                    prior["status"] = "superseded"
        _link_entities(db, workspace, row["id"], fact)
        items.append(row)
    try:
        _index(db, [r for r in items if not r["embedding_model"]])
    except HTTPException as error:
        if error.status_code != 503:
            raise
        # Preserve approved facts for lexical search and retry via author backfill.
        audit(tx, "memory.index_deferred", str(len(items)))
    db.execute("INSERT INTO memory_batch(workspace_id,actor,request_id,digest,fact_ids) VALUES (%s,%s,%s,%s,%s)",
               (*key, fingerprint, [r["id"] for r in items]))
    audit(tx, "memory.ingest", f"{len(items)} facts")
    return IngestResult(items=items, inserted=inserted, superseded=superseded, deduped=len(items)-inserted)


def _index(db, rows):
    for row, vector in zip(rows, embed([content(r) for r in rows])):
        db.execute("UPDATE memory_fact SET embedding=%s,embedding_model=%s WHERE id=%s",
                   (vector, model(), row["id"]))


@router.post("/backfill")
def backfill(tx: Transaction):
    require_member(tx)
    db, workspace, actor, _ = tx
    rows = db.execute("""SELECT * FROM memory_fact WHERE workspace_id=%s AND actor=%s
        AND status!='retracted' AND embedding_model IS DISTINCT FROM %s
        ORDER BY recorded_at LIMIT 50 FOR UPDATE SKIP LOCKED""", (workspace, actor, model())).fetchall()
    _index(db, rows)
    audit(tx, "memory.backfill", str(len(rows)))
    return {"indexed": len(rows), "model": model()}


@router.get("/facts", response_model=list[Fact])
def list_facts(tx: Transaction,
               issue_id: Annotated[str | None, Query(pattern="^[0-9]+$")] = None,
               entity_type: Annotated[str | None, Query(max_length=50)] = None,
               entity_key: Annotated[str | None, Query(max_length=200)] = None,
               status: Annotated[str, Query(pattern="^(active|superseded|retracted|all)$")] = "active",
               limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 20):
    db, workspace, actor, _ = tx
    require_member(tx)
    clauses = ["workspace_id=%s","status!='retracted'"]
    params = [workspace]
    if issue_id:
        clauses.append("source_ref->>'issueId'=%s")
        params.append(issue_id)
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
    for row in rows:
        row["mine"] = row["actor"] == actor
    return rows


@router.get("/search", response_model=list[Fact])
def search(tx: Transaction,
           q: Annotated[str, Query(min_length=1, max_length=500)],
           issue_id: Annotated[str | None, Query(pattern="^[0-9]+$")] = None,
           entity_type: Annotated[str | None, Query(max_length=50)] = None,
           entity_key: Annotated[str | None, Query(max_length=200)] = None,
           status: Annotated[str, Query(pattern="^(active|superseded|retracted|all)$")] = "active",
           limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 20):
    db, workspace, _actor, _ = tx
    require_member(tx)
    clauses = ["workspace_id=%s","status!='retracted'"]
    params: list = [workspace]
    if issue_id:
        clauses.append("source_ref->>'issueId'=%s")
        params.append(issue_id)
    if status != "all":
        clauses.append("status=%s")
        params.append(status)
    if entity_type:
        clauses.append("entity_type=%s")
        params.append(entity_type)
    if entity_key:
        clauses.append("entity_key=%s")
        params.append(entity_key)
    rows = db.execute(
        f"SELECT * FROM memory_fact WHERE {' AND '.join(clauses)} ORDER BY recorded_at DESC LIMIT 1000",
        params,
    ).fetchall()
    audit(tx, "memory.search", entity_key or "facts")
    for row in rows:
        row["mine"] = row["actor"] == _actor
    return rank(rows, q, include_related=bool(issue_id and entity_key and entity_type == "jira_issue"))[:limit]
