"""Author-scoped export and removal. Keep opaque replay receipts and revision links."""
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict

from app.membership import require_member
from app.memory.graph import Fact, audit
from app.transaction import Transaction

router = APIRouter(prefix="/api/v1/memory")


@router.get("/export", response_model=list[Fact])
def export_issue(tx: Transaction, issue: str, offset: int = Query(default=0, ge=0),
                 issue_id: str | None = Query(default=None, pattern="^[0-9]+$"),
                 limit: int = Query(default=100, ge=1, le=100)):
    require_member(tx)
    db, workspace, actor, _ = tx
    rows = db.execute("""SELECT *,true AS mine FROM memory_fact
        WHERE workspace_id=%s AND actor=%s AND entity_type='jira_issue' AND entity_key=%s
          AND (source_ref->>'issueId') IS NOT DISTINCT FROM %s
          AND status!='retracted' ORDER BY recorded_at,id LIMIT %s OFFSET %s""",
        (workspace, actor, issue, issue_id, limit, offset)).fetchall()
    audit(tx, "memory.export", issue)
    return rows


class Removal(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    issue: str
    issue_id: str | None = None
    confirmed: bool


@router.post("/facts/{fact_id}/remove")
def remove(fact_id: UUID, payload: Removal, tx: Transaction):
    require_member(tx)
    db, workspace, actor, _ = tx
    if not payload.confirmed:
        raise HTTPException(422, "Explicit confirmation required")
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (f"facts:{workspace}:{actor}",))
    row = db.execute("""UPDATE memory_fact SET status='retracted',subject='removed',predicate='removed',
        value='removed',source_type='removed',source_id='removed',source_ref='{}',owner=NULL,
        claim_key=NULL,embedding='{}',embedding_model=NULL,topics='{}',entities='[]',due_at=NULL,
        sentiment=NULL,entity_key=NULL,entity_type=NULL,confidence=0,fact_kind='fact'
        WHERE id=%s AND workspace_id=%s AND actor=%s AND entity_type='jira_issue'
        AND entity_key=%s AND (source_ref->>'issueId') IS NOT DISTINCT FROM %s
        AND status!='retracted' RETURNING id""",
        (fact_id, workspace, actor, payload.issue, payload.issue_id)).fetchone()
    if not row:
        raise HTTPException(404, "No matching personal fact")
    edges = db.execute("""DELETE FROM memory_edge WHERE workspace_id=%s AND fact_id=%s
        RETURNING from_entity_id,to_entity_id""", (workspace, fact_id)).fetchall()
    touched = list({node for edge in edges for node in edge.values()})
    if touched:
        db.execute("""DELETE FROM memory_entity e WHERE workspace_id=%s AND id=ANY(%s)
            AND NOT EXISTS (SELECT 1 FROM memory_edge WHERE from_entity_id=e.id OR to_entity_id=e.id)
            AND NOT EXISTS (SELECT 1 FROM memory_fact f WHERE f.workspace_id=e.workspace_id
              AND (f.entity_type=e.entity_type AND f.entity_key=e.entity_key OR
                f.entities @> jsonb_build_array(jsonb_build_object('type',e.entity_type,'key',e.entity_key))))""",
            (workspace, touched))
    audit(tx, "memory.remove", str(fact_id))
    return {"removed": fact_id}

