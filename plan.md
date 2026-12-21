# Foundellect implementation plan

## Goal and scope

Deliver the engineering management workflow described in Pathayo. A founder explains a product, an engineer accepts work, and a weekly briefing traces the outcome to a decision, ticket and engineering evidence. Keep the current Forge app, Rovo tools, FastAPI and PostgreSQL. Match behavior first. The broader sales and CRM ideas in SRS.md are deferred.

Use the checklist in order. A check means code and local tests exist. Record installed-site and provider verification separately. Use fixtures only in tests. Never claim a working integration from a successful empty response.

## 1. Learn the product

- [x] 1.1 Add a private founder brief on the Jira global page. Ask for the product, users, milestone and success criteria one question at a time. Save partial progress and resume after refresh. Review and correct answers. Test stale edits, retries and isolation by site and author.
  - Local verification passed on an isolated PostgreSQL 17 cluster with migration 005, 10 backend tests, 25 Forge tests and a production UI build. The prompts are fixed. No answers are sent to a model.
  - [ ] Installed-site verification pending. Apply migration 005 and bootstrap grants, deploy the backend and Forge build, then use Start or resume on Founder home. Reload after question two, finish, edit an answer and verify privacy under a second account.
- [x] 1.2 Add persistent conversation turns and a model adapter for plain English. Extract proposed answers with source quotes. Ask only about missing or ambiguous details, accept corrections and confirm before publishing context to the organization.
  - Revision 006 passed on isolated PostgreSQL 17. All 14 backend and 25 Forge tests passed, along with the UI build. Local extraction and rule-selected questions work without credentials. Groq extraction was tested with simulated responses.
  - [ ] Verify deployed chat with an opted-in real Groq request, reload, correct one quote and confirm publication. Check workspace facts and private turns under another Jira user. See README.md for configuration.
- [x] 1.3 Add workspace roles, invite flow, timezone, project mapping, provider connection health and onboarding resume. Keep private drafts and decision threads private.
  - Revision 007 passed on isolated PostgreSQL 17 with 15 backend tests, 25 Forge tests and a production UI build. Invitations are in-app and account-bound. The connection panel distinguishes configured Groq credentials from live Jira and API checks.
  - [ ] Apply migration and grants, deploy and configure the initial owner per README.md. Verify setup resume, project access loss, acceptance and revocation with two Jira accounts. Check the connected provider states on the installed site.

Acceptance test — describe a product, leave midway, return and correct the launch goal. Another founder sees only explicitly shared context.

## 2. Build continuous organizational memory

- [x] 2.1 Preserve multiple independent decisions and commitments from one transcript. Deduplicate replayed events and supersede only the same logical claim. Retain original evidence, authors, timestamps and versions.
  - Verified revision 008 on isolated PostgreSQL 17. The Friday-to-Monday test retains the Stripe decision and testing commitment, with Friday retrievable in history.
- [ ] 2.2 Add structured LLM extraction from founder chat, Slack and meetings. Capture subject, predicate, value, kind, topics, entities, sentiment, owners, due dates, confidence and source spans. Validate output and queue ambiguous facts for review.
- [ ] 2.3 Embed facts with model versioning, backfill and semantic duplicate checks. Evaluate pgvector against the existing PostgreSQL schema before adding another database.
- [ ] 2.4 Combine intent, keyword and vector matches, entity traversal, recency, confidence and optional reranking. Filter by workspace and current source permissions before retrieval. Cite evidence and surface relevant historical changes proactively.
- [ ] 2.5 Test contradictions, unrelated facts, revoked access, unsupported answers, retention, export and deletion. Benchmark retrieval against labeled conversations.

### Phase 2 verification record

