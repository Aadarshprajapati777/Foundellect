import os
import time
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace
from uuid import uuid4

import httpx
import jwt
import psycopg
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.auth import forge
from app.main import app

route = "/api/v1/approvals"
client = TestClient(app)
proposal = {"issue": "WEB-1", "issue_id": "101", "updated": "2026-12-15T12:00:00Z",
            "comment": "Can we confirm the launch date?"}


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


def test_fail_closed(signed):
    for headers in ({}, signed(exp=1), signed(aud="other"), signed(actor=""),
                    signed(context={"cloudId": str(uuid4())}), signed(iss="other")):
        assert client.post(route, headers=headers, json=proposal).status_code == 401


def test_unconfigured_installation_fails_closed(signed, monkeypatch):
    monkeypatch.setenv("FORGE_ENVIRONMENT_ID", "")
    assert client.post(route, headers=signed(), json=proposal).status_code == 503


def test_unavailable_storage_cannot_issue_a_receipt(signed, monkeypatch):
    # A real refused loopback connection; do not stop the running development API.
    monkeypatch.setenv("DATABASE_URL", "postgresql://127.0.0.1:1/foundellect_test")
    response = client.post(route, headers=signed(), json=proposal)
    assert response.status_code == 503
    assert response.json() == {"detail": "Workspace storage unavailable"}
    assert response.headers["x-request-id"]


@pytest.fixture
def database(monkeypatch):
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("requires migrated TEST_DATABASE_URL")
    assert url.endswith("/foundellect_test")
    monkeypatch.setenv("DATABASE_URL", url)
    return url


def test_cerebras_draft_requires_consent_and_matching_issue(signed, database, monkeypatch):
    fact = dict(subject="WEB-1", predicate="commitment", value="Test payments",
                fact_kind="commitment", entity_type="jira_issue", entity_key="WEB-1",
                source_type="meeting", source_id="weekly", source_ref={"issueId":"101"}, confidence=1)
    saved = client.post("/api/v1/memory/facts", headers=signed(), json={"facts":[fact]})
    body = dict(issue="WEB-1", issue_id="101", fact_id=saved.json()["items"][0]["id"])
    path = "/api/v1/memory/task-draft"
    calls = []

    def post(url, **kwargs):
        calls.append((url, kwargs["json"]["messages"][-1]["content"]))
        return httpx.Response(200, request=httpx.Request("POST", url), json={
            "choices":[{"message":{"content":'{"summary":"Test payments","criteria":"Payment succeeds"}'}}]})

    monkeypatch.setenv("CEREBRAS_API_KEY", "test")
    monkeypatch.setattr(httpx, "post", post)
    assert client.post(path, headers=signed(), json=body).status_code == 422
    body["consent"] = True
    assert client.post(path, headers=signed(), json={**body,"issue_id":"102"}).status_code == 409
    assert client.post(path, headers=signed(cloud=str(uuid4())), json=body).status_code == 409
    assert not calls
    assert client.post(path, headers=signed(), json=body).json()["criteria"] == "Payment succeeds"
    assert calls == [("https://api.cerebras.ai/v1/chat/completions", "Test payments")]


def test_task_claim_is_bound_to_active_fact_and_one_child(signed, database):
    fact = dict(subject="WEB-1", predicate="commitment", value="Test payments",
                fact_kind="commitment", entity_type="jira_issue", entity_key="WEB-1",
                source_type="meeting", source_id="weekly", source_ref={"issueId": "101"}, confidence=1)
    saved = client.post("/api/v1/memory/facts", headers=signed(), json={"facts": [fact]})
    task = dict(issue="WEB-1", issue_id="101", updated=proposal["updated"], type_id="12",
                content_digest="a"*64, fact_id=saved.json()["items"][0]["id"])
    assert client.post(route, headers=signed(), json={**task, "issue_id":"102"}).status_code == 409
    assert client.post(route, headers=signed(cloud=str(uuid4())), json=task).status_code == 409
    paths = [route+"/"+client.post(route, headers=signed(actor), json=task).json()["id"]
             for actor in ("user","user","other")]
    decision = dict(action="approve", proposal=task)
    changed = {**task, "content_digest":"b"*64}
    assert client.post(paths[0], headers=signed(), json=dict(action="approve",proposal=changed)).json()["status"] == "expired"
    assert client.post(paths[1], headers=signed(), json=decision).json()["status"] == "executing"
    assert client.post(paths[2], headers=signed("other"), json=decision).status_code == 409
    decision["action"] = "succeeded"
    for invalid in ({}, {"created_issue":"ABC-2"}, {"comment_id":"123"}):
        assert client.post(paths[1], headers=signed(), json={**decision, **invalid}).status_code == 422
    decision["created_issue"] = "WEB-2"
    assert client.post(paths[1], headers=signed(), json=decision).json()["created_issue"] == "WEB-2"
    assert client.post(route, headers=signed(), json=task).status_code == 409
    events = client.get(route+"/history?issue_id=101", headers=signed()).json()
    assert events[0]["created_issue"] == "WEB-2" and events[0]["fact_id"] == task["fact_id"]


