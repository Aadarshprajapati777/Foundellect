"""Provision the isolated development database. Never run this in the API process."""
import os

import psycopg
from alembic import command
from alembic.config import Config
from psycopg import sql


def main():
    url = os.environ["DATABASE_URL"]
    if url not in ("postgresql://postgres@db/foundellect", "postgresql://postgres@db/foundellect_test",
                   "postgresql://postgres@127.0.0.1:55432/foundellect",
                   "postgresql://postgres@127.0.0.1:55433/foundellect"):
        raise RuntimeError("Expected a local Foundellect development database")
    command.upgrade(Config("alembic.ini"), "head")
    password = os.environ["RUNTIME_PASSWORD"]
    if len(password) < 24 or password == os.environ["PGPASSWORD"]:
        raise RuntimeError("Choose distinct development secrets of at least 24 characters")
    with psycopg.connect(url) as db:
        role = db.execute("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='foundellect_api'").fetchone()
        if not role:
            db.execute(sql.SQL("CREATE ROLE foundellect_api LOGIN PASSWORD {}").format(sql.Literal(password)))
        elif any(role):
            raise RuntimeError("The API role must be subject to row-level security")
        db.execute("GRANT USAGE ON SCHEMA public TO foundellect_api")
        db.execute("GRANT SELECT, INSERT ON workspace, audit_event, decision_version, founder_brief, founder_turn TO foundellect_api")
        db.execute("GRANT SELECT, INSERT, UPDATE ON approval TO foundellect_api")
        db.execute("GRANT SELECT, INSERT, UPDATE ON connector_action TO foundellect_api")
        db.execute("GRANT SELECT, INSERT, UPDATE ON workspace_profile, workspace_seat TO foundellect_api")
        db.execute("GRANT SELECT, INSERT, UPDATE ON memory_entity, memory_fact, memory_edge TO foundellect_api")
        db.execute("GRANT SELECT, INSERT, UPDATE ON memory_review, memory_batch TO foundellect_api")
        db.execute("GRANT DELETE ON memory_edge, memory_entity TO foundellect_api")
    with psycopg.connect(url.replace("postgres@", "foundellect_api@"), password=password) as db:
        db.execute("SELECT id FROM approval LIMIT 1")


if __name__ == "__main__":
    main()