- [x] 2.2a Private review queue, source quotes and offsets, selected publication, explicit replacements, local rules and mocked Groq responses for pasted excerpts.
- [ ] 2.2b Verify live extraction quality, richer date parsing and direct ingestion from permission-checked source connectors in phases 4–7.
- [x] 2.3a Versioned local concept vectors, duplicate warnings and backfill API. PostgreSQL 17 here lacks the vector extension. The existing real[] storage supports the small test corpus.
- [ ] 2.3b Run a trained embedding model against real examples, measure duplicate precision and benchmark pgvector at scale.
- [x] 2.4a Issue search, keyword and intent matching, cosine ranking, shared entity overlap, freshness, confidence, revision labels and source references.
- [ ] 2.4b Verify two-hop issue search and permission revocation on installed Jira. Proactive cross-source context and optional reranking remain open.
- [x] 2.5a Database tests cover contradictions, stale and cross-author writes, unsupported queries, author export, removal and expired reviews. Six labeled retrieval checks are regression examples.
- [ ] 2.5b Run representative retrieval benchmarks and verify provider and installed-site behavior. Schedule draft cleanup when job processing is available.

Acceptance test — a changed launch date wins over the previous date, both sources remain traceable and unrelated commitments survive.

### Development verification for features 6 through 14

Development 2.8.0 on 2026-12-21

