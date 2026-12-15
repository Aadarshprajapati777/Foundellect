# Platform decisions - 2026-12-16

Source: SRS sections 4, 8-12, 16, 23. Official references checked against
[Forge manifest](https://developer.atlassian.com/platform/forge/manifest-reference/)
and the linked module pages. Documentation is not installed-site evidence.

1. **Custom UI.** Share React, TypeScript and Atlaskit across
   [issue panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/),
   [project](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-project-page/)
   and [global](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/)
   pages. Global lookup covers old issue views. Bridge calls a resolver,
   never direct privileged requests. Later modules `jira:issueAction`, `macro`
   and `bitbucket:repoPullRequestOverviewPanel` require separate checks of
   product availability, grants and app compatibility before enabling.
2. **Remote.** Keep Jira operations in Forge asUser. Use
   [invokeRemote](https://developer.atlassian.com/platform/forge/runtime-reference/invoke-remote-api/)
   with compute and storage for FastAPI/PostgreSQL, not browser bearer credentials.
   An execution claim precedes a Jira write; ambiguous outcomes require
   reconciliation, not blind retries.
3. **Identity.** Verify the [FIT](https://developer.atlassian.com/platform/forge/remote/essentials/)
   signature against Forge JWKS, issuer, app audience, environment, validity,
   installation, Jira cloud and user. Map that installation/site to one
   workspace, restrict approval access to its requester. Never infer a user
   from unsigned payloads or use app permissions on denial.
4. **Graph.** Prefer [curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/)
   via `asUser().requestTeamworkGraph` over persisted traversals. No raw Cypher.
   `jiraWorkItemHierarchy` v1: same-site issue ARI from verified cloud and
   numeric Jira ID, `BLOCKED_BY`, `read:graph:issue:jira` and
   `read:graph:issue-status:jira`, paged edges of
   JiraWorkItem id/title/status. Empty is inconclusive, 429 or partial errors
   preserve Jira evidence. Never label REST data as graph results.
   `jiraWorkItemLinkedExternalPullRequests` v1 uses the same input plus
   `read:graph:pull-request:external` for ExternalPullRequest id/title.
   Show up to ten with a truncation indicator. A linked change is not proof
   of review, merge or deployment. See `apps/forge-app/tests/graph.test.ts`.
5. **Agent.** [Rovo skill](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-skill/)
   references a same-app GET action, not scripts or nested skills. Keep
   agent instructions separate from deterministic risk and policy. Bound
   action dependencies (5 MB limit). `rovo:agentConnector` requires a separate
   A2A 1.0 implementation, deferred.
6. **MCP.** One [rovo:mcp](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)
   with a read-only allowlist first (maximum 50 actions); include app.rovo
   ahead of Jan 5, 2027. No standalone server. Admin enables external tools,
   then test OAuth 2.1 consent and invocation on the installed site.

## Jira API inventory

[Jira REST v3](https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/):
`read:jira-work` for GET issue/{issueIdOrKey}, project/search, mypermissions,
comments and enhanced search/jql; `write:jira-work` for issue creation,
update, assignment, issueLink and issue comments. Check operation-specific
project permissions before writes. Only enable routes as implemented.
Scopes are not permission grants.

[Competition rules](https://codegeist2026.devpost.com/rules): submission closes
December 22 at noon Pacific. Prioritize the installed launch-risk slice.
