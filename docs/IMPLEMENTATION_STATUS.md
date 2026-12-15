# Requirements and acceptance map

Source: SRS.md v2.0. U = unstarted, P = partial, B = blocked, C = complete
only after section 20.4. Paths are design targets, not a list of available APIs.
Backend service paths relative to backend/app/services; routes under /api/v1.
Forge paths relative to apps/forge-app/src; screens under static/Foundellect-ui/src.
Tests belong in backend/app/tests or apps/forge-app/tests, plus installed-site acceptance.

|FR|State|Service or module|Route or Forge operation|Screen|Test gate|
|---|---|---|---|---|---|
|001|U|workspace|POST workspaces|Setup|resume setup|
|002|P|overview, resolvers/jira|overview|Home|partial connections|
|003|P|UI Ask, rovo/context|rovo.open|Ask in Rovo|intent and access|
|004|P|resolvers/jira|inspect|Evidence|source and freshness|
|005|P|resolvers/approval|POST approvals|Preview|target and permission|
|006|P|resolvers/jira|inspect|Issue|denied read|
|007|P|resolvers/approval|decide|Preview|stale and replay|
|008|P|resolvers/jira|inspect|Issue|installed panel|
|009|P|domain|inspect|Project|overdue and dependency|
|010|P|teamwork-graph/blockers|jiraWorkItemHierarchy, jiraWorkItemLinkedExternalPullRequests|Evidence|live traversal and restricted results|
|011|P|index, skills/project-health-review|get-project-health, get-issue-context|Founder Copilot|skill invokes action|
|012|P|manifest.yml, index|get-project-health, get-issue-context|MCP client|OAuth and tool listing|
|013|P|memory/decisions|POST memory/decisions|Company Brain in issue review|temporal provenance|
|014|P|memory/decisions|GET memory/decisions|Company Brain in issue review|supersession|
|015|U|integrations/atlassian/confluence|decisionHistory|Decisions|scope and gated creation|
|016|U|integrations/atlassian/bitbucket|GET engineering/activity|Project|review and build|
|017|U|integrations/github|GET engineering/activity|Project|authorized checks|
|018|U|meetings|POST meetings|Meetings|transcript access|
|019|U|projects|POST projects/{id}/plan|Work cycle|capacity and approval|
|020|U|projects|POST check-ins|Team|quiet hours|
|021|U|sales|POST sales/icp|Grow|edit exclusions|
|022|U|sales|POST sales/discovery|Discover|cost and source|
|023|U|sales|GET sales/leads|Prospect|inference labels|
|024|U|sales|GET sales/leads|Prospect|weighted rationale|
|025|U|crm|GET sales/deals|Pipeline|stage history|
|026|U|sales|POST sales/drafts|Drafts|grounding|
|027|U|approvals|POST approvals/{id}/approve|Drafts|suppression and replay|
|028|U|crm|GET sales/inbox|Inbox|opt-out|
|029|U|crm|GET sales/analytics|Grow|currency isolation|
|030|U|projects|POST projects/{id}/plan|Roadmap|request to approved Jira issue|
|031|P|backend/app/main.py|POST approvals/{id}|Preview|actor and correlation|
|032|P|auth/forge, alembic/versions/001_approvals|POST approvals|Preview|cross-tenant denial|
|033|U|workflows|POST automations/{id}/pause|Agents|paused run|
|034|U|analytics|GET usage|Settings|unknown cost|

## Codegeist acceptance

|Criterion|Module / operation|Surface and proof|
|---|---|---|
|Technology 20%|006-012,031-032|Installed Jira, signed remote, audit and permission tests|
|Design 20%|001-005,008|Keyboard, narrow panel, approval and failure states|
|Impact 20%|009,030|Founder resolves blocker and traces customer demand|
|Innovation 20%|010,013,030|Demand to decision to delivery trail|
|Presentation 20%|SRS 25|Timed live walkthrough and installation guide|
|Agents|011|Rovo skill and tool result|
|MCP|012|Admin enablement and third-party invocation|
|Graph|010|Curated query with real source nodes|
|Assignable agent (stretch)|integrations/atlassian/a2a, POST a2a|Jira assignment and task lifecycle|
|Marketplace (stretch)|release|Listing or review ticket|

