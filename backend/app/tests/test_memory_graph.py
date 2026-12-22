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


def test_workspace_onboarding(signed, database, monkeypatch):
    path = "/api/v1/workspace"
    owner = signed()
    cloud = jwt.decode(owner["Authorization"].split()[1], options={"verify_signature": False})["context"]["cloudId"]
    monkeypatch.setenv("WORKSPACE_OWNERS", f"{uuid4()}=guest, {cloud}=user")
    member = signed("member")
    admin = signed("admin")
    guest = signed("guest")
    other = signed(cloud=str(uuid4()))
    profile = dict(company="Foundellect", timezone="Asia/Kolkata", project=None)

    def change(headers, version, action, **fields):
        return client.post(path, headers=headers, json=dict(version=version, action=action, **fields))

    assert client.get(path).status_code == 401
    assert change(other, 0, "save", **profile).status_code == 403
    assert change(guest, 0, "save", **profile).status_code == 403
    assert change(owner, 0, "save", **{**profile, "timezone": "Bad/Zone"}).status_code == 422
    assert change(owner, 0, "save", **profile).json()["version"] == 1
    profile["project"] = "APP"
    assert change(owner, 0, "save", **profile).status_code == 409
    assert change(owner, 1, "save", **profile).json()["project"] == "APP"
    assert change(owner, 2, "invite", account="admin", role="admin").status_code == 200
    assert change(guest, 3, "accept").status_code == 403
    assert change(admin, 3, "accept").json()["role"] == "admin"
    assert change(admin, 4, "invite", account="member", role="admin").status_code == 403
    assert change(admin, 4, "invite", account="member", role="member").status_code == 200
    assert client.get(path, headers=member).json()["invitation"]["role"] == "member"
    assert client.get(path, headers=guest).json()["company"] is None
    facts = "/api/v1/memory/facts"
    assert client.get(facts, headers=member).status_code == 403
    assert change(member, 5, "accept").json()["team"] == []
    assert change(member, 6, "save", **profile).status_code == 403
    assert client.get(facts, headers=member).status_code == 200
    assert change(admin, 6, "revoke", account="member").status_code == 200
    assert client.get(facts, headers=member).status_code == 403
    assert client.get("/api/v1/brief", headers=member).status_code == 200
    assert change(owner, 7, "invite", account="member", role="member").status_code == 200
    assert change(member, 8, "decline").json()["invitation"] is None
    assert change(member, 9, "accept").status_code == 403
    assert change(owner, 9, "invite", account="member", role="member").status_code == 200
    with psycopg.connect(database) as db:
        workspace = db.execute("SELECT id FROM workspace WHERE site=%s", (cloud,)).fetchone()[0]
        db.execute("SELECT set_config('app.workspace_id',%s,true)", (str(workspace),))
        db.execute("UPDATE workspace_seat SET expires_at=now()-interval '1 minute' WHERE account='member'")
    assert client.get(path, headers=member).json()["invitation"] is None
    assert change(member, 10, "accept").status_code == 403
    assert change(owner, 10, "invite", account="member", role="member").status_code == 200
    assert change(member, 11, "accept").json()["project"] == "APP"
    assert client.get(path, headers=other).json()["team"] == []
    with psycopg.connect(database) as db:
        assert db.execute("SELECT count(*) FROM workspace_seat").fetchone()[0] == 0


def test_founder_chat(signed, database, monkeypatch):
    monkeypatch.delenv("FOUNDER_AI_KEY", raising=False)
    path = "/api/v1/brief/chat"
    headers = signed()
    state = {"version": 0, "seed": 0}

    def send(**kwargs):
        return client.post(path, headers=headers, json={**state, **kwargs})

    assert client.get(path).status_code == 401
    assert send(message="  ").status_code == 422
    client.post("/api/v1/brief", headers=headers, json={"version": 0, "answers": ["Menu"]}).raise_for_status()
    assert send(message="Old").status_code == 409
    state["seed"] = 1
    first = send(message="We serve cafes. We launch Friday.").json()
    assert first["answers"] == {"product": "Menu", "users": "We serve cafes.", "milestone": "We launch Friday."}
    assert "complete" in first["turns"][0]["reply"]
    assert send(message="Replay").status_code == 409
    state.update(version=1, seed=0)
    second = send(message="Five  cafes", target="success").json()
    state.update(version=2)
    last = send(message="Launch Monday", target="milestone").json()
    assert last["answers"]["milestone"] == "Launch Monday"
    assert client.get(path, headers=headers).json() == last
    for other in [signed("other"), signed(cloud=str(uuid4()))]:
        assert client.get(path, headers=other).json()["turns"] == []
    facts = "/api/v1/memory/facts?entity_type=product_brief"
    assert client.get(facts, headers=headers).json() == []

    def share(answers, confirmed=True):
        return client.post(path + "/publish", headers=headers,
                           json={**state, "answers": answers, "confirmed": confirmed})

    assert share(second["answers"]).status_code == 409
    state.update(version=3)
    assert share(second["answers"]).status_code == 409
    assert share(last["answers"], False).status_code == 422
    for _ in range(2):
        assert share(last["answers"]).json() == {"published": 3}
    shared = client.get(facts, headers=signed("other")).json()
    assert len(shared) == 4
    assert {f["predicate"]: f["value"] for f in shared} == last["answers"]
    assert client.get(facts, headers=signed(cloud=str(uuid4()))).json() == []
    changed = send(message="Ten cafes", target="success").json()
    state.update(version=4)
    assert share(changed["answers"]).json() == {"published": 4}
    refreshed = client.get(facts, headers=headers).json()
    assert len(refreshed) == 4
    assert {f["predicate"]: f["value"] for f in refreshed} == changed["answers"]