- [x] Installed Jira dashboard verified signed workspace API and database access, Jira reads, conversation load and guided form question one.
- [x] EO-5 follow-up preview and rejection persisted with the same receipt. No Jira comment was posted.
- [x] Private decision history and author export returned empty states. A synthetic private meeting preview identified a commitment with person, topic and weekday plus a decision. Discard succeeded and issue search returned no matching facts.
- [ ] Confirm first owner before activation. Verify member invitations and revocation with a second account. Groq was unconfigured. Live provider checks, saving and revising decisions, publishing, populated search, export and removal remain pending.
- [x] Reproduced the Teamwork Graph hierarchy failure from the 2.8.0 Forge logs for EO-5, EO-9 and CLSD-2. Atlassian reported an unsupported IN evaluation while the pull request query succeeded. The issue view and Rovo now use visible Jira issue links first and keep Graph for code changes. Local tests cover direction, partial data and the logged failure.
- [x] Jira browser retest on 2026-12-21. EO-5 and CLSD-2 showed no visible blocking links or linked pull requests. The PROC-69 issue panel correctly listed the rejected PROC-70 dependency, excluded the unrelated INV-70 and did not reverse the relationship on PROC-70. The EO project page loaded automatically. Daily and weekly reports, dashboard pagination, preview rejection history and private draft isolation passed.
- [x] DEV 2.10.0 on 2026-12-21. Founder Copilot called Get issue context for PROC-69 and correctly cited PROC-70, ID 10970, Rejected, from Jira issue links. It distinguished a recorded link from an active blocker.
- [x] EO-5 approval posted [comment 84901](https://one-atlas-zpek.atlassian.net/browse/EO-5?focusedCommentId=84901) once. Refreshed history confirmed success. Do not replay this approval.
- [ ] Verify a real pull request and review development logs. Jira development search returned PLAT-4148, but neither the development panel nor Foundellect showed a visible PR. The positive automated test uses simulated data.
- [ ] Verify both external MCP reads with OAuth using `uv run --script scripts/verify-mcp.py` after the site admin enables access. Check EO project health and PROC-69 dependency identity.

Local coverage includes private approval history, environment alias validation, form publication, conversation follow-ups, workspace settings, issue-scoped draft selection, related facts, search during provider outages and author export and removal. See the Windows verification section in README.md for the development-only checks. Keep installed-site and live provider checks open until verified.

## 3. Connect tools and background processing

- [ ] 3.1 Verify installed Forge identity, signed remote, migrations, approval receipts, private decisions and facts. Exercise real blocker and PR links, Rovo citations and external MCP OAuth reads.
- [ ] 3.2 Add per-workspace OAuth installation, encrypted credentials, scope checks, refresh, revocation, user mapping and disconnect for Slack, GitHub, Calendar and meeting capture.
- [ ] 3.3 Add Redis and a worker queue for webhook ingestion and schedules. Verify signatures, deduplicate events, handle delayed delivery, bounded retries, rate limits, dead letters and replay. Track job status and provider cost.
- [ ] 3.4 Generalize approvals to typed actions with human-readable previews, source references, risk policy, expiration, rejection, revalidation, audit and reconciliation. Keep external writes approval-controlled by default. Treat transcripts as untrusted data.

Acceptance test — duplicate events yield one effect, an expired approval cannot execute and a disconnected provider shows missing evidence.

## 4. Learn the engineering team

- [ ] Connect Slack conversations to verified Jira and GitHub identities. Interview engineers about skills, availability, current work, working hours and support preferences.
- [ ] Ask focused follow-ups, avoid repeated questions, support pause and stop, and let engineers correct their profiles. Keep delivery history and workload tied to evidence.

Acceptance test — a returning engineer updates availability without repeating the interview.

## 5. Capture meetings

- [ ] Sync Google Calendar events, timezones, reschedules and cancellations. Allow authorized Recall.ai joins with participant notice and consent controls.
- [ ] Process speaker-attributed transcripts in chunks with Gemini or equivalent. Merge overlapping results and extract decisions, tasks, owners, deadlines, unresolved questions and risks with timestamps.
- [ ] Review uncertain items, preserve meeting access restrictions and connect confirmed commitments to memory and task proposals.

Acceptance test — a tentative suggestion stays pending and a confirmed action survives duplicate transcript delivery exactly once.

## 6. Plan and assign work

- [ ] Turn founder goals and meeting actions into milestones and Jira proposals with scope, acceptance criteria, dependencies, priority, estimates and deadlines.
- [ ] Recommend owners using skills, workload and availability. Explain alternatives and flag capacity conflicts or unknown owners.
- [ ] Preview, edit, approve, create and assign Jira issues. Verify writes and link each ticket back to the source commitment. Handle partial batches and retries.

Acceptance test — approving a two-task plan twice creates only two tickets with correct owners.

## 7. Run daily check-ins

- [ ] Schedule timezone-aware Slack follow-ups respecting quiet hours, leave, opt-outs and previously supplied updates.
- [ ] Ask about commits, PRs, CI, blockers and next steps. Resolve vague replies conversationally. Link responses to issues and memory with evidence.

Acceptance test — one relevant check-in reaches the correct engineer and an answered question stays closed.

## 8. Verify execution and escalate

- [ ] Ingest GitHub commits, branches, PRs, reviews, merges, CI and deployments. Correlate with Jira, Slack and deadlines by explicit links first. Ask for confirmation on uncertain matches.
- [ ] Compute an explainable 0–100 task score with evidence coverage, confidence, freshness and deadline factors. Distinguish unknown activity from stalled work. Calibrate against reviewed examples.
- [ ] Detect stalled delivery and conflicting updates. Escalate from Slack reminder to manager to founder with approval policy, cooldown, acknowledgments, pause and automatic resolution.

Acceptance test — a blocked PR triggers one appropriate reminder, then recovery cancels escalation. A disconnected repository cannot imply inactivity.

## 9. Report to the founder

- [ ] Separate actual completion transitions, merges and deployments from recently edited Done issues. Paginate or explicitly disclose coverage.
- [ ] Generate scheduled daily and weekly briefings covering shipped, slipped, blocked, needs attention and safe to ignore. Explain impact, owners, recommended decisions, confidence and citations in plain language.
- [ ] Answer follow-up questions using permission-filtered memory and live evidence through founder chat and Rovo. Support delivery preferences, feedback and corrections.

Acceptance test — every material claim opens a permitted source and unsupported questions get an explicit uncertainty response.

## 10. Prove the full workflow

- [ ] Run a sandbox scenario from meeting through memory, assignment, Slack, GitHub, escalation and founder report. Cover two tenants, stale permissions, provider outages and duplicate deliveries.
- [ ] Test accessibility, mobile layout, observability, backup and recovery. Document installation, secrets, costs, rollback and manual reconciliation.
- [ ] Pilot with founders and measure management time saved, incorrect assignments, missed risks, false escalations and citation accuracy. Tune confidence thresholds before widening automation.

