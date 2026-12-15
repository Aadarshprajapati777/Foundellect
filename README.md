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
Only the API is published, on loopback. Point a separately approved HTTPS
development tunnel at **8010**, not PostgreSQL. Disable request capture on
the tunnel to avoid recording Forge tokens. Export `FOUNDELLECT_REMOTE` and
`FORGE_APP_ID` in the Forge CLI shell; Compose's `.env` is not a substitute
for that shell configuration. Restart `api` when changing ARIs. Stop with
`docker compose stop`.

For an independent database test run use a separate project and volume:

```powershell
$env:LOCAL_DB = "foundellect_test"
docker compose -p foundellect-tests run --build --rm tests
docker compose -p foundellect-tests stop
Remove-Item Env:LOCAL_DB
```

## Installed-site checklist

1. Resolve the [platform gates](docs/IMPLEMENTATION_STATUS.md). Use an authorized
   developer account and a dedicated development site. Set `FORGE_APP_ID` and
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

For the **first registration only**, after checking that the owning developer
space does not already contain Foundellect, run `.\scripts\forge-register.ps1`
from the root. It uses the interactive CLI login if needed and leaves all
developer-space and terms prompts to you. Use `-WhatIf` to preview instead.
The CLI writes the new app ARI into `.tools\registration\manifest.yml`, which
is ignored by Git and **never** used for deployment. The checker reads this
ARI automatically. If registration is interrupted, check the developer console
before retrying: an app may have been created even if the command failed.
All preflight linting and deployment must use `apps\forge-app\manifest.yml`.

If the IDE terminal is authenticated but an automation session is not, run
`.\scripts\forge-check.ps1` from the repository root in the authenticated
PowerShell session. The script uses the same local `forge.cmd`, checks the
two manifest inputs, lists the app environments and runs preflight. It never
copies credentials or registers, deploys or installs anything. Set the two
inputs in that shell using the existing app ARI from the developer console
and the actual remote HTTPS origin. Do not substitute the Jira site URL.

For a fresh checkout install the supported Node version and Forge CLI 16.1.0
first. [Register](https://developer.atlassian.com/platform/forge/cli-reference/register/)
only once, after selecting the owning developer space. Registration writes the
app ARI to the manifest. Keep that ARI for subsequent runs and do not repeat
registration to fix a lint failure. If using the committed environment-based
manifest, supply that same ARI as `FORGE_APP_ID`. The preflight does not
register, deploy, install, modify the manifest or approve any lint findings.
