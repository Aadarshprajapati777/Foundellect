"""Start a dedicated loopback-only PostgreSQL cluster and signed Forge API."""
import argparse
import errno
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time

import httpx
import psycopg

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / ".tools" / "local-pg17"
DATA = STORE / "data"
DB_PORT = 55432
API_PORT = 8010
DB = f"postgresql://postgres@127.0.0.1:{DB_PORT}/"
API = f"http://127.0.0.1:{API_PORT}"


def run(*args, env=None):
    subprocess.run(args, check=True, env=env, cwd=ROOT / "backend")


def settings():
    result = {}
    for line in (ROOT / ".env").read_text(encoding="utf-8-sig").splitlines():
        key, sep, value = line.partition("=")
        if sep and not key.startswith("#"):
            result[key.strip()] = value.strip().strip("'\"")
    for name in ("FORGE_APP_ID", "FORGE_ENVIRONMENT_ID"):
        if not result.get(name, "").startswith("ari:"):
            raise RuntimeError(f"Set {name} in .env")
    if min(len(result[k]) for k in ("OWNER_PASSWORD","RUNTIME_PASSWORD")) < 24 or (
            result["OWNER_PASSWORD"] == result["RUNTIME_PASSWORD"]):
        raise RuntimeError("Choose distinct local database passwords of at least 24 characters")
    return result


def probe(process):
    with httpx.Client(base_url=API, trust_env=False, timeout=4) as client:
        for _ in range(12):
            if process.poll() is not None:
                raise RuntimeError("API exited during startup")
            try:
                schema = client.get("/openapi.json", timeout=httpx.Timeout(8, connect=1)).raise_for_status().json()
                break
            except (httpx.ConnectError, httpx.ConnectTimeout):
                time.sleep(.25)
        else:
            raise RuntimeError("API did not start")
        client.get("/docs").raise_for_status()
        count = 0
        for path, methods in schema["paths"].items():
            url = re.sub(r"\{[^}]+\}", "00000000-0000-0000-0000-000000000000", path)
            for method in methods:
                if method not in ("get", "post"):
                    continue
                response = client.request(method, url)
                if response.status_code != 401 or not response.headers.get("x-request-id"):
                    raise RuntimeError(f"Unexpected unsigned response from {path}: {response.status_code}")
                count += 1
        print(f"API ready at {API}/docs. {count} operations rejected unsigned requests.", flush=True)


def already_running():
    busy = []
    for port in (API_PORT, DB_PORT):
        with socket.socket() as sock:
            try:
                sock.bind(("127.0.0.1", port))
            except OSError as exc:
                if exc.errno != errno.EADDRINUSE and getattr(exc, "winerror", None) not in (10048, 10013):
                    raise
                busy.append(port)
    if not busy:
        return False
    if API_PORT in busy:
        try:
            response = httpx.get(API + "/openapi.json", trust_env=False, timeout=3)
            if response.is_success and response.json()["info"]["title"] == "Foundellect":
                print(f"Foundellect API is already running at {API}/docs. No second instance started.")
                return True
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            pass
    names = {API_PORT: "FastAPI", DB_PORT: "PostgreSQL"}
    ports = ", ".join(f"{p} ({names[p]})" for p in busy)
    raise SystemExit(
        f"Cannot start Foundellect. Port in use: {ports}. No services were stopped.\n"
        f"Check in PowerShell: Get-NetTCPConnection -State Listen -LocalPort {','.join(map(str, busy))}"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Stop after startup and HTTP checks")
    args = parser.parse_args()
    if already_running():
        if args.check:
            raise SystemExit("Startup checks skipped. Stop the existing instance before running --check.")
        return
    cfg = settings()
    for name in ("initdb", "pg_ctl"):
        if not shutil.which(name):
            raise RuntimeError(f"Add the PostgreSQL bin directory to PATH for {name}")
    STORE.mkdir(parents=True, exist_ok=True)
    if not (DATA / "PG_VERSION").exists():
        with tempfile.TemporaryDirectory() as directory:
            password = Path(directory) / "password"
            password.write_text(cfg["OWNER_PASSWORD"], encoding="utf-8")
            run("initdb", "-D", DATA, "-U", "postgres", "-A", "scram-sha-256",
                "--pwfile="+str(password), "-E", "UTF8", "--locale=C")
    run("pg_ctl", "-D", DATA, "-l", STORE / "postgres.log", "-o", f"-p {DB_PORT} -h 127.0.0.1", "-w", "start")
    try:
        with psycopg.connect(DB+"postgres", password=cfg["OWNER_PASSWORD"], autocommit=True) as db:
            if not db.execute("SELECT 1 FROM pg_database WHERE datname='foundellect'").fetchone():
                db.execute("CREATE DATABASE foundellect")
        url = DB+"foundellect"
        run(sys.executable, "bootstrap.py", env=dict(os.environ, DATABASE_URL=url,
            PGPASSWORD=cfg["OWNER_PASSWORD"], RUNTIME_PASSWORD=cfg["RUNTIME_PASSWORD"]))
        with psycopg.connect(url, password=cfg["OWNER_PASSWORD"]) as db:
            print("Database migration", db.execute("SELECT version_num FROM alembic_version").fetchone()[0])
        env = dict(os.environ, DATABASE_URL=url.replace("postgres@", "foundellect_api@"),
                   PGPASSWORD=cfg["RUNTIME_PASSWORD"])
        for key in ("FORGE_APP_ID", "FORGE_ENVIRONMENT_ID", "WORKSPACE_OWNERS", "FOUNDER_AI_KEY",
                    "CONNECTOR_SITE_ID", "RECALL_REGION", "RECALL_API_KEY", "SLACK_TEAM_ID", "SLACK_ASSIGNEES",
                    "SLACK_BOT_TOKEN", "FOUNDER_AI_MODEL", "CEREBRAS_API_KEY", "CEREBRAS_MODEL", "MEMORY_EMBED_MODEL", "MEMORY_EMBED_URL"):
            if key in cfg:
                env[key] = cfg[key]
        for key in ("OWNER_PASSWORD","RUNTIME_PASSWORD","FORGE_API_TOKEN"):
            env.pop(key, None)
        with psycopg.connect(env["DATABASE_URL"], password=env["PGPASSWORD"]) as db:
            for table in ("workspace", "memory_review", "approval", "founder_turn", "workspace_profile"):
                db.execute("SELECT 1 FROM " + table + " LIMIT 1")
        env["FOUNDELLECT_AUTH_DIAGNOSTICS"] = str(STORE / "forge-auth.log")
        env["FOUNDELLECT_LOCAL_RECALL"] = "1"
        process = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app",
                                    "--host", "127.0.0.1", "--port", str(API_PORT), "--no-access-log"],
                                   cwd=ROOT / "backend", env=env)
        try:
            probe(process)
            if not args.check:
                process.wait()
        except KeyboardInterrupt:
            pass
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait()
    finally:
        run("pg_ctl", "-D", DATA, "-m", "fast", "-w", "stop")


if __name__ == "__main__":
    main()
