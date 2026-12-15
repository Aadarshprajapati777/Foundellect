import hashlib
import json
import os
from typing import Annotated, Literal
from uuid import UUID, uuid4

import psycopg
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.auth.forge import Identity, authenticate

app = FastAPI(title="Foundellect", dependencies=[Depends(authenticate)])
POLICY = 1


class Proposal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    issue: str = Field(pattern=r"^[A-Z][A-Z0-9_]*-[1-9][0-9]*$", max_length=100)
    issue_id: str = Field(pattern=r"^[0-9]{1,30}$")
    updated: str = Field(min_length=1, max_length=64)
    comment: str = Field(min_length=1, max_length=1000)

    def digest(self):
        return hashlib.sha256(json.dumps(self.model_dump(), sort_keys=True).encode()).hexdigest()


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["approve", "reject", "succeeded", "uncertain", "failed"]
    proposal: Proposal
    comment_id: str | None = Field(default=None, pattern=r"^[1-9][0-9]{0,29}$")

    @model_validator(mode="after")
    def check_receipt(self):
        if self.action == "succeeded" and not self.comment_id:
            raise ValueError("A Jira comment receipt is required")
        if self.comment_id and self.action not in ("succeeded", "uncertain"):
            raise ValueError("Unexpected comment receipt")
        return self


class Receipt(BaseModel):
    id: UUID
    status: str
    comment_id: str | None = None


@app.middleware("http")
async def correlate(request: Request, call_next):
    request.state.id = uuid4()
    response = await call_next(request)
    response.headers["X-Request-ID"] = str(request.state.id)
    return response


@app.exception_handler(psycopg.Error)
async def unavailable(request, error):
    return JSONResponse({"detail": "Approval storage unavailable"}, status_code=503)


def transact(user: Annotated[Identity, Depends(authenticate)], request: Request):
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, connect_timeout=4) as db:
        args = (user.environment, user.installation, user.site)
        db.execute("INSERT INTO workspace(environment,installation,site) VALUES (%s,%s,%s) "
                   "ON CONFLICT DO NOTHING", args)
        workspace = db.execute("SELECT id FROM workspace WHERE environment=%s AND installation=%s "
                               "AND site=%s", args).fetchone()["id"]
        db.execute("SELECT set_config('app.workspace_id',%s,true)", (str(workspace),))
        yield db, workspace, user.actor, request.state.id


# Commit the claim before returning control to the Jira writer.
Transaction = Annotated[tuple, Depends(transact, scope="function")]


def audit(tx, row, action, comment_id=None):
    db, workspace, actor, correlation = tx
    db.execute("INSERT INTO audit_event(workspace_id,actor,target,action,approval_id,correlation_id,comment_id)"
               " VALUES (%s,%s,%s,%s,%s,%s,%s)",
               (workspace, actor, row["payload"]["issue"], action, row["id"], correlation, comment_id))


@app.post("/api/v1/approvals", response_model=Receipt)
def prepare(proposal: Proposal, tx: Transaction, idempotency_key: Annotated[UUID, Header()]):
    db, workspace, actor, _ = tx
    row = db.execute("""
        INSERT INTO approval(workspace_id,requester,request_id,payload,digest,policy,status)
        VALUES (%s,%s,%s,%s,%s,%s,'pending')
        ON CONFLICT (workspace_id,requester,request_id) DO NOTHING RETURNING *
    """, (workspace, actor, idempotency_key, Jsonb(proposal.model_dump()), proposal.digest(), POLICY)).fetchone()
    if row:
        audit(tx, row, "pending")
    else:
        row = db.execute("SELECT * FROM approval WHERE workspace_id=%s AND requester=%s AND request_id=%s",
                         (workspace, actor, idempotency_key)).fetchone()
        if row["digest"] != proposal.digest():
            raise HTTPException(409, "Conflicting request")
    return row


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
    db.execute("UPDATE approval SET status=%s, approver=CASE WHEN %s='executing' THEN requester "
               "ELSE approver END WHERE id=%s AND workspace_id=%s AND requester=%s", (status, status, *args))
    audit(tx, row, status, decision.comment_id)
    return Receipt(id=approval_id, status=status, comment_id=decision.comment_id)
