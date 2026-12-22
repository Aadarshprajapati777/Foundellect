import os
import re

import httpx
from fastapi import APIRouter, HTTPException

from app.membership import require_member
from app.transaction import Transaction

router = APIRouter(prefix="/api/v1/github")
ISSUE = re.compile(r"^[A-Z][A-Z0-9_]*-[1-9][0-9]*$")
NAME = re.compile(r"^[A-Za-z0-9_.-]{1,100}$")
FAILED = {"failure", "cancelled", "timed_out", "action_required", "startup_failure"}


def request(http, path, params=None):
    response = http.get(path, params=params or {})
    response.raise_for_status()
    return response.json()


def mentions(key, *texts):
    return any(re.search(rf"\b{key}\b", text or "") for text in texts)


def evidence(key, http=None):
    token, owner, repo = (os.getenv(v) for v in ("GITHUB_TOKEN", "GITHUB_OWNER", "GITHUB_REPO"))
    if not (token and owner and repo and NAME.fullmatch(owner) and NAME.fullmatch(repo)):
        return {"configured": False}
    out = {"configured": True, "commits": [], "pulls": [], "checks": None}
    own = http is not None
    http = http or httpx.Client(
        base_url="https://api.github.com",
        headers={"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28"},
        timeout=6)
    try:
        pulls = request(http, "/search/issues",
                        {"q": f"repo:{owner}/{repo} type:pr {key}", "per_page": 10})
        for item in pulls.get("items", []):
            if len(out["pulls"]) < 10 and mentions(key, item.get("title"), item.get("body")):
                meta = item.get("pull_request") or {}
                out["pulls"].append({
                    "number": item["number"], "title": item["title"][:200], "state": item["state"],
                    "merged": bool(meta.get("merged_at")), "url": item["html_url"],
                    "updated": item.get("updated_at")})
        commits = request(http, "/search/commits",
                          {"q": f"repo:{owner}/{repo} {key}", "per_page": 10})
        top_sha = None
        for item in commits.get("items", []):
            message = (item.get("commit") or {}).get("message") or ""
            if len(out["commits"]) < 10 and mentions(key, message):
                top_sha = top_sha or item["sha"]
                out["commits"].append({
                    "sha": item["sha"][:7], "message": message.split("\n")[0][:200],
                    "date": (item["commit"].get("committer") or {}).get("date"),
                    "url": item["html_url"]})
        if top_sha:
            runs = request(http, f"/repos/{owner}/{repo}/commits/{top_sha}/check-runs",
                           {"per_page": 50}).get("check_runs", [])
            out["checks"] = {
                "total": len(runs),
                "passed": sum(1 for r in runs if r.get("conclusion") == "success"),
                "failed": sum(1 for r in runs if r.get("conclusion") in FAILED),
                "pending": sum(1 for r in runs if r.get("status") != "completed")}
    except httpx.HTTPStatusError as error:
        out["warning"] = ("GitHub declined the request; check the token and repository access."
                          if error.response.status_code in (401, 403, 404)
                          else "GitHub is unavailable.")
    except httpx.HTTPError:
        out["warning"] = "GitHub could not be reached."
    except (KeyError, TypeError, ValueError):
        out["warning"] = "GitHub returned an unexpected response."
    finally:
        if not own:
            http.close()
    return out


@router.get("/issue")
def issue_evidence(key: str, tx: Transaction):
    if not ISSUE.fullmatch(key):
        raise HTTPException(422, "Invalid issue key")
    require_member(tx)
    return evidence(key)
