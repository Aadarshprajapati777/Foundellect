"""Read-only provider checks. Never print tokens, meeting data or user profiles."""
import argparse
import json
import re
from pathlib import Path
import runpy
import sys

import httpx

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "backend"))
from app.connectors import REGIONS, verify_recall
from fastapi import HTTPException


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    providers = parser.add_mutually_exclusive_group()
    providers.add_argument("--recall-only", action="store_true", help="Skip all Slack requests")
    providers.add_argument("--slack-only", action="store_true", help="Check Slack without contacting Recall.ai")
    args = parser.parse_args()
    cfg = runpy.run_path(str(root / "scripts/run-local.py"))["settings"]()
    if args.recall_only:
        return check_recall(cfg)
    result = check_slack(cfg)
    return result if args.slack_only else check_recall(cfg) or result


def check_slack(cfg):
    ok = True
    try:
        if not all(cfg.get(k) for k in ("SLACK_TEAM_ID", "SLACK_BOT_TOKEN")):
            raise ValueError
        headers = {"Authorization": "Bearer " + cfg["SLACK_BOT_TOKEN"]}
        response = httpx.get("https://slack.com/api/auth.test", headers=headers, timeout=8)
        response.raise_for_status()
        auth = response.json()
        if not auth.get("ok") or not auth.get("bot_id"):
            print("Check the installed Slack bot token.")
            return 1
        if auth.get("team_id") != cfg["SLACK_TEAM_ID"]:
            print("Slack bot workspace differs from SLACK_TEAM_ID.")
            return 1
        print("Slack bot authenticated for the configured team.")
        scopes = {s.strip() for s in response.headers.get("x-oauth-scopes", "").split(",") if s.strip()}
        print("Slack scopes:", ", ".join(sorted(scopes)) or "not reported")
        if not scopes:
            print("Slack bot permissions could not be verified.")
            ok = False
        if scopes and "im:history" not in scopes:
            print("DM reply import needs im:history. Add the bot scope and reinstall the app.")
            ok = False
        if scopes and "chat:write" not in scopes:
            print("Slack missing chat:write. Add it to Bot Token Scopes and reinstall the Slack app.")
            ok = False
        recipients = json.loads(cfg.get("SLACK_ASSIGNEES") or "{}")
        if not isinstance(recipients, dict) or not recipients or not all(
            isinstance(member, str) and re.fullmatch(r"[UW][A-Z0-9]{7,}", member)
            for member in recipients.values()
        ):
            print("Check SLACK_ASSIGNEES. Each Jira account must map to a Slack member ID.")
            return 1
        for member in set(recipients.values()):
            if member == auth.get("user_id"):
                print("Recipient is the bot itself. Use the human member ID.")
                ok = False
            elif "users:read" in scopes:
                info = httpx.get("https://slack.com/api/users.info", headers=headers,
                                 params={"user": member}, timeout=8).json()
                user = info.get("user") or {}
                valid = info.get("ok") and user.get("id") == member and not user.get("deleted") and not user.get("is_bot")
                print("Active human recipient verified:", bool(valid))
                ok = ok and bool(valid)
            else:
                print("Recipient lookup unavailable without users:read. No message sent.")
    except (ValueError, httpx.HTTPError) as exc:
        print("Slack team authentication unverified:", type(exc).__name__)
        ok = False
    print("Check App Home > Messages Tab and allow replies. This read-only check cannot verify that setting.")
    return int(not ok)


def check_recall(cfg):
    region = cfg.get("RECALL_REGION")
    if region not in REGIONS or not cfg.get("RECALL_API_KEY"):
        print("Check RECALL_API_KEY and RECALL_REGION. Supported:", sorted(REGIONS))
        return 1
    try:
        verify_recall(region, cfg["RECALL_API_KEY"])
    except HTTPException as exc:
        print("Recall.ai", region, {
            "recall_auth": "denied access. Check the regional API key.",
            "recall_limit": "rate limited. Wait and try again.",
            "recall_unavailable": "unavailable. Check network connectivity and provider status.",
        }[exc.detail])
        return 1
    print("Recall.ai authenticated in", region, "- no bot created.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
