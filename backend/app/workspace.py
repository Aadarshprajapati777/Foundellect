import os
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.membership import profile, role, seat
from app.memory.graph import audit
from app.memory.interview import configured
from app.transaction import Transaction

router = APIRouter(prefix="/api/v1/workspace")


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)
    version: int = Field(ge=0)


class Settings(Command):
    action: Literal["save"]
    company: str = Field(min_length=1, max_length=120, pattern=r"^[^\x00]+$")
    timezone: str = Field(min_length=1, max_length=100)
    project: str | None = Field(default=None, pattern=r"^[A-Z][A-Z0-9_]*$", max_length=100)


class Invitation(Command):
    action: Literal["invite"]
    account: str = Field(pattern=r"^[A-Za-z0-9:._-]{1,200}$")
    role: Literal["admin", "member"]


class Revoke(Command):
    action: Literal["revoke"]
    account: str = Field(pattern=r"^[A-Za-z0-9:._-]{1,200}$")


class Respond(Command):
    action: Literal["accept", "decline"]


def bootstrap_owner(tx):
    db, workspace, actor, _ = tx
    site = db.execute("SELECT site FROM workspace WHERE id=%s", (workspace,)).fetchone()["site"]
    owners = {entry.strip() for entry in os.getenv("WORKSPACE_OWNERS", "").split(",")}
    # "*" lets a distributed install make its first user the owner; explicit
    # site=account pairs still restrict who may complete first-time setup.
    return "*" in owners or f"{site}={actor}" in owners


@router.get("")
def read_workspace(tx: Transaction):
    db, workspace, actor, _ = tx
    settings = profile(tx)
    audit(tx, "workspace.read", "setup")
    result = dict(account=actor, version=0, role="guest", team=[], invitation=None,
                  company=None, timezone=None, project=None, ai_configured=configured())
    if not settings:
        if bootstrap_owner(tx):
            result["role"] = "owner"
        return result
    access = role(tx, settings)
    result.update(version=settings["version"], role=access)
    if access == "guest":
        own = seat(tx, actor)
        if own and own["state"] == "pending":
            result.update(invitation=own, company=settings["company"])
        return result
    result.update({key: settings[key] for key in ("company", "timezone", "project")})
    if access in ("owner", "admin"):
        result["team"] = db.execute(
            """SELECT account,role,expires_at,
               CASE WHEN state='pending' AND expires_at<=clock_timestamp() THEN 'expired'
                    ELSE state END AS state
               FROM workspace_seat WHERE workspace_id=%s AND state!='revoked'
               ORDER BY account""", (workspace,)
        ).fetchall()
    return result


@router.post("")
def change(body: Annotated[Settings | Invitation | Revoke | Respond, Field(discriminator="action")],
           tx: Transaction):
    db, workspace, actor, _ = tx
    settings = profile(tx, lock=True)
    if body.version != (settings["version"] if settings else 0):
        raise HTTPException(409, "Reload workspace")
    access = role(tx, settings) if settings else "guest"
    if isinstance(body, Settings):
        if not (access in ("owner", "admin") or (not settings and bootstrap_owner(tx))):
            raise HTTPException(403, "Setup restricted")
        if not db.execute("SELECT 1 FROM pg_timezone_names WHERE name=%s", (body.timezone,)).fetchone():
            raise HTTPException(422, "Unknown timezone")
        if not settings:
            row = db.execute(
                """INSERT INTO workspace_profile(workspace_id,owner_id,company,timezone,project)
                   VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING version""",
                (workspace, actor, body.company, body.timezone, body.project),
            ).fetchone()
            if not row:
                raise HTTPException(409, "Already set up")
        else:
            db.execute("UPDATE workspace_profile SET company=%s,timezone=%s,project=%s WHERE workspace_id=%s",
                       (body.company, body.timezone, body.project, workspace))
    elif isinstance(body, Respond):
        own = seat(tx, actor)
        if not own or own["state"] != "pending":
            raise HTTPException(403, "No pending invitation")
        db.execute("UPDATE workspace_seat SET state=%s WHERE workspace_id=%s AND account=%s",
                   ("active" if body.action == "accept" else "revoked", workspace, actor))
    else:
        if access not in ("owner", "admin") or body.account in (actor, settings["owner_id"]):
            raise HTTPException(403, "Cannot manage this account")
        previous = seat(tx, body.account)
        if access != "owner" and ((previous and previous["role"] == "admin")
                                  or getattr(body, "role", None) == "admin"):
            raise HTTPException(403, "Only owners manage admins")
        if isinstance(body, Invitation):
            if previous and previous["state"] in ("active", "pending"):
                raise HTTPException(409, "Already invited or active")
            db.execute(
                """INSERT INTO workspace_seat(workspace_id,account,role,state,expires_at)
                   VALUES (%s,%s,%s,'pending',clock_timestamp()+interval '7 days')
                   ON CONFLICT (workspace_id,account) DO UPDATE SET state='pending',
                   role=excluded.role, expires_at=excluded.expires_at""",
                (workspace, body.account, body.role),
            )
        else:
            if not previous or previous["state"] == "revoked":
                raise HTTPException(409, "Account inactive")
            db.execute("UPDATE workspace_seat SET state='revoked' WHERE workspace_id=%s AND account=%s",
                       (workspace, body.account))
    if settings:
        db.execute("UPDATE workspace_profile SET version=version+1 WHERE workspace_id=%s", (workspace,))
    audit(tx, "workspace." + body.action, getattr(body, "account", actor))
    return read_workspace(tx)