def test_private_brief_resume_edit_and_replay(signed, database):
    path = "/api/v1/brief"
    headers = signed()
    def save(version, answers):
        return client.post(path, headers=headers, json={"version": version, "answers": answers})

    assert client.get(path).status_code == 401
    assert save(0, ["   "]).status_code == 422
    assert save(0, ["a", "b"]).status_code == 422
    answers = []
    for version, answer in enumerate(["Menu", "Cafes", "Pilot", "Five sites"]):
        answers.append(answer)
        expected = {"version": version + 1, "answers": answers}
        assert save(version, answers).json() == expected
        assert save(version, answers).json() == expected
        assert client.get(path, headers=headers).json() == expected
    assert save(3, ["stale"]).status_code == 409
    assert save(4, answers[:-1]).status_code == 422
    answers[0] = "Digital menu"
    assert save(4, answers).json()["version"] == 5
    for other in [signed("other"), signed(cloud=str(uuid4()))]:
        assert client.get(path, headers=other).json() == {"version": 0, "answers": []}
    with psycopg.connect(database) as db:
        assert db.execute("SELECT count(*) FROM founder_brief").fetchone()[0] == 0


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

def test_independent_claims_and_revision_history(signed, database):
    path = "/api/v1/memory/facts"
    headers = signed()
    def fact(value, source="meeting1", **more):
        return dict(subject="APP-7", entity_type="jira_issue", entity_key="APP-7", predicate="decision",
                    fact_kind="decision", value=value, source_type="meeting", source_id=source, **more)

    def put(records, auth=None):
        return client.post(path, headers=auth or signed(), json={"facts": records})

    original = [fact("Ship Friday", claim_key="release"), fact("Adopt PostgreSQL"), fact("Enable login")]
    first = put(original, headers).json()
    assert first["inserted"] == 3 and first["superseded"] == 0
    assert put(original[:1], headers).status_code == 409
    old = first["items"][0]
    update = fact("Launch Monday", "meeting2", claim_key="release")
    newer = put([update]).json()["items"][0]
    assert newer["supersedes"] == old["id"]
    assert put(original).json()["deduped"] == 3
    assert put([fact("Stale", "m3", claim_key="release", supersedes=old["id"])]).status_code == 409
    assert put([fact("Stale", "m4", claim_key="release", observed_at="2020-01-01T00:00:00Z")]).status_code == 409
    for auth in [signed("other"), signed(cloud=str(uuid4()))]:
        assert put([fact("No", supersedes=first["items"][1]["id"])], auth).status_code == 409
    assert put([fact("No", supersedes=newer["id"])]).status_code == 409
    assert len(client.get(path, headers=headers).json()) == 3
    assert len(client.get(path+"?status=all", headers=headers).json()) == 4
    # Labeled retrieval examples include synonyms, an obsolete deadline and unrelated questions.
    for q, expected in [("release","Launch Monday"), ("authentication","Enable login"),
                        ("PostgreSQL","Adopt PostgreSQL"), ("Friday",None), ("%_",None), ("ocean",None)]:
        hits = client.get("/api/v1/memory/search", params={"q":q}, headers=headers).json()
        assert (hits[0]["value"] if hits else None) == expected


