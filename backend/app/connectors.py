import hashlib
import json
import os
import re
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

import httpx
import psycopg
from fastapi import APIRouter, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from app.membership import profile, role
from app.transaction import Transaction

router = APIRouter(prefix="/api/v1/connectors")
REGIONS = {"us-east-1", "us-west-2", "eu-central-1", "ap-northeast-1"}
MEET = re.compile(r"https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}")


class Context(BaseModel):
    model_config = ConfigDict(extra="forbid")
    issue: str = Field(pattern=r"^[A-Z][A-Z0-9_]*-[1-9][0-9]*$", max_length=100)
    issue_id: str = Field(pattern=r"^\d{1,30}$")
    updated: str = Field(min_length=1, max_length=64)
    owner: str | None = Field(default=None, max_length=200)


class Proposal(Context):
    kind: Literal["meeting", "slack"]
    meeting_url: str | None = Field(default=None, max_length=150)
    consent: Literal[True]


def settings(tx, context):
    db, workspace, _, _ = tx
    site = db.execute("SELECT site FROM workspace WHERE id=%s", (workspace,)).fetchone()["site"]
    prefs = profile(tx)
    if (str(site) != os.getenv("CONNECTOR_SITE_ID") or not prefs or role(tx, prefs) != "owner"
            or prefs["project"] != context.issue.split("-")[0]):
        raise HTTPException(403, "Only the configured owner and mapped project can use connectors")
    region = os.getenv("RECALL_REGION", "")
    try:
        mapping = json.loads(os.getenv("SLACK_ASSIGNEES") or "{}")
    except ValueError:
        mapping = {}
    recipient = mapping.get(context.owner) if context.owner and isinstance(mapping, dict) else None
    return {
        "meeting": region if region in REGIONS and os.getenv("RECALL_API_KEY") else None,
        "slack": recipient if isinstance(recipient, str) and re.fullmatch(r"[UW][A-Z0-9]{7,}", recipient)
        and os.getenv("SLACK_BOT_TOKEN") and os.getenv("SLACK_TEAM_ID") else None,
    }


def plan(body, cfg):
    target = cfg[body.kind]
    if not target:
        raise HTTPException(409, "Provider or recipient not configured")
    if body.kind == "meeting":
        if not MEET.fullmatch(body.meeting_url or ""):
            raise HTTPException(422, "Use a Google Meet URL without query parameters")
        return body.meeting_url, f"Send Foundellect Notetaker to {body.meeting_url} now via Recall.ai ({target}). Record and transcribe this call."
    if body.meeting_url:
        raise HTTPException(422, "Unexpected meeting")
    message = (f"Foundellect check-in for {body.issue}: What changed, what is blocked, and what help or skills "
               "do you need for the next step? Reply in this thread. Your reply may be reviewed by the workspace "
               "owner and shared in Jira. Please omit confidential information.")
    return target, message


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def fingerprint(body, target, message):
    return digest([body.model_dump(), target, message, os.getenv("SLACK_TEAM_ID") if body.kind == "slack" else None])


@router.post("/status")
def status(body: Context, tx: Transaction):
    cfg = settings(tx, body)
    db, workspace, actor, _ = tx
    rows = db.execute("""SELECT id,kind,state,sent_at FROM connector_action
        WHERE workspace_id=%s AND actor=%s AND issue_id=%s AND issue=%s AND sent_at IS NOT NULL
        ORDER BY sent_at DESC LIMIT 10""", (workspace, actor, body.issue_id, body.issue)).fetchall()
    suggested = db.execute("""SELECT id,kind,created_at FROM connector_action
        WHERE workspace_id=%s AND actor=%s AND issue_id=%s AND issue=%s AND state='suggested'
        ORDER BY created_at LIMIT 5""", (workspace, actor, body.issue_id, body.issue)).fetchall()
    return {**cfg, "history": rows, "suggested": suggested}


