from fastapi import APIRouter, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from app.memory.graph import audit
from app.transaction import Transaction

router = APIRouter(prefix="/api/v1/brief")


class Brief(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)
    version: int = Field(ge=0, le=2147483646)
    answers: list[str] = Field(max_length=4)


@router.get("", response_model=Brief)
def read_brief(tx: Transaction):
    db, workspace, actor, _ = tx
    row = db.execute(
        """SELECT version, answers FROM founder_brief WHERE workspace_id=%s AND actor=%s
           ORDER BY version DESC LIMIT 1""", (workspace, actor)
    ).fetchone()
    audit(tx, "brief.read", "private")
    return row or Brief(version=0, answers=[])


@router.post("", response_model=Brief)
def save_brief(body: Brief, tx: Transaction):
    db, workspace, actor, _ = tx
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (f"brief:{workspace}:{actor}",))
    current = Brief.model_validate(read_brief(tx))
    if not body.answers or any(not a or len(a) > 2000 or "\x00" in a for a in body.answers):
        raise HTTPException(422, "Each answer needs 1 to 2000 characters")
    if current.answers == body.answers and body.version in (current.version, current.version - 1):
        return current
    if body.version != current.version:
        raise HTTPException(409, "Reload the latest brief")
    if len(body.answers) not in (len(current.answers), len(current.answers) + 1):
        raise HTTPException(422, "Complete the next question first")
    row = db.execute(
        """INSERT INTO founder_brief(workspace_id, actor, version, answers)
           VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING version, answers""",
        (workspace, actor, current.version + 1, Jsonb(body.answers))
    ).fetchone()
    if not row:
        raise HTTPException(409, "Reload the latest brief")
    audit(tx, "brief.save", str(row["version"]))
    return row

