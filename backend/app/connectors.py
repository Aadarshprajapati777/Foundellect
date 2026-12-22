import hashlib
import json
import logging
import os
import re
from pathlib import Path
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


def recall_credentials():
    # Read one snapshot per request in the local launcher. Containers use injected settings.
    source = os.environ
    if os.getenv("FOUNDELLECT_LOCAL_RECALL") == "1":
        source = {}
        try:
            lines = (Path(__file__).resolve().parents[2] / ".env").read_text(encoding="utf-8-sig").splitlines()
        except (OSError, UnicodeError):
            return None, None
        for line in lines:
            name, sep, value = line.partition("=")
            if sep and name.strip() in ("RECALL_REGION", "RECALL_API_KEY"):
                source[name.strip()] = value.strip().strip("'\"")
    region = source.get("RECALL_REGION", "").strip()
    key = source.get("RECALL_API_KEY", "").strip()
    if region not in REGIONS or not key or not key.isascii() or not key.isprintable():
        return None, None
    return region, key


def settings(tx, context):
    db, workspace, _, _ = tx
    site = db.execute("SELECT site FROM workspace WHERE id=%s", (workspace,)).fetchone()["site"]
    prefs = profile(tx)
    if (str(site) != os.getenv("CONNECTOR_SITE_ID") or not prefs or role(tx, prefs) != "owner"
            or prefs["project"] != context.issue.split("-")[0]):
        raise HTTPException(403, "Only the configured owner and mapped project can use connectors")
    region, key = recall_credentials()
    try:
        mapping = json.loads(os.getenv("SLACK_ASSIGNEES") or "{}")
    except ValueError:
        mapping = {}
    recipient = mapping.get(context.owner) if context.owner and isinstance(mapping, dict) else None
    return {
        "meeting": region, "recall_key": key,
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


def fingerprint(body, target, message, cfg):
    binding = os.getenv("SLACK_TEAM_ID") if body.kind == "slack" else cfg["recall_key"]
    return digest([body.model_dump(), target, message, binding])


@router.post("/status")
def status(body: Context, tx: Transaction):
    cfg = settings(tx, body)
    db, workspace, actor, _ = tx
    rows = db.execute("""SELECT id,kind,state,sent_at,
        CASE WHEN state='declined' THEN receipt->>'notice' END AS notice FROM connector_action
        WHERE workspace_id=%s AND actor=%s AND issue_id=%s AND issue=%s AND sent_at IS NOT NULL
        ORDER BY sent_at DESC LIMIT 10""", (workspace, actor, body.issue_id, body.issue)).fetchall()
    return {"meeting":cfg["meeting"], "slack":cfg["slack"], "history": rows}


@router.post("/preview")
def preview(body: Proposal, tx: Transaction):
    cfg = settings(tx, body)
    target, message = plan(body, cfg)
    if body.kind == "meeting":
        verify_recall(cfg["meeting"], cfg["recall_key"])
    db, workspace, actor, _ = tx
    row = db.execute("""INSERT INTO connector_action(workspace_id,actor,issue,issue_id,kind,digest,target_hash)
        VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (workspace, actor, body.issue, body.issue_id, body.kind, fingerprint(body, target, message, cfg), digest(target))).fetchone()
    return {"id":row["id"], "target":target, "message":message}


def slack(method, **params):
    headers = {"Authorization":"Bearer "+os.environ["SLACK_BOT_TOKEN"]}
    url = "https://slack.com/api/"+method
    response = (httpx.post(url, headers=headers, json=params, timeout=5) if method=="chat.postMessage"
                else httpx.get(url, headers=headers, params=params, timeout=5))
    if response.status_code == 429:
        raise Declined("Slack rate limit reached. Wait before trying again.")
    if response.status_code in (401, 403):
        raise Declined("Slack denied access. Check bot installation and permissions.")
    response.raise_for_status()
    return response.json()


class Declined(Exception):
    """Only fixed, user-safe explanations may cross the Forge boundary."""


def check_team(recipient):
    auth = slack("auth.test")
    if not auth.get("ok"):
        raise Declined("Slack authentication failed. Check the installed bot token.")
    if auth.get("team_id") != os.environ["SLACK_TEAM_ID"]:
        raise Declined("The Slack bot belongs to a different workspace. Check SLACK_TEAM_ID.")
    if auth.get("user_id") == recipient:
        raise Declined("The Slack mapping points to the bot. Use the assignee's member ID.")


def verify_recall(region, key):
    # Check access without sending the meeting URL or downloading the bot list.
    try:
        with httpx.stream("GET", f"https://{region}.recall.ai/api/v1/bot/",
                          headers={"Authorization": key}, timeout=5, follow_redirects=False) as response:
            if response.status_code in (401, 403):
                raise HTTPException(424, "recall_auth")
            if response.status_code == 429:
                raise HTTPException(424, "recall_limit")
            if response.status_code != 200 or "application/json" not in response.headers.get("content-type", ""):
                raise HTTPException(424, "recall_unavailable")
    except httpx.HTTPError:
        raise HTTPException(424, "recall_unavailable") from None


def recall(region, key, bot=None, meeting_url=None):
    url = f"https://{region}.recall.ai/api/v1/bot/"
    headers = {"Authorization":key}
    if bot:
        response = httpx.get(url+str(UUID(bot))+"/", headers=headers, timeout=6)
    else:
        response = httpx.post(url, headers=headers, timeout=6, json={
            "meeting_url":meeting_url, "bot_name":"Foundellect Notetaker",
            "recording_config":{"transcript":{"provider":{"recallai_streaming":{
                "mode":"prioritize_accuracy", "language_code":"en"}}}}
        })
    if response.status_code in (401, 403):
        raise Declined("Recall.ai denied access. Check the API key and workspace region.")
    if response.status_code in (400, 422):
        raise Declined("Recall.ai rejected the request. Check the meeting link and transcription settings.")
    if response.status_code == 402:
        raise Declined("Recall.ai requires payment. Check workspace credits.")
    if response.status_code == 429:
        raise Declined("Recall.ai rate limit reached. Wait before trying again.")
    response.raise_for_status()
    return response.json()


def dispatch(body, target, message, cfg):
    if body.kind == "meeting":
        bot = recall(cfg["meeting"], cfg["recall_key"], meeting_url=target)
        return {"bot":str(UUID(bot["id"])), "region":cfg["meeting"]}
    check_team(target)
    data = slack("chat.postMessage", channel=target, text=message, mrkdwn=False, unfurl_links=False, unfurl_media=False)
    if data.get("ok") is False:
        # Keep provider payloads, message text and recipient identifiers out of logs.
        reason = data.get("error")
        if reason not in ("channel_not_found", "user_not_found", "missing_scope",
                          "restricted_action", "not_in_channel", "is_archived",
                          "invalid_auth", "account_inactive", "token_revoked",
                          "cannot_dm_bot", "no_permission", "msg_too_long", "invalid_arguments",
                          "messages_tab_disabled", "ratelimited"):
            reason = "other"
        logging.getLogger("uvicorn.error").warning("Slack chat.postMessage declined: %s", reason)
        if reason == "messages_tab_disabled":
            raise Declined("Enable the Messages tab and allow messages in Slack App Home, then preview again.")
        if reason == "ratelimited":
            raise Declined("Slack rate limit reached. Wait before trying again.")
        if reason == "missing_scope":
            raise Declined("Slack needs chat:write. Add the bot scope and reinstall the app.")
        if reason in ("channel_not_found", "user_not_found", "cannot_dm_bot", "not_in_channel"):
            raise Declined("Check the Slack member ID and enable the Messages tab in App Home.")
        if reason == "other":
            raise ValueError("Unconfirmed Slack result")
        raise Declined(f"Slack declined the DM ({reason}). Check app permissions and installation.")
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
            (action_id, workspace, actor, fingerprint(body,target,message,cfg))).fetchone()
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "Already contacted today") from None
    if not claim:
        raise HTTPException(409, "Changed, expired or used")
    # A crash after dispatch must never roll back the single-use claim.
    db.commit()
    receipt = None
    notice = None
    try:
        receipt = dispatch(body, target, message, cfg)
        state = "accepted"
    except Declined as exc:
        state, notice = "declined", str(exc)
    except (httpx.ConnectError, httpx.ConnectTimeout):
        state, notice = "declined", "Could not connect to the provider. Check backend network access."
    except (httpx.HTTPError, KeyError, ValueError, TypeError, AttributeError):
        state = "uncertain"
    db.execute("SELECT set_config('app.workspace_id',%s,true), set_config('app.actor',%s,true)", (str(workspace), actor))
    if notice:
        receipt = {"notice": notice}
    db.execute("UPDATE connector_action SET state=%s,receipt=%s WHERE id=%s AND workspace_id=%s AND actor=%s",
               (state, Jsonb(receipt), action_id, workspace, actor))
    return {"state":state, "notice":notice}


def replies(receipt):
    check_team(receipt["recipient"])
    params = dict(channel=receipt["channel"], ts=receipt["ts"], limit=15)
    lines = []
    for _ in range(3):
        data = slack("conversations.replies", **params)
        if not data.get("ok"):
            if data.get("error") == "missing_scope":
                raise Declined("Slack needs im:history to import replies. Add the bot scope and reinstall the app.")
            raise Declined("Slack could not read this DM thread. Check app access and the original message.")
        lines.extend(m["text"] for m in data["messages"] if m.get("user") == receipt["recipient"]
                     and m.get("thread_ts") == receipt["ts"] and m.get("ts") != receipt["ts"]
                     and not m.get("subtype"))
        cursor = (data.get("response_metadata") or {}).get("next_cursor")
        if not cursor and not data.get("has_more"):
            return "\n".join(lines)
        if not cursor or cursor == params.get("cursor"):
            break
        params["cursor"] = cursor
    raise Declined("Could not retrieve the complete Slack thread. Paste the relevant replies manually.")


def transcript(receipt, key):
    bot = recall(receipt["region"], key, bot=receipt["bot"])
    recordings = bot.get("recordings") or []
    if not recordings:
        last = (bot.get("status_changes") or [{}])[-1].get("code")
        if last in ("fatal", "done", "call_ended"):
            raise Declined("Recall.ai ended without a recording. Check bot admission and recording permissions.")
        if last == "in_waiting_room":
            raise Declined("The Recall.ai bot is waiting for admission in Google Meet.")
        return ""
    media = (recordings[-1].get("media_shortcuts") or {}).get("transcript") or {}
    if (media.get("status") or {}).get("code") in ("failed", "deleted"):
        raise Declined("The Recall.ai transcript failed or was deleted. Check the recording in Recall.ai.")
    url = (media.get("data") or {}).get("download_url")
    if not url:
        return ""
    parts = urlsplit(url)
    region = receipt["region"]
    buckets = ("recallai-production-bot-data", f"{region}-recallai-production-bot-data")
    hosts = {f"{bucket}.{endpoint}.amazonaws.com" for bucket in buckets
             for endpoint in ("s3", f"s3.{region}", f"s3-{region}")}
    if region not in REGIONS or parts.scheme != "https" or parts.netloc not in hosts:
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
            text = transcript(receipt, cfg["recall_key"])
        else:
            if cfg["slack"] != receipt["recipient"] or os.getenv("SLACK_TEAM_ID") != receipt["team"]:
                raise HTTPException(409, "Recipient changed")
            text = replies(receipt)
    except Declined as exc:
        return {"text":"", "truncated":False, "kind":action["kind"], "notice":str(exc)}
    except (httpx.HTTPError, KeyError, TypeError, ValueError, AttributeError):
        raise HTTPException(502, "Cannot confirm complete source") from None
    return {"text":text[:6000], "truncated":len(text)>6000, "kind":action["kind"]}