def test_review_selection_is_private_and_grounded(signed, database, monkeypatch):
    base = "/api/v1/memory"
    headers = signed()
    text = "We decided to use PostgreSQL. We chose Redis. Hasan will ship by 2027-01-03. Ali will test."
    body = dict(source_type="meeting", source_id="call-1", subject="APP-8", text=text,
                entity_key="APP-8", entity_type="jira_issue")
    preview = client.post(base+"/extract", headers=headers, json=body).json()
    assert client.post(base+"/extract", headers=headers, json=body).json() == preview
    assert client.get(base+"/facts", headers=headers).json() == []
    assert len(preview["candidates"]) == 4
    for candidate in preview["candidates"]:
        fact = candidate["fact"]
        ref = fact["source_ref"]
        assert text[ref["start"]:ref["end"]] == fact["value"]
    assert preview["candidates"][2]["fact"]["owner"] == "Hasan"
    assert preview["candidates"][2]["fact"]["source_ref"]["due"] == "2027-01-03"
    url = base+"/reviews/"+preview["id"]
    pick = dict(issue="APP-8", confirmed=True, selected=[0,1,2,3])
    assert client.get(base+"/reviews?issue=APP-8", headers=signed("other")).json() == []
    assert client.post(url, headers=signed("other"), json=pick).status_code == 409
    assert client.post(url, headers=headers, json={**pick, "selected":[-1]}).status_code == 422
    assert client.post(url, headers=headers, json=pick).json()["state"] == "published"
    assert client.post(url, headers=headers, json=pick).status_code == 409
    assert len(client.get(base+"/facts", headers=headers).json()) == 4
    related = client.post(base+"/extract", headers=signed(), json=body).json()
    assert all(item["similar"] for item in related["candidates"])
    assert client.post(base+"/reviews/"+related["id"], headers=headers,
                       json={**pick, "selected":[]}).json()["state"] == "discarded"
    monkeypatch.setenv("MEMORY_EMBED_MODEL", "mock-v2")
    from app.memory import graph
    monkeypatch.setattr(graph, "embed", lambda texts: [[0.6,0.8] for _ in texts])
    assert client.post(base+"/backfill", headers=headers).json()["indexed"] == 4
    assert client.post(base+"/backfill", headers=headers).json()["indexed"] == 0


def test_review_model_never_invents_quotes(monkeypatch):
    from app.memory import review
    import httpx
    monkeypatch.setenv("FOUNDER_AI_KEY", "test")
    monkeypatch.setenv("FOUNDER_AI_MODEL", "test")
    raw = {"quote":"Made up", "kind":"decision", "confidence":.7}
    def post(url, **kwargs):
        import json
        return httpx.Response(200, request=httpx.Request("POST",url),
            json={"choices":[{"message":{"content":json.dumps({"items":[raw]})}}]})
    monkeypatch.setattr(httpx,"post",post)
    data = review.Draft(source_type="slack",source_id="1",text="We chose Redis.",use_ai=True)
    mode, facts = review.proposals(data)
    assert mode == "fallback" and facts[0].value == data.text
    raw["quote"] = data.text
    assert review.proposals(data)[0] == "groq"

def test_author_export_removal_and_expiry(signed, database):
    base = "/api/v1/memory"
    h = signed()
    payload = dict(subject="X-1", text="Hasan will test.", source_type="meeting", source_id="sync",
                   entity_type="jira_issue", entity_key="X-1")
    draft = client.post(base+"/extract", headers=h, json=payload).json()
    url = base+"/reviews/"+draft["id"]
    assert client.post(url, headers=h, json=dict(issue="X-1", selected=[0], confirmed=True)).status_code == 200
    export = base+"/export?issue=X-1"
    assert client.get(export, headers=signed("other")).json() == []
    fact = client.get(export, headers=h).json()[0]
    remove = base+"/facts/"+fact["id"]+"/remove"
    args = dict(issue="X-1", confirmed=True)
    assert client.post(remove, headers=signed("other"), json=args).status_code == 404
    assert client.post(remove, headers=h, json=dict(issue="X-1",confirmed=False)).status_code == 422
    assert client.post(remove, headers=h, json=args).status_code == 200
    assert client.get(export, headers=h).json() == []
    assert client.get(base+"/search?q=Hasan&status=all", headers=h).json() == []
    new = client.post(base+"/extract", headers=signed(), json=payload).json()
    with psycopg.connect(database) as db:
        site = jwt.decode(h["Authorization"].split()[1], options={"verify_signature":False})["context"]["cloudId"]
        workspace = db.execute("SELECT id FROM workspace WHERE site=%s",(site,)).fetchone()[0]
        db.execute("SELECT set_config('app.workspace_id',%s,true),set_config('app.actor','user',true)",(str(workspace),))
        assert db.execute("SELECT count(*) FROM memory_edge").fetchone()[0] == 0
        db.execute("UPDATE memory_review SET expires_at=now()-interval '1 day' WHERE id=%s",(new["id"],))
    assert client.get(base+"/reviews?issue=X-1", headers=h).json() == []