@router.post("/preview")
def preview(body: Proposal, tx: Transaction):
    target, message = plan(body, settings(tx, body))
    db, workspace, actor, _ = tx
    row = db.execute("""INSERT INTO connector_action(workspace_id,actor,issue,issue_id,kind,digest,target_hash)
        VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (workspace, actor, body.issue, body.issue_id, body.kind, fingerprint(body, target, message), digest(target))).fetchone()
    db.execute("""DELETE FROM connector_action WHERE workspace_id=%s AND actor=%s
                  AND issue_id=%s AND issue=%s AND kind=%s AND state='suggested'""",
               (workspace, actor, body.issue_id, body.issue, body.kind))
    return {"id":row["id"], "target":target, "message":message}


def slack(method, **params):
    headers = {"Authorization":"Bearer "+os.environ["SLACK_BOT_TOKEN"]}
    url = "https://slack.com/api/"+method
    response = (httpx.post(url, headers=headers, json=params, timeout=5) if method=="chat.postMessage"
                else httpx.get(url, headers=headers, params=params, timeout=5))
    response.raise_for_status()
    return response.json()


def check_team():
    auth = slack("auth.test")
    if not auth.get("ok") or auth.get("team_id") != os.environ["SLACK_TEAM_ID"]:
        raise ValueError("Wrong Slack workspace")


def recall(region, bot=None, meeting_url=None):
    url = f"https://{region}.recall.ai/api/v1/bot/"
    headers = {"Authorization":os.environ["RECALL_API_KEY"]}
    if bot:
        response = httpx.get(url+str(UUID(bot))+"/", headers=headers, timeout=6)
    else:
        response = httpx.post(url, headers=headers, timeout=6, json={
            "meeting_url":meeting_url, "bot_name":"Foundellect Notetaker",
            "recording_config":{"transcript":{"provider":{"recallai_streaming":{
                "mode":"prioritize_accuracy", "language_code":"en"}}}}
        })
    response.raise_for_status()
    return response.json()


def dispatch(body, target, message, cfg):
    if body.kind == "meeting":
        bot = recall(cfg["meeting"], meeting_url=target)
        return {"bot":str(UUID(bot["id"])), "region":cfg["meeting"]}
    check_team()
    data = slack("chat.postMessage", channel=target, text=message, mrkdwn=False, unfurl_links=False, unfurl_media=False)
    if data.get("ok") is False:
        return None
    if data.get("ok") and data["channel"].startswith("D") and data["ts"]:
        return {"channel":data["channel"], "ts":data["ts"], "recipient":target, "team":os.environ["SLACK_TEAM_ID"]}
    raise ValueError("No receipt")


@router.post("/approve/{action_id}")
def approve(action_id: UUID, body: Proposal, tx: Transaction):
    cfg = settings(tx, body)
    target, message = plan(body, cfg)
    db, workspace, actor, _ = tx
    try:
        claim = db.execute("""UPDATE connector_action SET state='sending',sent_at=clock_timestamp()
            WHERE id=%s AND workspace_id=%s AND actor=%s AND state='pending'
            AND digest=%s AND created_at>clock_timestamp()-interval '10 minutes' RETURNING id""",
            (action_id, workspace, actor, fingerprint(body,target,message))).fetchone()
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "Already contacted today") from None
    if not claim:
        raise HTTPException(409, "Changed, expired or used")
    # A crash after dispatch must never roll back the single-use claim.
    db.commit()
    receipt = None
    try:
        receipt = dispatch(body, target, message, cfg)
        state = "accepted" if receipt else "declined"
    except (httpx.HTTPError, KeyError, ValueError, TypeError, AttributeError):
        state = "uncertain"
    db.execute("SELECT set_config('app.workspace_id',%s,true), set_config('app.actor',%s,true)", (str(workspace), actor))
    db.execute("UPDATE connector_action SET state=%s,receipt=%s WHERE id=%s AND workspace_id=%s AND actor=%s",
               (state, Jsonb(receipt), action_id, workspace, actor))
    return {"state":state}


def transcript(receipt):
    bot = recall(receipt["region"], bot=receipt["bot"])
    recordings = bot.get("recordings") or []
    if not recordings:
        return ""
    media = recordings[-1].get("media_shortcuts", {}).get("transcript") or {}
    url = (media.get("data") or {}).get("download_url")
    if not url:
        return ""
    parts = urlsplit(url)
    if (parts.scheme != "https" or parts.username or parts.password or parts.port or
            not re.fullmatch(r"recallai[a-z0-9.-]*\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com", parts.hostname or "")):
        raise ValueError("Unexpected download origin")
    # Fetch only Recall's presigned artifact; never forward the API Authorization header.
    with httpx.stream("GET",url,timeout=6,follow_redirects=False) as response:
        response.raise_for_status()
        raw = bytearray()
        for chunk in response.iter_bytes():
            raw.extend(chunk)
            if len(raw)>5_000_000:
                raise ValueError("Transcript too large")
    lines = []
    for turn in json.loads(raw):
        speaker = (turn.get("participant") or {}).get("name") or "Speaker"
        words = " ".join(word["text"] for word in turn["words"])
        if words.strip():
            lines.append(f"{speaker}: {words}")
    return "\n".join(lines)


@router.post("/read/{action_id}")
def read(action_id: UUID, body: Context, tx: Transaction):
    cfg = settings(tx, body)
    db, workspace, actor, _ = tx
    action = db.execute("""SELECT receipt,kind FROM connector_action WHERE id=%s AND workspace_id=%s
        AND actor=%s AND issue=%s AND issue_id=%s AND state='accepted'""",
        (action_id, workspace, actor, body.issue, body.issue_id)).fetchone()
    if not action:
        raise HTTPException(404, "Receipt unavailable")
    receipt = action["receipt"]
    try:
        if action["kind"] == "meeting":
            if cfg["meeting"] != receipt["region"]:
                raise HTTPException(409, "Meeting configuration changed")
            text = transcript(receipt)
        else:
            if cfg["slack"] != receipt["recipient"] or os.getenv("SLACK_TEAM_ID") != receipt["team"]:
                raise HTTPException(409, "Recipient changed")
            check_team()
            data = slack("conversations.replies", channel=receipt["channel"], ts=receipt["ts"], limit=15)
            if not data.get("ok"):
                raise ValueError("Replies unavailable")
            text = "\n".join(m["text"] for m in data["messages"] if m.get("user")==receipt["recipient"]
                             and m.get("thread_ts")==receipt["ts"] and m.get("ts")!=receipt["ts"]
                             and not m.get("subtype"))
            if data.get("has_more"):
                raise ValueError("Partial thread")
    except (httpx.HTTPError, KeyError, TypeError, ValueError, AttributeError):
        raise HTTPException(502, "Cannot confirm complete source") from None
    return {"text":text[:6000], "truncated":len(text)>6000, "kind":action["kind"]}
