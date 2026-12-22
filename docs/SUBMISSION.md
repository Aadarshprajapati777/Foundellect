# Codegeist 2026 submission checklist

Category: **Apps for Software Teams**. Bonus targets: Rovo agents, Atlassian MCP,
Teamwork Graph, Marketplace.

## Deploy this build

```powershell
docker compose -f docker-compose.yml -f compose.ngrok.yml up -d --build --wait
.\scripts\connect-dev.ps1 -ReleaseReview   # type DEPLOY when prompted
```

Migration 011 runs automatically. The new Confluence scope changes consent —
review it once in Jira after deploying.

## First-time setup (required before anything works)

Foundellect → Settings → set Company, Timezone, and the Jira **project key**
(e.g. SCRUM). Without this the workspace has no profile and all backend
features are inert. Connectors additionally require that key to match the
issue's project prefix.

## Judge access

1. Deploy to **production** only when approved: the shared backend must run
   `WORKSPACE_OWNERS=*` so each judge site's first user becomes its owner.
2. Keep the remote durable (reserved ngrok domain or a hosted API) for the
   whole judging window; the dev laptop sleeping kills the app.
3. Developer console → the app → Distribution → **Share the app** → copy the
   install link for Devpost. An independent site admin should test it first.

## Live verification before claiming bonuses

| Prize | Proof needed |
|---|---|
| Rovo agents | Ask Founder Copilot a delivery question in Jira; it calls `project-health-review` |
| MCP | `python scripts/verify-mcp.py` from an authorized client |
| Teamwork Graph | Issue shows a real linked PR via Graph (requires GitHub-for-Jira connection + issue key in PR) |
| Slack check-in | Issue panel → Connectors → send + import a threaded reply |
| Meeting bot | Connectors → join a consented Google Meet, import transcript |
| GitHub CI | Issue key in a commit/PR → "Development activity" section shows CI state |

Slack app needs `chat:write`, `im:history`, `im:read`, `im:write` then reinstall.

## Marketplace bonus

Submit the app for listing or provide the Marketplace review ticket link.
Drafts do not count — confirm with organizers if the listing timeline risks
the deadline.

## Video (under 5 min, public YouTube)

Follow `docs/JUDGE_DEMO.md`. Show one continuous story: meeting → commitment →
approved Jira subtask → delivery risk with CI/Graph evidence → Rovo answer →
MCP client call. Never claim pasted transcripts are live capture.
