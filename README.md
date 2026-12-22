# Foundellect (Pathayo direction)

An AI project manager for founders, built on Atlassian Forge.

Founders talk in plain English. Foundellect turns product context and real engineering signals into clear status, risks, next steps, and approval-gated actions. The long-term loop is: meeting/context capture -> memory -> task assignment -> check-ins -> execution tracking -> founder reports.

Start with [the product vision](docs/PRODUCT_VISION.md), [the specification](SRS.md), [delivery matrix](docs/IMPLEMENTATION_STATUS.md), and [platform decisions](docs/decisions/platform.md). The first release gate is an installed Jira workflow with permission-filtered evidence and an approved change.

## Local development

Use Node 24.22.1, npm 11, Python 3.13 and PostgreSQL 16. Commands below
assume a virtual environment activated at the repository root.

```sh
python -m pip install -e "./backend[test]"
npm ci --prefix apps/forge-app
npm ci --prefix apps/forge-app/static/Foundellect-ui
npm run check --prefix apps/forge-app
npm run build --prefix apps/forge-app
```

Create a dedicated PostgreSQL database. Set `DATABASE_URL` to a PostgreSQL
connection URI for the migration owner and run `python -m alembic -c
backend/alembic.ini upgrade head`. Use an isolated database named
`foundellect_test` for tests. Grant a separate runtime role only CONNECT,
schema USAGE, SELECT/INSERT on workspace, audit_event and decision_version, and SELECT/INSERT/UPDATE
on approval. The role must not own tables or have superuser or BYPASSRLS.

Set `TEST_DATABASE_URL` to the migrated test database URI for that role.
Run `python -m pytest backend/app/tests -q`. Without that variable, database
tests skip. Test signing keys are generated in memory, never used at runtime.

For the server set `DATABASE_URL` to the runtime role URI, `FORGE_APP_ID`
to the registered app ARI and `FORGE_ENVIRONMENT_ID` to the full environment
ARI. From `backend` run `python -m uvicorn app.main:app`. The API does not
accept browser identity or unsigned local requests. Keep all secrets out of Git.

### Local remote with Docker Compose

Instead of managing PostgreSQL manually, create an ignored `.env` at the
repository root using `.env.example` as the field list. Choose **different**
random passwords for the migration owner and runtime role; keep the same
values when restarting a database volume. Set both Forge ARIs after registration.
Do not put a Forge API token in this file.

```powershell
docker compose up --build -d api
docker compose ps -a
curl.exe -i -X POST http://127.0.0.1:8010/api/v1/approvals
```

Expect a successful one-shot migration, a running API and `401` for the
unsigned request. This checks local reachability and denial, not FIT acceptance.
Only the API is published, on loopback. Stop with `docker compose stop`.

### Stable HTTPS for Forge development