Stage 0 installed-site acceptance: **pending** development deployment,
Jira installation and site tests. Registration, authentication and HTTPS
preflight with the configured development remote have passed.

## First increment - local verification only

- FR-002: Jira global page lists accessible projects and checks up to 50
  open issues across each page of ten. Overlapping signals count once per
  issue in the attention list. Missing delivery data is not zero. Live site
  verification, workspace switching, company goals, sales, meetings, decisions
  and pending approvals remain outstanding.

- FR-003: the [Rovo bridge](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/rovo/)
  opens the same-app Founder Copilot with the reviewed key and question.
  The agent is read-only. No separate model API, generated fallback answers,
  or browser-supplied Jira evidence. Verify live tool execution, citations
  and chat behavior before accepting this path. Standalone conversation
  history and broader intent routing are not implemented.
- FR-004 to 009: lookup by Jira key, first 50 visible open items, UTC due
  and Blocked checks, linked work, timestamps, code change titles and a
  fixed follow-up comment. Recheck the reviewed issue ID, key and version
  before preparing the preview. Missing issue history, additional
  write operations, build state, objectives and broader health scoring.
- FR-010: adapter tests cover same-site relationships, empty results, partial
  rate limits and malformed responses. Live query shapes and grants unverified.
- FR-011 to 012: two read actions and one skill declared. No live invocation,
  automation support, third-party client proof or agent write path yet.
- FR-013 to 014: one private decision thread per author and Jira issue.
  Migration 003, append-only versions, rationale, source key/ID and version
  time, read/write audit, tenant and author RLS, stale version rejection and
  idempotent writes. Forge re-reads the issue in user context before remote
  access. Live permission changes and UI need installed-site testing.
  Shared decisions, extraction, facts, commitments, semantic search and
  detection of conflicting claims across sources are not implemented.
- FR-031 to 032: PostgreSQL approval transitions, workspace RLS and signed
  test tokens exercised. Live FIT principal, audit history UI, role policy,
  reconciliation of uncertain results and retention still pending.
- FR-007/031: migration 002 stores the Jira comment ID on the audit event.
  The resolver requires HTTP 201, a separate user-context GET of that comment,
  matching ID, author and approved text, and a matching persisted receipt
  before reporting success. Ambiguous responses do not cause a second POST.
  Local validation: 15 TypeScript tests, production UI build and 8 Python
  tests against PostgreSQL 16. No live comment has been posted or verified.
- Compose: verified fresh PostgreSQL initialization and migration, a separate
  non-owner API role, and HTTP 401 with a request ID on an unsigned POST to
  the loopback API. A separate opt-in Compose overlay connects the API
  to the account-bound ngrok development domain.
- Unstarted rows remain sequenced behind the installed launch-risk workflow
  (SRS 23.3). No simulated data or substitute service in the application.

### Platform gates

2026-12-16: the standalone `@forge/manifest` schema (13.10.0 and
13.11.0-next.6) rejects [documented app.rovo metadata](https://developer.atlassian.com/platform/forge/manifest-reference/).
This is not a Forge CLI rejection. CLI 16.1.0's `@forge/lint` uses local
manifest rules plus an authenticated server-side predeployment check for
schema validation. See the [matching developer report](https://community.developer.atlassian.com/t/104841).

Authenticated `forge.cmd whoami` and `environments list` succeeded in the
agent session after registration. The registered app has development,
staging and production environments. `install list` returned no installations;
`deploy list -e development` returned no deployments in the last 30 days.

The full `scripts/forge-check.ps1` passed against the real, stable HTTPS
origin after restarting the ngrok container. Authenticated development lint
reported no issues with all Rovo metadata intact. An unsigned public POST
returned 401, public OpenAPI returned 404, and the agent has no database
network access. Docker restarts the agent, API and database unless stopped.
The host must remain online; this is not production hosting.
No live FIT acceptance, Jira, Graph, Rovo, MCP or approved writes verified yet.

Review remaining transitive npm audit findings in both packages before release.