def test_review_replaces_only_selected_launch_claim(signed, database):
    base = "/api/v1/memory"
    h = signed()
    def preview(text, ref):
        response = client.post(base+"/extract", headers=signed(), json={
            "text":text, "source_type":"meeting", "source_id":ref, "subject":"P-1",
            "entity_type":"jira_issue", "entity_key":"P-1", "source_ref":{"issueId":"42"}})
        return base+"/reviews/"+response.json()["id"]

    first = preview("We decided to launch Friday. We chose Stripe. Hasan will test.", "meeting-1")
    counts = base+"/review-counts"
    assert client.get(counts, headers=h).json() == [{"issue":"P-1","issue_id":"42","pending":1}]
    assert client.get(counts, headers=signed("other")).json() == []
    assert client.get(counts, headers=signed(cloud=str(uuid4()))).json() == []
    approve = dict(issue="P-1", confirmed=True, selected=[0,1,2])
    assert client.post(first, headers=h, json=approve).status_code == 409
    approve["issue_id"] = "42"
    assert client.post(first, headers=h, json=approve).status_code == 200
    assert client.get(counts, headers=h).json() == []
    listing = base+"/facts?entity_key=P-1&issue_id=42"
    old = next(f for f in client.get(listing, headers=h).json() if "Friday" in f["value"])
    second = preview("We decided to launch Monday.", "meeting-2")
    assert client.post(second, headers=h, json={**approve,"selected":[0],"replacements":{"0":old["id"]}}).status_code == 200
    values = client.get(listing, headers=h).json()
    assert len(values) == 3 and values[0]["supersedes"] == old["id"]
    assert client.get(base+"/search?q=launch&issue_id=43", headers=h).json() == []
    assert client.get(base+"/search?q=launch&issue_id=42", headers=h).json()[0]["value"].endswith("Monday.")
    assert client.get(base+"/search?q=Friday&issue_id=42&status=all", headers=h).json()[0]["status"] == "superseded"


def test_form_publish_without_message(signed, database):
    h = signed()
    path = "/api/v1/brief"
    answers = ["Menu", "Cafes", "Pilot", "Five sites"]
    for index in range(4):
        assert client.post(path, headers=h, json=dict(version=index, answers=answers[:index+1])).is_success
    state = client.get(path+"/chat", headers=h).json()
    assert state["seed"] == 4 and not state["published"]
    body = dict(version=0, seed=4, confirmed=True, answers=state["answers"])
    assert client.post(path+"/chat/publish", headers=h, json=body).is_success
    assert client.get(path+"/chat", headers=h).json()["published"]


def test_issue_review_queue_and_provider_outage(signed, database, monkeypatch):
    monkeypatch.delenv("FOUNDER_AI_KEY", raising=False)
    monkeypatch.setenv("MEMORY_EMBED_MODEL", "offline")
    monkeypatch.delenv("MEMORY_EMBED_URL", raising=False)
    base = "/api/v1/memory"
    h = signed()
    quote = "Alex Green will test Redis by Friday."
    payload = dict(subject="X-1", text=quote+" "+quote, source_type="meeting", source_id="sync",
                   entity_type="jira_issue", entity_key="X-1", source_ref={"issueId":"57"}, use_ai=True)
    for _ in range(6):
        draft = client.post(base+"/extract", headers=signed(), json=payload).json()
    query = base+"/reviews?issue=X-1&preferred="+draft["id"]+"&issue_id="
    assert client.get(query+"58", headers=h).json() == []
    assert client.get(query+"57", headers=h).json()[0] == draft
    assert draft["mode"] == "fallback"
    second = draft["candidates"][1]["fact"]
    assert second["source_ref"]["start"] == len(quote)+1
    assert second["owner"] == "Alex Green" and second["topics"] == ["Redis"]
    assert second["source_ref"]["due"] == "Friday" and second["due_at"] is None
    url = base+"/reviews/"+draft["id"]
    body = dict(issue="X-1", issue_id="57", confirmed=True, selected=[0])
    assert client.post(url, headers=h, json=dict(body, issue_id="58")).status_code == 409
    assert client.post(url, headers=h, json=body).is_success
    export = base+"/export?issue=X-1&issue_id="
    assert client.get(export+"58", headers=h).json() == []
    fact = client.get(export+"57", headers=h).json()[0]
    assert client.get(base+"/search?q=Redis&issue_id=57", headers=h).json()[0]["id"] == fact["id"]
    remove = base+"/facts/"+fact["id"]+"/remove"
    del body["selected"]
    assert client.post(remove, headers=h, json=dict(body, issue_id="58")).status_code == 404
    assert client.post(remove, headers=h, json=body).is_success
