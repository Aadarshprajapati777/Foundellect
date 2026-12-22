# Requirements and acceptance map

Source: SRS.md v2.0. U = unstarted, P = partial, B = blocked, C = complete.
Product direction: see `docs/PRODUCT_VISION.md` (Pathayo-style AI project manager loop; current repo implements the Forge/Jira evidence slice).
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
|035|P|memory/graph, alembic/004_memory_graph|POST memory/facts, GET memory/facts|Memory graph foundation|per-workspace ingest/dedupe/supersession|
|036|P|memory/graph|GET memory/search|Memory graph foundation|hybrid text+confidence+recency (no pgvector cosine yet)|
|037|P|memory/graph|POST memory/extract|Memory graph foundation|deterministic extractor fallback (no LLM)|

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

## Development deployment and installation

**Unreleased after 2.3.0:** 47 TypeScript and 35 isolated PostgreSQL
tests passed. The score, PR review fields, Jira service project lookup
and product references need live evidence. Slack DMs and Recall.ai
Meet capture are approval-only, single-site adapters, not unattended
schedulers. Provider responses were simulated in tests only. The API
requires migration 010 and bootstrap grants. No connector calls, Forge
release, Marketplace submission or distribution link created in this pass.
See [judge walkthrough](JUDGE_DEMO.md).

**2026-12-22, 08:56:56 UTC:** Development 2.3.0 (`fb9f92d`) deployed,
installation up to date. Signed-in screenshot shows four open tasks,
one overdue, and four with no owner shown. The API was subsequently
rebuilt; greeting verified in the running container and unsigned review
queue returned 401. Pending development release: visible dependency
triage, private meeting review queue, subtask owner/date preview and
readback. No live Jira task write, Rovo execution, visible Graph PR or
MCP OAuth result confirmed on this site. No public installation link yet.

**2026-12-22, 08:41:35 UTC:** Development 2.2.0 (`d30c6e0`) installed,
scopes unchanged. User screenshot confirms the signed-in global page
rendered a founder conversation, one project and four open tasks.
The new execution dashboard is a subsequent local build. Desktop and
mobile layout checks used test fixtures, not installed-site evidence.
Meeting capture accepts pasted excerpts; automatic call attendance and
Slack check-ins are not connected.

**2026-12-22 update:** Source `43f579a`, development **2.1.0**. Forge deploy
reported success; `deploy list` confirmed active major 2 created at
`2026-12-22T08:25:24.646Z`. The December 15 deployment is superseded.
Same Jira installation, up-to-date with unchanged scopes. Preflight passed
(39 tests, UI build, authenticated lint). Isolated PostgreSQL: 31 tests passed.
Development database at 009; unsigned public task draft POST returned 401.
Cerebras model discovery returned 200, not an inference result. Authenticated
UI, signed remote, AI inference, Jira writes, Graph, Rovo and MCP on this
site still require live evidence. December 15 details below are historical.

**Deployed and installed; signed-in site acceptance is still blocked.**
Source `278c181`. Forge CLI 16.1.0, app `c85cbfe3-0d31-4c7c-b3bf-fc6090c4ab0c`,
development environment `4816c450-c4a0-428d-a610-22ae668bb06a`.
No staging or production deployment. Forge classified the target Jira
site as a production site, so only designated test data may be used.

- `forge deploy -e development`: **Success**, version **2.0.0**,
  `createdAt=2026-12-15T20:21:18.902Z`, deployed `2026-12-15T20:21:39.483Z`.
  `deploy list --json` reports environment key `default`, major 2, build tag
  `N/A`, active until `2027-03-15T20:21:18.902Z`. The CLI did not expose
  a separate deployment UUID. Use environment + version + timestamp to
  identify this deployment. Not eligible for the Runs on Atlassian badge.