def test_approval_is_single_use_and_isolated(signed, database):
    headers = signed()
    created = client.post(route, headers=headers, json=proposal)
    assert created.status_code == 200, created.text
    path = route + "/" + created.json()["id"]
    assert client.post(route, headers=headers, json=proposal).json() == created.json()
    assert client.post(route, headers=headers, json={**proposal, "comment": "changed"}).status_code == 409
    decision = {"action": "approve", "proposal": proposal}
    for other in (signed("other"), signed(cloud=str(uuid4()))):
        assert client.post(path, headers=other, json=decision).status_code == 404
    assert client.post(path, headers=headers, json=decision).json()["status"] == "executing"
    assert client.post(path, headers=headers, json=decision).status_code == 409
    decision["action"] = "succeeded"
    assert client.post(path, headers=headers, json=decision).status_code == 422
    decision["comment_id"] = "10123"
    result = client.post(path, headers=headers, json=decision).json()
    assert result["status"] == "succeeded" and result["comment_id"] == "10123"
    history = route + "/history?issue_id=101"
    events = client.get(history, headers=headers).json()
    assert events[0]["comment_id"] == "10123"
    assert {event["approval_id"] for event in events} == {created.json()["id"]}
    assert client.get(history, headers=signed("other")).json() == []
    assert client.get(history+"0", headers=headers).json() == []
    assert client.post(path, headers=headers, json=decision).status_code == 409
    with psycopg.connect(database) as db:
        assert db.execute("SELECT count(*) FROM approval").fetchone()[0] == 0
        db.execute("SELECT set_config('app.workspace_id',%s,true)", (str(uuid4()),))
        assert db.execute("SELECT count(*) FROM audit_event").fetchone()[0] == 0


def test_concurrent_claims_have_only_one_winner(signed, database):
    headers = signed()
    approval_id = client.post(route, headers=headers, json=proposal).json()["id"]
    path = f"{route}/{approval_id}"
    ready = Barrier(2, timeout=10)

    def claim():
        ready.wait()
        return client.post(path, headers=headers, json={"action": "approve", "proposal": proposal})

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [task.result() for task in [pool.submit(claim), pool.submit(claim)]]
    assert sorted(r.status_code for r in results) == [200, 409]
    assert [r.json()["status"] for r in results if r.status_code == 200] == ["executing"]
    # A lost write response is not permission to try again.
    uncertain = client.post(path, headers=headers, json={"action": "uncertain", "proposal": proposal})
    assert uncertain.json()["status"] == "uncertain"
    assert client.post(path, headers=headers, json={"action": "approve", "proposal": proposal}).status_code == 409


def test_rejected_preview_cannot_be_approved_or_marked_posted(signed, database):
    headers = signed()
    approval_id = client.post(route, headers=headers, json=proposal).json()["id"]
    path = f"{route}/{approval_id}"
    rejected = client.post(path, headers=headers, json={"action": "reject", "proposal": proposal})
    assert rejected.json()["status"] == "rejected"
    assert client.post(path, headers=headers, json={"action": "approve", "proposal": proposal}).status_code == 409
    receipt = {"action": "succeeded", "proposal": proposal, "comment_id": "120"}
    assert client.post(path, headers=headers, json=receipt).status_code == 409


@pytest.mark.parametrize("change", [{"updated": "later"}, {"comment": "different"}, {"issue": "WEB-2"}])
def test_payload_changes_expire_approval(signed, database, change):
    headers = signed()
    path = route + "/" + client.post(route, headers=headers, json=proposal).json()["id"]
    response = client.post(path, headers=headers, json={"action": "approve", "proposal": {**proposal, **change}})
    assert response.json()["status"] == "expired"


