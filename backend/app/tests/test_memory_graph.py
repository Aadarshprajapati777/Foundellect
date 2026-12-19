import os
import time
from types import SimpleNamespace
from uuid import uuid4

import jwt
import psycopg
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.auth import forge
from app.main import app

client = TestClient(app)


@pytest.fixture
def signed(monkeypatch):
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setattr(forge.keys, "get_signing_key_from_jwt",
                        lambda _: SimpleNamespace(key=private.public_key()))
    monkeypatch.setenv("FORGE_APP_ID", "test-app")
    monkeypatch.setenv("FORGE_ENVIRONMENT_ID", "development")
    site = str(uuid4())
    now = int(time.time())

    def headers(actor="user", cloud=site, **overrides):
        claims = {"iss": "forge/invocation-token", "aud": "test-app", "iat": now, "nbf": now,
                  "exp": now + 60, "principal": actor, "context": {"cloudId": cloud},
                  "app": {"id": "test-app", "environment": {"id": "development"},
                          "installation": {"id": "test-install",
                                           "contexts": [{"name": "jira", "cloudId": cloud}]}},
                  **overrides}
        token = jwt.encode(claims, private, algorithm="RS256")
        return {"Authorization": f"Bearer {token}", "Idempotency-Key": str(uuid4())}
    return headers


@pytest.fixture
def database(monkeypatch):
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("requires migrated TEST_DATABASE_URL")
    assert url.endswith("/foundellect_test")
    monkeypatch.setenv("DATABASE_URL", url)
    return url


def test_fact_ingest_dedupe_supersession_and_search(signed, database):
    actor = "user-a"
    headers = signed(actor)
    fact = {
        "subject": "CLSD-2",
        "predicate": "status",
        "value": "Blocked by API outage",
        "fact_kind": "risk",
        "entity_type": "jira_issue",
        "entity_key": "CLSD-2",
        "topics": ["release", "outage"],
        "entities": [{"type": "jira_issue", "key": "CLSD-2", "name": "CLSD-2"}],
        "source_type": "jira",
        "source_id": "CLSD-2:comment:1",
        "confidence": 0.8,
    }
    created = client.post("/api/v1/memory/facts", headers=headers, json={"facts": [fact]})
    assert created.status_code == 200, created.text
    body = created.json()
    assert body["inserted"] == 1
    assert body["deduped"] == 0
    first = body["items"][0]
    assert first["status"] == "active"
    assert "workspace_id" not in first and "actor" not in first

    # idempotent same request
    again = client.post("/api/v1/memory/facts", headers=headers, json={"facts": [fact]})
    assert again.status_code == 200
    assert again.json()["items"][0]["id"] == first["id"]
    assert again.json()["deduped"] == 1

    # new value for same subject+predicate should supersede old active fact
    headers2 = {**signed(actor), "Idempotency-Key": str(uuid4())}
    updated = {**fact, "value": "Recovered after API outage", "source_id": "CLSD-2:comment:2"}
    res2 = client.post("/api/v1/memory/facts", headers=headers2, json={"facts": [updated]})
    assert res2.status_code == 200, res2.text
    assert res2.json()["inserted"] == 1
    assert res2.json()["superseded"] >= 1

    # search returns newest relevant fact
    search = client.get("/api/v1/memory/search", headers=signed(actor), params={"q": "Recovered outage", "entity_key": "CLSD-2"})
    assert search.status_code == 200
    items = search.json()
    assert items
    assert items[0]["value"] == "Recovered after API outage"
    assert items[0]["status"] == "active"

    # list shows superseded history when requested
    all_items = client.get("/api/v1/memory/facts", headers=signed(actor), params={"entity_key": "CLSD-2", "status": "all"}).json()
    statuses = {i["status"] for i in all_items}
    assert "active" in statuses and "superseded" in statuses

    # tenant isolation (different workspace/site)
    other = client.get("/api/v1/memory/search", headers=signed("other-user", cloud=str(uuid4())), params={"q": "Recovered outage"})
    assert other.status_code == 200
    assert other.json() == []

    with psycopg.connect(database) as db:
        # RLS: no workspace context => no rows
        assert db.execute("SELECT count(*) FROM memory_fact").fetchone()[0] == 0
