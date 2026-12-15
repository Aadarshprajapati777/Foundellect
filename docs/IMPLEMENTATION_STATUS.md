# Requirements and acceptance map

Source: SRS.md v2.0. U = unstarted, P = partial, B = blocked, C = complete
only after section 20.4. Paths are design targets, not a list of available APIs.
Backend service paths relative to backend/app/services; routes under /api/v1.
Forge paths relative to apps/forge-app/src; screens under static/Foundellect-ui/src.
Tests belong in backend/app/tests or apps/forge-app/tests, plus installed-site acceptance.

|FR|State|Service or module|Route or Forge operation|Screen|Test gate|
|---|---|---|---|---|---|
|001|U|workspace|POST workspaces|Setup|resume setup|
|002|U|workspace|GET dashboard/overview|Home|partial connections|
|003|U|agents/orchestrator|POST assistant/conversations/{id}/messages|Ask|intent and access|
|004|U|engineering|issueContext|Evidence|source and freshness|
|005|U|approvals|POST approvals|Preview|target and permission|
|006|U|resolvers/jira|issueContext|Issue|denied read|
|007|U|resolvers/jira|executeApproved|Preview|stale and replay|
|008|U|resolvers/jira|issueContext|Issue|installed panel|
|009|U|engineering|projectHealth|Project|overdue and dependency|
|010|U|teamwork-graph|assignedWork|Evidence|live traversal and restricted results|
|011|U|rovo|projectHealth|Founder Copilot|skill invokes action|
|012|U|rovo|projectHealth|MCP client|OAuth and tool listing|
|013|U|memory|POST memory/ingest|Brain|temporal provenance|
|014|U|memory|GET memory/decisions|Brain|supersession|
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
|031|U|approvals|GET approvals|History|actor and correlation|
|032|U|auth|GET me|Settings|cross-tenant denial|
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

Stage 0 installed-site acceptance: **blocked** pending Forge registration,
test tenant and remote hosting. No deployment or bonus claims.
