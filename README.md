# Foundellect

An AI operating partner for startup founders, built on Atlassian Forge.

Start with [the specification](SRS.md), [delivery matrix](docs/IMPLEMENTATION_STATUS.md)
and [platform decisions](docs/decisions/platform.md). The first release gate is
an installed Jira workflow with permission-filtered evidence and an approved change.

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
first. With the CLI on your PATH, use `npm run preflight` from `apps/forge-app`.
