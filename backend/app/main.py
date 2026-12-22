import hashlib
import json
import os
from typing import Annotated, Literal
from uuid import UUID, uuid4

import psycopg
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from psycopg.types.json import Jsonb
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from app.auth.forge import authenticate, authenticate_system
from app.connectors import router as connectors
from app.github import router as github
from app.membership import require_member
from app.system import router as system
from app.memory.decisions import router as decisions
from app.memory.graph import router as memory_graph
from app.memory.review import router as memory_review
from app.memory.lifecycle import router as memory_lifecycle
from app.memory.brief import router as brief
from app.memory.conversation import router as conversation
from app.transaction import Transaction
from app.workspace import router as workspace_router

app = FastAPI(
    title="Foundellect", dependencies=[Depends(authenticate)],
    openapi_url=None if os.getenv("PUBLIC_REMOTE") == "true" else "/openapi.json",
)
app.include_router(decisions)
app.include_router(memory_graph)
app.include_router(memory_review)
app.include_router(memory_lifecycle)
app.include_router(brief)
app.include_router(conversation)
app.include_router(workspace_router)
app.include_router(connectors)
app.include_router(github)
# Scheduled-trigger calls carry no user principal; mount separately so the
# global user-authentication dependency does not reject them.
system_app = FastAPI(dependencies=[Depends(authenticate_system)], openapi_url=None)
system_app.include_router(system)
app.mount("/system", system_app)
POLICY = 1


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid")
    issue: str = Field(pattern=r"^[A-Z][A-Z0-9_]*-[1-9][0-9]*$", max_length=100)
    issue_id: str = Field(pattern=r"^[0-9]{1,30}$")
    updated: str = Field(min_length=1, max_length=64)

    def digest(self):
        return hashlib.sha256(json.dumps(self.model_dump(), sort_keys=True).encode()).hexdigest()


class Proposal(Source):
    comment: str = Field(min_length=1, max_length=1000)


class Subtask(Source):
    fact_id: str = Field(pattern=r"^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$")
    type_id: str = Field(pattern=r"^[0-9]{1,30}$")
    content_digest: str = Field(pattern=r"^[a-f0-9]{64}$")

    def check_source(self, tx):
        require_member(tx)
        db, workspace, _, _ = tx
        if not db.execute("""
            SELECT id FROM memory_fact WHERE workspace_id=%s AND id=%s AND status='active'
            AND entity_type='jira_issue' AND entity_key=%s AND source_ref->>'issueId'=%s
            FOR UPDATE
        """, (workspace, self.fact_id, self.issue, self.issue_id)).fetchone():
            raise HTTPException(409, "Source changed")


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["approve", "reject", "succeeded", "uncertain", "failed"]
    proposal: Proposal | Subtask
    created_issue: str | None = Field(default=None, pattern=r"^[A-Z][A-Z0-9_]*-[1-9][0-9]*$", max_length=100)
    comment_id: str | None = Field(default=None, pattern=r"^[1-9][0-9]{0,29}$")

    @model_validator(mode="after")
    def check_receipt(self):
        task = isinstance(self.proposal, Subtask)
        if (task and self.comment_id) or (not task and self.created_issue):
            raise ValueError("Wrong receipt type")
        if self.created_issue and (self.created_issue == self.proposal.issue or
                                   self.created_issue.split("-")[0] != self.proposal.issue.split("-")[0]):
            raise ValueError("Invalid child key")
        receipt = self.created_issue or self.comment_id
        if self.action == "succeeded" and not receipt:
            raise ValueError("A Jira receipt is required")
        if receipt and self.action not in ("succeeded", "uncertain"):
            raise ValueError("Unexpected receipt")
        return self


class Receipt(BaseModel):
    id: UUID
    status: str
    comment_id: str | None = None
    created_issue: str | None = None


@app.middleware("http")
async def correlate(request: Request, call_next):
    request.state.id = uuid4()
    response = await call_next(request)
    response.headers["X-Request-ID"] = str(request.state.id)
    return response


@app.exception_handler(psycopg.Error)
async def unavailable(request, error):
    return JSONResponse({"detail": "Workspace storage unavailable"}, status_code=503)


