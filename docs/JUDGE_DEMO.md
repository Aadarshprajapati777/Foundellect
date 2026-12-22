# Foundellect | Apps for Software Teams

**Pitch:** A founder can follow a commitment from a meeting quote to an approved
Jira subtask, see what might delay it and ask Rovo to explain the evidence.
Forge runs the Jira dashboard, project page, issue panel, user-context
resolvers, Rovo agent, reusable skill and two read-only MCP tools. The
signed remote stores private drafts, shared memory and approval receipts.

## Before recording

- Use only the isolated FTEST site data. Link a real test PR through a
  connected GitHub or Bitbucket repository. A pasted link is not Graph proof.
- Run `.\scripts\verify-live.ps1 -Browser Brave`. Review every prompt. Do not
  repeat an uncertain write. Record only the app, never login or consent screens.
- Optional: activate the owner under Settings, map FTEST and set
  `CONNECTOR_SITE_ID` to the Jira cloud ID in the ignored local environment.
  Slack needs the intended `SLACK_TEAM_ID`, a `SLACK_BOT_TOKEN` with
  `chat:write` and `im:history`, and a `SLACK_ASSIGNEES` JSON map of consenting
  Jira account IDs to Slack member IDs. Recall needs `RECALL_REGION` and
  `RECALL_API_KEY`. Only use authorized calls with all participants' consent.
  Provider billing and retention apply. Neither provider is required for pasted notes.

## Four-minute walkthrough

1. **0:00** Show the open launch issue and its payment blocker. Explain why an open dependency differs from an old link.
2. **0:30** Meetings: choose the launch issue. Paste the demo excerpt
   "Ava will verify payment receipts by Friday. We decided to keep the old checkout until verification."
   Extract privately, select the commitment, then share it. Never describe pasted text as live meeting capture.
3. **1:15** Draft a subtask. Check the acceptance criterion, assignee and date. Approve once on authorized test data only. Open the Jira receipt and compare it to the preview.
4. **2:00** Inspect the issue's score, unknowns and actual Graph PR status. Show the PR in its source system. A merge does not prove deployment.
5. **2:45** Ask Founder Copilot: "What threatens launch on this issue? Cite the blocker and explain what you cannot verify." Show its tool call and compare the answer to Jira.
6. **3:25** Show an authorized external MCP client listing and calling `get-project-health` and `get-issue-context`. Compare issue key, title and status to Jira. End on the recommended next action by **4:10**.

## Submission gates

Only claim Agent, MCP and Teamwork Graph bonuses with successful recordings.
Provide a public YouTube URL under five minutes. For judge access, use an
approved production environment with a durable remote and matching FIT
configuration, then [enable Forge Sharing](https://developer.atlassian.com/platform/forge/distribute-your-apps/).
Have an independent site admin test the installation link, grant reviewed
access, and open Jira > Apps > Foundellect. The developer site URL is not
an install link. Forge restricts link sharing for apps submitted to Marketplace;
confirm access with the organizers before pursuing that bonus. Supply an
actual listing or review ticket, not a draft.
