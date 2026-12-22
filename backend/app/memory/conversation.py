from uuid import uuid4

from fastapi import APIRouter, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from app.memory.brief import read_brief
from app.memory.graph import FactInput, IngestRequest, audit, ingest
from app.memory.interview import QUESTIONS, Topic, configured, interview
from app.transaction import Transaction

router = APIRouter(prefix="/api/v1/brief/chat")


class Version(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    version: int = Field(ge=0)
    seed: int = Field(ge=0)


class Message(Version):
    message: str = Field(min_length=1, max_length=2000, pattern=r"^[^\x00]+$")
    target: Topic | None = None
    use_ai: bool = False


class Confirmation(Version):
    answers: dict[Topic, str]
    confirmed: bool


def history(tx):
    db, workspace, actor, _ = tx
    rows = db.execute(
        """SELECT version,message,reply,answers,mode FROM founder_turn
           WHERE workspace_id=%s AND actor=%s ORDER BY version DESC LIMIT 10""",
        (workspace, actor),
    ).fetchall()
    seed = 0
    if rows:
        version, answers = rows[0]["version"], rows[0]["answers"]
    else:
        brief = read_brief(tx)
        if isinstance(brief, BaseModel):
            brief = brief.model_dump()
        version, seed = 0, brief["version"]
        answers = dict(zip(QUESTIONS, brief["answers"]))
    published = db.execute("""SELECT count(*) AS total FROM memory_fact
        WHERE workspace_id=%s AND actor=%s AND status='active' AND source_type='confirmed_brief'
        AND entity_type='product_brief' AND (%s::jsonb ->> predicate)=value""",
        (workspace, actor, Jsonb(answers))).fetchone()["total"] == 4
    return dict(version=version, seed=seed, answers=answers, available=configured(),published=published,
                turns=[{k: r[k] for k in ("message", "reply", "mode")} for r in reversed(rows)])


@router.get("")
def load(tx: Transaction):
    audit(tx, "chat.read", "private")
    return history(tx)


def checked(tx, body):
    db, workspace, actor, _ = tx
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (f"brief:{workspace}:{actor}",))
    state = history(tx)
    if (body.version, body.seed) != (state["version"], state["seed"]):
        raise HTTPException(409, "Reload the conversation")
    return state


@router.post("")
def send(body: Message, tx: Transaction):
    db, workspace, actor, _ = tx
    state = checked(tx, body)
    prior = state["turns"][-1]["reply"] if state["turns"] else ""
    answers, reply, mode = interview(body.message, state["answers"], prior, body.target, body.use_ai)
    row = db.execute(
        """INSERT INTO founder_turn(workspace_id,actor,version,message,reply,answers,mode)
           VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING version""",
        (workspace, actor, body.version + 1, body.message, reply, Jsonb(answers), mode),
    ).fetchone()
    if not row:
        raise HTTPException(409, "Concurrent edit")
    audit(tx, "chat.turn", str(row["version"]))
    return history(tx)


@router.post("/publish")
def publish(body: Confirmation, tx: Transaction):
    state = checked(tx, body)
    if not body.confirmed or not (body.version or body.seed) or set(body.answers) != set(QUESTIONS):
        raise HTTPException(422, "Review all four answers")
    if body.answers != state["answers"]:
        raise HTTPException(409, "Review the current answers")
    facts = [FactInput(subject="Founder brief", predicate=key, value=value,
                       entity_type="product_brief", entity_key="founder",
                       source_type="confirmed_brief", source_id="founder",
                       source_ref={"version": body.version if body.version else f"form-{body.seed}"}, confidence=1)
             for key, value in body.answers.items()]
    ingest(IngestRequest(facts=facts), tx, uuid4())
    audit(tx, "chat.publish", str(body.version))
    return {"published": body.version}

