# Product vision (Pathayo idea -> Foundellect)

## North star

Build an AI project manager for founders.

A founder talks in plain English. The system runs the engineering management loop: understand product context, remember decisions, plan and assign work, track execution from real signals, check in with engineers, escalate when work stalls, and report back in human terms.

The goal is not more project-management software. The goal is for the founder to finally know what is actually happening.

## Core loop

Meeting capture -> Memory -> Task assignment -> Check-ins -> Execution tracking -> Founder reports.

## What the system must do

### 1. Learn the product
- Founder explains what they are building in plain language.
- System asks focused follow-up questions and stores context.
- Memory keeps decisions, people, conversations, commitments, and context.
- Memory updates when facts change (supersede, do not only accumulate).

### 2. Interview engineers
- Automated conversational interviews (Slack-first).
- Learn skills, shipping patterns, support needs, and current work.
- Maintain a living profile per engineer/team member.

### 3. Plan and assign work
- Break product goals into actionable work.
- Match tasks to skills/availability.
- Create/update Jira work with founder approval.

### 4. Join meetings
- Join meetings (Recall.ai), transcribe, extract decisions/action items/owners/deadlines/risks.
- Low-confidence items go to approval queue.
- High-impact actions require human approval.

### 5. Check in every day
- Slack check-ins for status/blockers/follow-ups.
- Engineer-facing language: commits, PRs, CI, blockers.
- Founder-facing language: plain English outcomes and risks.

### 6. Track execution
- Connect commits/PRs/messages/deadlines to assigned work.
- Execution score (0-100) based on real activity, deadlines, confidence.
- Escalation rules when stalled: Slack nudge -> manager -> founder.

### 7. Report back
- Weekly founder report: shipped, slipped, blocked, needs attention, can ignore.
- Every claim cites evidence and confidence.

## Trust model

- Useful autonomy, not maximum autonomy.
- Evidence-based reasoning; confidence scoring.
- Approval queue for uncertain/high-impact decisions.
- Never silently turn ambiguous comments into real work.
- Human control for assignments/messages/external actions by policy.

## Memory model (target)

- Per-organization isolated graph memory.
- Atomic facts: subject, predicate, value, topics, entities, sentiment, due dates, source, confidence, timestamps.
- Embeddings + dedupe + contradiction/supersession.
- Hybrid retrieval: intent + vector + graph traversal + recency + optional rerank.
- Retrieved context must be permission-filtered and auditable.

## Current Foundellect slice (already aligned)

- Forge Jira surfaces: global/project/issue UI.
- Jira read + risk signals (overdue/blocked/open work).
- Teamwork Graph evidence (blockers, linked PRs) with provenance/warnings.
- Rovo agent + skill + actions (read-only) and MCP tool exposure.
- Approval-gated Jira follow-up comment (preview, digest, stale check, audit).
- Per-workspace decision memory (append/supersede) with RLS.
- Founder-friendly plain-language evidence UI.

## Gap map (next implementation order)

1. **Execution evidence (now):** GitHub PR/commit/CI + Jira links; Teamwork Graph depth; blocker/owner evidence.
2. **Founder report loop:** weekly/daily briefing from real signals (shipped/slipped/blocked/needs attention).
3. **Memory graph:** fact extraction pipeline, entity graph, dedupe/supersede, hybrid retrieval.
4. **Meeting capture:** Recall.ai transcripts -> decisions/actions/risks -> approval queue.
5. **Slack check-ins/interviews:** conversational check-ins, engineer profiles, escalation rules.
6. **Assignment engine:** skill/availability matching, proposal-first Jira task creation.
7. **Execution score:** deterministic 0-100 score with evidence/confidence breakdown.

## Constraints

- Keep Forge app identity/install and existing security model.
- No fake data or fake success states.
- Source systems remain authoritative (Jira/GitHub/Slack/Calendar/Mail).
- Approval required for external/high-impact actions.
- Tenant isolation and permission filtering everywhere.