def audit(tx, row, action, comment_id=None, created_issue=None):
    db, workspace, actor, correlation = tx
    db.execute("INSERT INTO audit_event(workspace_id,actor,target,action,approval_id,correlation_id,comment_id,created_issue)"
               " VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
               (workspace, actor, row["payload"]["issue"], action, row["id"], correlation, comment_id, created_issue))


@app.post("/api/v1/approvals", response_model=Receipt)
def prepare(proposal: Proposal | Subtask, tx: Transaction, idempotency_key: Annotated[UUID, Header()]):
    db, workspace, actor, _ = tx
    if isinstance(proposal, Subtask):
        proposal.check_source(tx)
        if db.execute("""SELECT 1 FROM approval WHERE workspace_id=%s AND payload->>'fact_id'=%s
                         AND status IN ('executing','uncertain','succeeded')""",
                      (workspace, proposal.fact_id)).fetchone():
            raise HTTPException(409, "Check existing Jira work")
    row = db.execute("""
        INSERT INTO approval(workspace_id,requester,request_id,payload,digest,policy,status)
        VALUES (%s,%s,%s,%s,%s,%s,'pending')
        ON CONFLICT (workspace_id,requester,request_id) DO NOTHING RETURNING *
    """, (workspace, actor, idempotency_key, Jsonb(proposal.model_dump()), proposal.digest(), POLICY)).fetchone()
    if row:
        audit(tx, row, "pending")
    else:
        row = db.execute("SELECT *, expires_at <= clock_timestamp() AS expired FROM approval WHERE workspace_id=%s AND requester=%s AND request_id=%s FOR UPDATE",
                         (workspace, actor, idempotency_key)).fetchone()
        if row["digest"] != proposal.digest():
            raise HTTPException(409, "Conflicting request")
        if row["status"] == "pending" and row["expired"]:
            db.execute("UPDATE approval SET status='expired' WHERE id=%s", (row["id"],))
            row["status"] = "expired"
            audit(tx, row, "expired")
    return row


class ApprovalEvent(BaseModel):
    approval_id: UUID
    action: str
    occurred_at: AwareDatetime
    comment_id: str | None
    created_issue: str | None
    fact_id: str | None


@app.get("/api/v1/approvals/history", response_model=list[ApprovalEvent])
def approval_history(issue_id: str, tx: Transaction):
    db, workspace, actor, _ = tx
    return db.execute("""
        SELECT e.approval_id,e.action,e.occurred_at,e.comment_id,e.created_issue,a.payload->>'fact_id' AS fact_id
        FROM approval a JOIN audit_event e ON e.approval_id=a.id AND e.workspace_id=a.workspace_id
        WHERE a.workspace_id=%s AND a.requester=%s AND e.actor=%s AND a.payload->>'issue_id'=%s
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 30
    """, (workspace, actor, actor, issue_id)).fetchall()


@app.post("/api/v1/approvals/{approval_id}", response_model=Receipt)
def transition(approval_id: UUID, decision: Decision, tx: Transaction):
    db, workspace, actor, _ = tx
    args = (approval_id, workspace, actor)
    row = db.execute("SELECT *, expires_at <= clock_timestamp() AS expired FROM approval "
                     "WHERE id=%s AND workspace_id=%s AND requester=%s FOR UPDATE", args).fetchone()
    if not row:
        raise HTTPException(404, "Approval unavailable")
    status = decision.action
    if status in ("approve", "reject"):
        if row["status"] != "pending":
            raise HTTPException(409, "Approval already used")
        if (row["expired"] or row["policy"] != POLICY or row["digest"] != decision.proposal.digest()
                or row["payload"] != decision.proposal.model_dump()):
            status = "expired"
        else:
            status = "executing" if status == "approve" else "rejected"
    elif (row["status"] != "executing" or row["approver"] != actor
          or decision.proposal.digest() != row["digest"]):
        raise HTTPException(409, "No matching execution")
    if status == "executing" and isinstance(decision.proposal, Subtask):
        decision.proposal.check_source(tx)
    try:
        db.execute("UPDATE approval SET status=%s, approver=CASE WHEN %s='executing' THEN requester "
                   "ELSE approver END WHERE id=%s AND workspace_id=%s AND requester=%s", (status, status, *args))
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "Task already claimed")
    audit(tx, row, status, decision.comment_id, decision.created_issue)
    return Receipt(id=approval_id, status=status, comment_id=decision.comment_id, created_issue=decision.created_issue)