Use the [account-bound ngrok dev domain](https://ngrok.com/docs/pricing-limits/free-plan-limits),
not a random tunnel URL. Configure `FOUNDELLECT_REMOTE` once in the root
`.env` as an unquoted HTTPS origin. The Windows ngrok agent must already
be configured. The Compose overlay mounts its config file read-only into
the official agent container, without copying the token into this repository.
On other systems set `NGROK_CONFIG_FILE` to the absolute agent config path.

```powershell
docker compose -f docker-compose.yml -f compose.ngrok.yml up -d --build ngrok
.\scripts\forge-check.ps1
```

The overlay connects the agent only to the API network. Neither PostgreSQL
nor the inspector is published. Request inspection and public API docs
are disabled. The API, database and agent restart with Docker unless
explicitly stopped. Keep Docker Desktop running and the machine awake.
The URL survives restarts; the service is offline while the host is off.
Use the overlay on subsequent development starts. Do not run another agent
on this domain. To take the public endpoint offline intentionally:

```powershell
docker compose -f docker-compose.yml -f compose.ngrok.yml stop ngrok
```

The checker loads only `FOUNDELLECT_REMOTE` from `.env` if not already
exported, probes the unsigned endpoint and sets the variable for Forge
commands in the same PowerShell session. Never deploy a development
tunnel as a production remote.

For an independent database test run use a separate project and volume:

```powershell
$env:LOCAL_DB = "foundellect_test"
docker compose -p foundellect-tests run --build --rm tests
docker compose -p foundellect-tests stop
Remove-Item Env:LOCAL_DB
```

## Installed-site checklist

For the registered development installation on Windows, run
`.\scripts\verify-live.ps1` from the repository root in interactive PowerShell.
Use `.\scripts\verify-live.ps1 -Browser Brave` to use Brave instead of Edge.
The guided run uses a separate browser profile and requires its own Jira sign-in.
For manual checks, open the installed app link in your normal signed-in browser.
Use the official Forge prompt for CLI login. Never share credentials or save them in `.env`.
Run one check at a time. This does not register or deploy a Forge app.

- The default `npm run verify:jira --prefix apps/forge-app` remains read-only.
  The guided launcher adds optional setup, Rovo, a user-controlled comment
  review and an external MCP client. Enter skips an optional action.
- Type `FTEST` only after checking each proposal. Setup validates project
  key availability separately from a Jira 404. It refuses a differently
  named project, unexpected work, duplicate titles and partial issue lists.
  Check Jira directly before retrying any interrupted create or link operation.
- For Rovo, confirm the agent name, cited issue keys and tool results. A
  sidebar opening alone is not evidence of a grounded answer.
- Comment approval requires a manual click in Jira. The runner checks the
  preview, then compares the resulting Jira comment ID, text and author.
  To test expiry, allow the preview to expire before attempting approval.
  Do not repeat an uncertain post.
- The optional SDK client uses Atlassian OAuth with a loopback callback and
  PKCE. Select only `geekaadarshdev.atlassian.net` and review the requested
  access. Tokens and the browser session are not saved. The client compares
  the two read-tool reports with Jira rather than trusting a successful HTTP
  response. OAuth client registration is distinct from Forge app registration.
- Only check labels and timestamps go to the ignored `.tools/live-checks.log`.
  An absent, skipped or `PENDING` result is not a pass.

1. Resolve the [platform gates](docs/IMPLEMENTATION_STATUS.md). Use an authorized
   developer account and a dedicated development site. Set
   `FOUNDELLECT_REMOTE` (the HTTPS origin of the remote) in the CLI environment.
2. From `apps/forge-app` run `npm run preflight`. Require a clean result before an
   approved development deployment and test installation. Check requested
   Jira and Teamwork Graph grants with a site admin.
3. Open the project page and the new Jira issue view. For older views use
   the Foundellect global page and enter a key. Compare evidence to source
   work, then test denied permissions, an expired preview and a changed issue.
   Only approve a real comment on a designated test issue with permission.
4. Exercise Founder Copilot with a known project key. Have the admin enable
   external MCP tools for the installation. Connect an OAuth 2.1 client to
   `https://mcp.atlassian.com/forge/<appId>` for that site, list tools and
   compare both reads to Jira as the same user. Neither tool can write.
5. Open **Company Brain** in an issue review. Record a private decision and
   rationale. Confirm it survives reload, then save a replacement and check
   the previous version. A stale edit from another tab must be rejected.
   A second user must not see the note, even if they can access the issue.
   Remove issue access on the test site and verify a new read is denied.

The Custom UI needs Forge bridge context, not a standalone development
server. Disconnected states are intentional. Never retry an uncertain Jira
comment without first checking the issue and audit history.

### Forge CLI on Windows

From the repository root, if using the workspace-local tools:

```powershell
$env:Path = "$PWD\.tools\node24\node_modules\node\bin;$PWD\.tools\node_modules\.bin;$env:Path"
forge.cmd login
forge.cmd whoami
```

Foundellect is already registered. **Do not run `forge register` again.**
The application manifest contains the issued app ARI. The Compose example
uses the same app and the development environment only. All preflight linting
and deployment must use `apps\forge-app\manifest.yml`.

If the IDE terminal is authenticated but an automation session is not, run
`.\scripts\forge-check.ps1` from the repository root in the authenticated
PowerShell session. The script uses the same local `forge.cmd`, checks the
remote origin, lists the app environments and runs preflight. It never
copies credentials or registers, deploys or installs anything. Set
`FOUNDELLECT_REMOTE` to the actual remote HTTPS origin, not the Jira site URL.

For a fresh checkout install the supported Node version and Forge CLI 16.1.0
first. Foundellect is already registered; keep the issued app ARI and do not
repeat registration to fix a lint failure. The committed manifest is
environment-based: supply that same ARI as `FORGE_APP_ID`. With the CLI on
your PATH, use `npm run preflight` from `apps/forge-app`. The preflight does
not register, deploy, install, modify the manifest or approve any lint
findings.
## Founder conversation

Run the normal Compose migration and bootstrap through revision 006 before deploying this Forge build. Existing installations need the new table grants. On Founder home, select **Start or resume conversation**. The first message seeds a private conversation from any existing guided answers. Later edits to the guided form stay separate.

Local mode works without a key. Try “We are building digital menus. We serve cafes. We launch Friday. Success means five pilots.” Use the field selector for exact answers or corrections. All turns are stored privately per author and site. The UI shows the ten latest exchanges. Review the four quotes and choose **Confirm and share** to write them to workspace memory. Sharing updates this author's prior facts and retains history. It does not post to Jira.

For optional AI extraction, set `FOUNDER_AI_KEY` and `FOUNDER_AI_MODEL` in the backend Compose environment to a Groq key and a model supporting JSON object responses. Recreate the API service. Keep credentials out of the Forge UI. Only opted-in free-text requests send the new message, current answers and previous question to Groq. Exact field edits run locally. The backend rejects unsupported quotes and falls back to local extraction on provider errors. The follow-up question is chosen by application rules.
## Workspace setup

Apply migration 007 and the bootstrap grants before deploying the corresponding Forge build. On Founder home expand **Settings, team and connections** to find your site and account IDs. Set `WORKSPACE_OWNERS=<site-id>=<account-id>` in the backend environment and recreate the API container. Use comma-separated pairs without spaces for multiple sites. Only the configured account can activate a workspace. Activation persists the owner in the database. Changing the variable later does not transfer ownership.

Save a company and timezone, then optionally map one Jira project. Saved settings resume on reload. The project shortcut checks the viewer's Jira permissions. The timezone is saved for scheduling and existing date checks still use UTC. The connection panel checks the signed backend, database and Jira project search. Groq status reflects configuration only.

Owners can invite admins or members. Admins can edit settings and manage ordinary members. Invitations use the account ID shown on the recipient's settings screen, expire in seven days and appear on Founder home without sending email. Recipients can accept or decline. Removal revokes workspace access without changing Jira permissions. To change a role, remove the seat and invite the account again.

Until activation, shared facts retain the existing site-wide behavior. Activation limits shared memory reads, writes and publication to the owner and accepted accounts, including access to existing workspace facts. Private drafts, chats and issue decisions remain author-scoped. Workspace membership does not grant access to restricted Jira projects.
## Continuous issue memory

Apply migration 008 with the bootstrap grants and deploy the backend and Forge build together. On the issue panel, open **Issue memory** to add an independent note, revise your own note, search or include prior versions. **Review a conversation or meeting** accepts manually pasted, authorized excerpts. Select the source and a reference that identifies the conversation. Include only material appropriate for the Jira issue's audience. Approval publishes selected quotes and metadata to workspace memory. Unselected quotes are discarded. A new quote can replace a visible active claim of the same kind by its author. The original stays in history.

The extraction API changed. POST /api/v1/memory/extract now creates a private review. GET /api/v1/memory/reviews lists pending drafts for an issue. POST /api/v1/memory/reviews/{id} confirms selected indices or discards the draft with an empty selection. Drafts expire after 30 days. The author's next queue read or extraction clears expired candidate text. There is no scheduled purge yet. Source offsets are zero-based with an exclusive end in the trimmed excerpt. Dates without precise times remain evidence text. Groq is opt-in and uses the founder model settings. Pasted excerpts do not establish live Slack or meeting access.

Search checks Jira access in Forge and filters by workspace, issue key and issue ID before ranking up to 1,000 recent records. Local concept vectors use hashed terms and a small synonym dictionary. Set MEMORY_EMBED_URL and MEMORY_EMBED_MODEL only for an approved self-hosted embeddings service accepting OpenAI-style input arrays. That service receives published fact text and search queries. Version the model name when changing weights. POST /api/v1/memory/backfill indexes up to 50 records per call for the signed author. Repeat until indexed is zero. If the configured model is unavailable, approved facts stay searchable by keyword. Run backfill once the provider recovers. Issue search places up to eight related active facts after direct results using at most two links through shared entities within the permitted issue. Draft similarity warnings always use local vectors.

The signed backend supports GET /api/v1/memory/export with issue, issue_id and offset for an author's own issue facts, 100 per page. POST /api/v1/memory/facts/{id}/remove requires the issue, issue_id and confirmed=true. It clears the author's selected fact content, vectors and edges, leaving opaque replay and audit records, timestamps and version links. This does not remove separate source documents, backups or private conversations. Use **Export my issue facts** or **Remove my fact** in Issue memory. The same issue ID is required when reviewing or discarding an extracted draft. The latest preview opens first, even with more than five drafts.


## Verify the Jira development build on Windows

1. In the repository root, restart the previous local runner using Ctrl+C in its own terminal followed by `.\.venv\Scripts\python.exe scripts\run-local.py`. This applies migrations and starts the API. Leave it running.
2. Keep the approved HTTPS tunnel open. For a new development tunnel run `ngrok http http://127.0.0.1:8010 --inspect=false` in a separate terminal. Leave request inspection disabled to protect Forge tokens.
3. In a PowerShell terminal signed in to Forge run `.\scripts\verify-development.ps1`. This checks the local and tunneled routes, unsigned request rejection, tests, build, Forge identity and lint. An operator-managed HTTPS origin can be specified with `-Remote https://your-api.example` instead of local ngrok discovery. Only use an origin you control.
4. Append `-Deploy` to publish to Foundellect development. If Forge reports that installation changes are required, rerun with `-Upgrade` and review the grants for the development Jira site. A changed tunnel origin requires a new deployment.
5. Reload Founder home and open **Settings, team and connections**. Verify the signed account, site and connection. Confirm the intended owner before adding the displayed WORKSPACE_OWNERS entry to .env and restarting the API. Preserve other configured owners.
6. Test on a permitted development issue. Prepare and reject a comment and check your history. Verify a private decision survives refresh. Complete the guided brief and inspect the sharing confirmation. Preview a permitted excerpt, check its quotes and share only approved details. Search, export and remove a test fact. Check visibility with a second invited user and after revocation. A successful unsigned probe alone does not verify the signed flow.