def test_time_expiry_and_audit(signed, database):
    site = str(uuid4())
    headers = signed(cloud=site)
    approval_id = client.post(route, headers=headers, json=proposal).json()["id"]
    with psycopg.connect(database) as db:
        workspace = db.execute("SELECT id FROM workspace WHERE site=%s", (site,)).fetchone()[0]
        db.execute("SELECT set_config('app.workspace_id',%s,true)", (str(workspace),))
        db.execute("UPDATE approval SET expires_at=now() WHERE id=%s", (approval_id,))
    response = client.post(route + "/" + approval_id, headers=headers,
                           json={"action": "approve", "proposal": proposal})
    assert response.json()["status"] == "expired"
    with psycopg.connect(database) as db:
        db.execute("SELECT set_config('app.workspace_id',%s,true)", (str(workspace),))
        events = db.execute("SELECT action FROM audit_event WHERE approval_id=%s ORDER BY occurred_at",
                            (approval_id,)).fetchall()
        assert events == [("pending",), ("expired",)]


def test_decision_versions_are_private_and_immutable(signed, database):
    path = "/api/v1/memory/decisions"
    request = signed()
    body = {"issue_id": "102", "issue_key": "WEB-2", "source_updated": "2026-12-10T10:00:00.000+0000",
            "statement": "Keep the scope", "rationale": "No release date agreed", "supersedes": None}
    created = client.post(path, headers=request, json=body)
    assert created.status_code == 200, created.text
    first = created.json()
    assert client.post(path, headers=request, json=body).json() == first
    assert "workspace_id" not in first and "actor" not in first
    assert client.post(path, headers=signed(), json=body).status_code == 409
    revision = {**body, "statement": "Reduce scope", "rationale": "Date confirmed", "supersedes": first["id"]}
    for other in (signed("other"), signed(cloud=str(uuid4()))):
        assert client.get(path, headers=other, params={"issue_id": "102"}).json() == []
        assert client.post(path, headers=other, json=revision).status_code == 409
    second = client.post(path, headers=signed(), json=revision)
    assert second.status_code == 200
    assert client.post(path, headers=signed(), json=revision).status_code == 409
    assert client.get(path, headers=signed(), params={"issue_id": "102"}).json() == [second.json(), first]
    assert client.get(path, headers=signed(), params={"issue_id": "103"}).json() == []
    assert client.post(path, headers=signed(), json={**body, "actor": "other"}).status_code == 422
    assert client.post(path, headers=signed(), json={**body, "statement": "  "}).status_code == 422


def test_forge_environment_aliases():
    key, env = str(uuid4()), str(uuid4())
    app_id = "ari:cloud:ecosystem::app/"+key
    prefix = "ari:cloud:ecosystem::environment/"
    short, full = prefix+env, prefix+key+"/"+env
    assert forge.environment_matches(app_id, short, full)
    assert forge.environment_matches(app_id, full, short)
    assert not forge.environment_matches(app_id, short, prefix+str(uuid4())+"/"+env)
    assert not forge.environment_matches(app_id, full, prefix+str(uuid4()))


def test_signed_environment_variants_share_one_history(signed, database, monkeypatch):
    key, env, cloud = str(uuid4()), str(uuid4()), str(uuid4())
    app_id = "ari:cloud:ecosystem::app/"+key
    prefix = "ari:cloud:ecosystem::environment/"
    monkeypatch.setenv("FORGE_APP_ID", app_id)
    monkeypatch.setenv("FORGE_ENVIRONMENT_ID", prefix+env)

    def identity(environment, installation="install"):
        return signed(cloud=cloud, aud=app_id, app={
            "id": app_id, "environment": {"id": environment}, "installationId": installation,
            "installation": {"id": "install", "contexts": [{"name": "jira", "cloudId": cloud}]}})

    created = client.post(route, headers=identity(prefix+env), json=proposal).json()
    path = route + "/history?issue_id=101"
    full = prefix+key+"/"+env
    assert client.get(path, headers=identity(full)).json()[0]["approval_id"] == created["id"]
    assert client.get(path, headers=identity(full, "another")).status_code == 401
    assert client.get(path, headers=identity(prefix+str(uuid4())+"/"+env)).status_code == 401