- Jira on `geekaadarshdev.atlassian.net`: **Up-to-date** per `install list`,
  installation ID `25b48cee-1785-4adb-b7ff-27378821567e`, major `2 (Latest)`.
  [Open the installed global page](https://geekaadarshdev.atlassian.net/jira/apps/c85cbfe3-0d31-4c7c-b3bf-fc6090c4ab0c/4816c450-c4a0-428d-a610-22ae668bb06a).
- Reviewed the manifest before installation. The non-interactive CLI printed
  and accepted the same five scopes without pausing: `read:jira-work`,
  `write:jira-work`, `read:graph:issue:jira`, `read:graph:issue-status:jira`,
  `read:graph:pull-request:external`. Confirmed scopes in deployed version
  details. The installer listed only the configured ngrok domain for egress.

### Live checks and limitations

Follow-up, 2026-12-15 20:35 UTC: local PowerShell ran the workspace
`forge.cmd` 16.1.0 with Node 24.22.1. `whoami` exited 1 (`Not logged in`).
This is a CLI login failure, not proof of a runtime FIT problem. The running
development API and database were healthy; repeated unsigned public checks
returned 401 for approvals POST and decision history GET. Anonymous
`GET /rest/api/3/project/FTEST` returned 404, which is inconclusive without
Jira permission. No project, issue or comment was created.

The development database had zero workspace mappings in a read-only
count. No authenticated remote transaction is evidenced; Jira-only reads
would not create mappings. The API logs showed no errors. MCP protected
resource metadata identified the correct app and one authorization server;
unsigned `initialize` returned HTTP 401 `invalid_token`. No authenticated
MCP client is connected. [External tools require admin enablement and
user OAuth consent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/).

|Check|Observed|Remaining evidence|
|---|---|---|
|Global page|Deployed `founder-home`; link returned HTTP 200 Jira shell, no Foundellect content in anonymous HTML|Signed-in Apps menu, consent, rendered dashboard and resolver results|
|Project page|`delivery` in deployed version|Open from a designated test project and compare Jira work|
|Issue panel|`evidence` in deployed version; CDN icon HTTP 200|Open panel on designated test issue, verify sources and timestamps|
|Jira project and issue reads|Anonymous `/rest/api/3/myself` HTTP 401; anonymous project search for Foundellect returned zero matches|No signed-in Jira user context or test keys supplied. This is not evidence that no project exists.|
|Teamwork Graph|Three read scopes present|No user-context traversal run. Check a known blocking link and linked code change, plus empty/denied paths.|
|Rovo|Agent and skill in linted manifest; deployed GET actions observed|Discovery and an actual question with cited tool results require a Rovo-enabled account|
|MCP `get-project-health`|Not invoked|Admin enablement, OAuth consent, list and call with test project|
|MCP `get-issue-context`|Not invoked|Same prerequisites, call with test issue and compare Graph links|
|MCP transport|Real app endpoint returned HTTP 401 `invalid_token` to unsigned initialize; OAuth protected-resource metadata returned the app URL|Not a successful session or tool discovery; no authorized MCP client connected|
|Remote|Unsigned POST `/api/v1/approvals` and GET `/api/v1/memory/decisions` both HTTP 401|No valid FIT invocation verified|
|Comment, expiry and replay|Local tests only; no live Jira mutation, project or issue creation|Dedicated test issue and explicit approval. Verify expiry without a write, one approved POST and GET readback, single-use rejection and audit receipt.|
|Runtime logs|API container logs showed startup and no error lines. Forge log retrieval was inconclusive; later CLI calls reported `Not logged in`.|Reauthenticate, exercise the UI, then run `scripts/forge-verify.ps1`. No claim of error-free invocations.|

The Windows CLI's user-local login file was absent (existence check only),
and no environment login pair was configured. The reason for disappearance
is unknown. `.\scripts\forge-verify.ps1 -Login` uses the official interactive
prompt when needed, then checks installation and version and summarizes logs
sequentially. It never deploys. Login must be completed by the user.
CLI identity does not grant a Jira browser session or external MCP consent.

**Isolated failure tests, not live Jira evidence:** 16 TypeScript tests
and 11 Python tests passed. PostgreSQL serialized two simultaneous claims
for one approval (one execution claim, one HTTP 409). Rejected and uncertain
approvals could not be reused. An expired approval was audited without a
claim. A real refused database connection returned HTTP 503, no receipt,
and a request ID. The public backend was not stopped. Tests use local
signing keys, not a genuine Forge invocation. Still pending: live remote
outage handling in Forge, Jira permission denial, and authenticated comment
creation/readback, expiry and replay checks.
Stage 0 installed-site acceptance: **partially unblocked**. Existing development app/environment is deployed (no new app registration). Remaining gates: live admin confirmation of Jira/Teamwork Graph grants, Rovo tool execution/citations proof, external MCP OAuth client proof, and repeatable demo data with real blocker/PR graph evidence. No bonus claims.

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
  rate limits, transient PERMISSION_RATE_LIMITED/temporary-unavailable responses,
  malformed responses and GraphQL validation errors. Development deploy verified
  real Graph API calls for EO-5/CLSD-2: blocker query schema fixed (`summary`)
  and both hierarchy/linked-PR queries returned HTTP 200 success/empty results.
  Still need a real issue with visible blocker/PR relationships and admin grant confirmation.
- FR-011 to 012: two read actions, one skill, one Rovo agent and one MCP module
  declared. Rovo action identity handling fixed for standard Forge `principal.accountId`
  context and deployed. Still need live Rovo chat/tool execution proof, admin-enabled
  external MCP OAuth client proof, and no agent write path.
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
  Local validation: 15 TypeScript tests at preflight, production UI build
  and 8 Python tests against PostgreSQL 16. A new scope/egress regression
  test brings the passing TypeScript total to 16 after installation.
  No live comment has been posted or verified.
- Compose: verified fresh PostgreSQL initialization and migration, a separate
  non-owner API role, and HTTP 401 with a request ID on an unsigned POST to
  the loopback API. A separate opt-in Compose overlay connects the API
  to the account-bound ngrok development domain.
- Unstarted rows remain sequenced behind the installed launch-risk workflow
  (SRS 23.3). No simulated data or substitute service in the application.

- Memory graph foundation (2026-12-17): Postgres migration 004 applied in the
  local Docker stack (migrate exited 0, API healthy on `127.0.0.1:8010`). New
  endpoints mounted: `POST/GET /api/v1/memory/facts`, `GET /api/v1/memory/search`,
  `POST /api/v1/memory/extract`. Verified by 9 passing backend tests including
  ingest idempotent dedupe, subject+predicate supersession, hybrid text+recency+
  confidence search, tenant isolation, and RLS no-context visibility. Limits:
  per-workspace (not per-actor private like decisions), no pgvector extension /
  cosine similarity yet (`embedding` column reserved), deterministic rule-based
  extractor fallback (no LLM).
- Forge wiring (code-level, not live-verified): `invokeRemote` resolvers
  (`memoryFacts`, `saveMemoryFact`) and an issue-view "Memory facts" panel were
  added; they call the configured Foundellect backend remote and preserve Jira
  issue access checks. Not deployed/verified end-to-end against a reachable
  backend remote in this session.

### Platform gates

2026-12-16: the standalone `@forge/manifest` schema (13.10.0 and
13.11.0-next.6) rejects [documented app.rovo metadata](https://developer.atlassian.com/platform/forge/manifest-reference/).
This is not a Forge CLI rejection. CLI 16.1.0's `@forge/lint` uses local
manifest rules plus an authenticated server-side predeployment check for
schema validation. See the [matching developer report](https://community.developer.atlassian.com/t/104841).

Authenticated `forge.cmd whoami` and `environments list` succeeded before
deployment. The registered app has development, staging and production
environments. The development deployment above supersedes the initial
empty installation list.

The full `scripts/forge-check.ps1` passed against the real, stable HTTPS
origin after restarting the ngrok container. Authenticated development lint
reported no issues with all Rovo metadata intact. An unsigned public POST
returned 401, public OpenAPI returned 404, and the agent has no database
network access. Docker restarts the agent, API and database unless stopped.
The host must remain online; this is not production hosting.

### December 16 follow-up

At 09:05 UTC, the earlier healthy remote was **offline**: Docker Desktop's
Linux engine was unreachable, loopback port 8010 refused the connection,
and the public approvals URL returned 404 `ERR_NGROK_3200`. This is a
tunnel outage, not an authorization response. No deployment or service
restart was performed. Verify HTTP 401 again after Docker recovers.
The workspace CLI still reported `Not logged in`.

`npm run verify:jira --prefix apps/forge-app` starts a fresh Edge window
for interactive Jira sign-in. It checks the installed development UI and
only looks up the designated FTEST project and named test issues for
comparison. No storage state is saved, no Jira mutation is requested, and
no raw responses are printed. `PENDING` does not establish a successful
integration. The browser test requires user sign-in and, when collapsed,
manual opening of the issue panel.
The first run opened Edge but timed out waiting for an authenticated
Jira identity. It did not reach the signed-in page or FTEST checks.
No live FIT acceptance, Jira, Graph, Rovo, MCP or approved writes verified yet.

**09:25 UTC recovery:** starting Docker Desktop brought the existing
database, API and ngrok containers back online. The same public origin
returned 401 for unsigned approval POST and decision history GET. The API
and database health checks passed. No redeployment or URL change.
The owner reports external MCP exposure enabled at the app level. OAuth
and tool execution are separate checks. Anonymous Jira project-key validation
returned 401; only a signed-in check can authorize the FTEST setup.

**Guided verification:** `scripts/verify-live.ps1` launched in an interactive
PowerShell window. The user must sign in directly and review any FTEST setup,
Rovo and OAuth prompts. The test does not click the Jira approval button.
The external SDK client checks both read tools against a matching Jira issue.
18 local TypeScript tests passed, including setup guards and evidence matching;
these are not authenticated integration results. No new deployment.

Review remaining transitive npm audit findings in both packages before release.
