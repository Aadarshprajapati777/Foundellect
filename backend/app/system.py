import json
import os

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from app.connectors import digest
from app.membership import profile
from app.transaction import SystemTransaction

router = APIRouter()


class SweepItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    issue: str = Field(pattern=r"^[A-Z][A-Z0-9_]*-[1-9][0-9]*$", max_length=100)
    issue_id: str = Field(pattern=r"^\d{1,30}$")
    owner: str | None = Field(default=None, max_length=200)
    updated: str = Field(min_length=1, max_length=64)


class Sweep(BaseModel):
    model_config = ConfigDict(extra="forbid")
    issues: list[SweepItem] = Field(max_length=50)


@router.post("/sweep")
def sweep(body: Sweep, tx: SystemTransaction):
    """Queue private check-in suggestions for the workspace owner.

    Runs under a scheduled-trigger identity. Suggests, never sends: every
    suggestion still needs an explicit owner preview and approval.
    """
    db, workspace, _, _ = tx
    prefs = profile(tx)
    if not prefs or not prefs["project"]:
        return {"suggested": 0}
    owner_id = prefs["owner_id"]
    try:
        mapping = json.loads(os.getenv("SLACK_ASSIGNEES") or "{}")
    except ValueError:
        mapping = {}
    created = 0
    db.execute("SELECT set_config('app.actor',%s,true)", (owner_id,))
    for item in body.issues:
        if (item.issue.split("-")[0] != prefs["project"] or not item.owner
                or item.owner not in mapping):
            continue
        recent = db.execute("""
            SELECT 1 FROM connector_action WHERE workspace_id=%s AND actor=%s
            AND issue_id=%s AND kind='slack' AND (state='suggested'
                OR created_at>clock_timestamp()-interval '2 days'
                OR sent_at>clock_timestamp()-interval '2 days')
        """, (workspace, owner_id, item.issue_id)).fetchone()
        if recent:
            continue
        row = db.execute("""
            INSERT INTO connector_action(workspace_id,actor,issue,issue_id,kind,digest,target_hash,state)
            VALUES (%s,%s,%s,%s,'slack',%s,%s,'suggested')
            ON CONFLICT DO NOTHING RETURNING id
        """, (workspace, owner_id, item.issue, item.issue_id,
              digest(item.model_dump()), digest(item.owner))).fetchone()
        created += bool(row)
    return {"suggested": created}
