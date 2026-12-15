from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from app.transaction import Transaction

router = APIRouter(prefix="/api/v1/memory")
issue_pattern = r"^[1-9][0-9]{0,29}$"


class DecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    issue_id: str = Field(pattern=issue_pattern)
    issue_key: str = Field(pattern=r"^[A-Z][A-Z0-9_]*-[1-9][0-9]*$", max_length=100)
    source_updated: AwareDatetime
    statement: str = Field(min_length=1, max_length=500)
    rationale: str = Field(min_length=1, max_length=2000)
    supersedes: UUID | None


class Version(DecisionInput):
    model_config = ConfigDict(extra="ignore")
    id: UUID
    recorded_at: AwareDatetime


def audit(tx, action, issue_id, version_id=None):
    db, workspace, actor, correlation = tx
    db.execute("""
        INSERT INTO audit_event(workspace_id,actor,target,action,decision_id,correlation_id)
        VALUES (%s,%s,%s,%s,%s,%s)
    """, (workspace, actor, issue_id, action, version_id, correlation))


@router.get("/decisions", response_model=list[Version])
def history(tx: Transaction, issue_id: Annotated[str, Query(pattern=issue_pattern)],
            offset: Annotated[int, Query(ge=0, le=100000)] = 0):
    db, workspace, actor, _ = tx
    rows = db.execute("""
        SELECT * FROM decision_version WHERE workspace_id=%s AND actor=%s AND issue_id=%s
        ORDER BY recorded_at DESC, id DESC LIMIT 20 OFFSET %s
    """, (workspace, actor, issue_id, offset)).fetchall()
    audit(tx, "decision.read", issue_id)
    return rows


@router.post("/decisions", response_model=Version)
def record(value: DecisionInput, tx: Transaction, idempotency_key: Annotated[UUID, Header()]):
    db, workspace, actor, _ = tx
    # One root and one successor per version. Concurrent edits cannot fork the history.
    row = db.execute("""
        INSERT INTO decision_version(workspace_id,actor,request_id,issue_id,issue_key,
                                     source_updated,statement,rationale,supersedes)
        SELECT %s,%s,%s,%s,%s,%s,%s,%s,%s
        WHERE %s::uuid IS NULL OR EXISTS (
            SELECT 1 FROM decision_version WHERE workspace_id=%s AND actor=%s AND issue_id=%s AND id=%s
        )
        ON CONFLICT DO NOTHING RETURNING *
    """, (workspace, actor, idempotency_key, value.issue_id, value.issue_key, value.source_updated,
          value.statement, value.rationale, value.supersedes, value.supersedes,
          workspace, actor, value.issue_id, value.supersedes)).fetchone()
    if row:
        audit(tx, "decision.recorded", value.issue_id, row["id"])
    else:
        row = db.execute("""
            SELECT * FROM decision_version WHERE workspace_id=%s AND actor=%s AND request_id=%s
        """, (workspace, actor, idempotency_key)).fetchone()
        if not row or any(row[k] != v for k, v in value.model_dump().items()):
            raise HTTPException(409, "Decision changed. Review the latest version.")
    return row
