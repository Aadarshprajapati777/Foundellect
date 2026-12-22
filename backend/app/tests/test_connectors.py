from uuid import uuid4

import httpx
import jwt
import psycopg
import pytest

from app import connectors
from app.tests.test_approval import client, database, signed

base = "/api/v1/connectors/"
context = dict(issue="APP-1", issue_id="42", updated="now", owner="assignee")


@pytest.fixture
def owner(signed, database, monkeypatch):
    headers = signed()
    site = jwt.decode(headers["Authorization"].split()[1], options={"verify_signature":False})["context"]["cloudId"]
    monkeypatch.setenv("WORKSPACE_OWNERS", site+"=user")
    monkeypatch.setenv("CONNECTOR_SITE_ID", site)
    monkeypatch.setenv("SLACK_TEAM_ID", "T12345678")
    monkeypatch.setenv("SLACK_BOT_TOKEN", "test")
    monkeypatch.setenv("SLACK_ASSIGNEES", '{"assignee":"U12345678"}')
    monkeypatch.setenv("RECALL_REGION", "us-east-1")
    monkeypatch.setenv("RECALL_API_KEY", "test")
    response = client.post("/api/v1/workspace", headers=headers, json={
        "action":"save","version":0,"company":"Test","timezone":"UTC","project":"APP"})
    assert response.status_code == 200
    return headers


def test_connector_approval_bound_to_owner_site_project_and_version(owner, signed, monkeypatch):
    calls = []

    def api(method, **kwargs):
        if method=="auth.test":
            return {"ok":True,"team_id":"T12345678"}
        if method=="conversations.replies":
            return {"ok":True,"messages":[
                {"user":"other","thread_ts":"1","ts":"2","text":"unrelated"},
                {"user":"U12345678","thread_ts":"1","ts":"3","text":"Ready to test"}]}
        calls.append(kwargs)
        return {"ok":True,"channel":"D12345678","ts":"1"}

    monkeypatch.setattr(connectors,"slack",api)
    body = dict(context, kind="slack", consent=True)
    assert client.post(base+"preview",json=body).status_code == 401
    for other in (signed("other"),signed(cloud=str(uuid4()))):
        assert client.post(base+"preview",json=body,headers=other).status_code == 403
    assert client.post(base+"preview",json=dict(body,issue="WRONG-1"),headers=owner).status_code == 403
    assert client.post(base+"preview",json=dict(body,consent=False),headers=owner).status_code == 422
    assert client.post(base+"preview",json=dict(body,owner="unmapped"),headers=owner).status_code == 409
    plan = client.post(base+"preview",json=body,headers=owner).json()
    path = base+"approve/"+plan["id"]
    assert client.post(path,json=dict(body,updated="changed"),headers=owner).status_code == 409
    assert not calls
    assert client.post(path,json=body,headers=owner).json()["state"]=="accepted"
    assert client.post(path,json=body,headers=owner).status_code == 409
    duplicate = client.post(base+"preview",json=body,headers=owner).json()
    assert client.post(base+"approve/"+duplicate["id"],json=body,headers=owner).status_code == 409
    assert len(calls)==1 and calls[0]["channel"]==plan["target"] and calls[0]["text"]==plan["message"]
    read=base+"read/"+plan["id"]
    assert client.post(read,json=dict(context,issue_id="43"),headers=owner).status_code==404
    assert client.post(read,json=context,headers=owner).json()["text"]=="Ready to test"


def test_expired_and_uncertain_recordings_cannot_run_again(owner,database,monkeypatch):
    def offline(*args,**kwargs):
        raise httpx.ReadTimeout("unknown")

    monkeypatch.setattr(connectors,"recall",offline)
    monkeypatch.setattr(connectors,"verify_recall",lambda *_: None)
    body=dict(context,kind="meeting",consent=True,meeting_url="https://meet.google.com/abc-defg-hij")
    assert client.post(base+"preview",json=dict(body,meeting_url="https://example.org"),headers=owner).status_code==422
    first=client.post(base+"preview",json=body,headers=owner).json()["id"]
    with psycopg.connect(database) as db:
        site=jwt.decode(owner["Authorization"].split()[1],options={"verify_signature":False})["context"]["cloudId"]
        workspace=db.execute("SELECT id FROM workspace WHERE site=%s",(site,)).fetchone()[0]
        db.execute("SELECT set_config('app.workspace_id',%s,true), set_config('app.actor','user',true)",(str(workspace),))
        db.execute("UPDATE connector_action SET created_at=now()-interval '11 minutes' WHERE id=%s",(first,))
    assert client.post(base+"approve/"+first,json=body,headers=owner).status_code==409
    second=client.post(base+"preview",json=body,headers=owner).json()["id"]
    assert client.post(base+"approve/"+second,json=body,headers=owner).json()["state"]=="uncertain"
    assert client.post(base+"approve/"+second,json=body,headers=owner).status_code==409
    assert client.post(base+"status",json=context,headers=owner).json()["history"][0]["state"]=="uncertain"


def test_transcript_reads_only_provider_artifact_without_forwarding_key(monkeypatch):
    url="https://recallai-production-bot-data.s3.amazonaws.com/transcript"
    def bot(*args,**kwargs):
        return {"recordings":[{"media_shortcuts":{"transcript":{"data":{"download_url":url}}}}]}
    def stream(method,target,**kwargs):
        assert method=="GET" and target==url and "headers" not in kwargs and not kwargs["follow_redirects"]
        return httpx.Client(transport=httpx.MockTransport(lambda req:httpx.Response(200,json=[
            {"participant":{"name":"Ana"},"words":[{"text":"Ship"},{"text":"Monday"}]}]))).stream(method,target)
    monkeypatch.setattr(connectors,"recall",bot)
    monkeypatch.setattr(httpx,"stream",stream)
    receipt={"region":"us-east-1","bot":str(uuid4())}
    assert connectors.transcript(receipt, "dummy")=="Ana: Ship Monday"
    url="https://eu-central-1-recallai-production-bot-data.s3.amazonaws.com/transcript?signature=test"
    with pytest.raises(ValueError):
        connectors.transcript(receipt, "dummy")
    receipt["region"]="eu-central-1"
    assert connectors.transcript(receipt, "dummy")=="Ana: Ship Monday"
    url="https://recallai-untrusted.s3.amazonaws.com/transcript"
    with pytest.raises(ValueError):
        connectors.transcript(receipt, "dummy")
    url="https://unrelated.example/transcript"
    with pytest.raises(ValueError):
        connectors.transcript(receipt, "dummy")

@pytest.mark.parametrize("code, expected, hint", [
    (201, "accepted", None), (401, "declined", "API key"),
    (403, "declined", "region"), (402, "declined", "credits"),
    (422, "declined", "meeting link"), (429, "declined", "rate limit"),
    (500, "uncertain", None), ("timeout", "uncertain", None),
    ("offline", "declined", "network"),
])
def test_recall_approval_results(monkeypatch, code, expected, hint):
    from unittest.mock import MagicMock

    db = MagicMock()
    bot = str(uuid4())
    monkeypatch.setenv("RECALL_API_KEY", "dummy")
    monkeypatch.setattr(connectors, "settings", lambda *_: {"meeting": "eu-central-1", "recall_key": "dummy"})
    body = connectors.Proposal(**context, kind="meeting", consent=True,
                               meeting_url="https://meet.google.com/abc-defg-hij")

    def create(url, headers, json, timeout):
        db.commit.assert_called_once()
        assert url == "https://eu-central-1.recall.ai/api/v1/bot/"
        assert headers == {"Authorization": "dummy"}
        assert json["meeting_url"] == body.meeting_url
        assert "recallai_streaming" in json["recording_config"]["transcript"]["provider"]
        if code == "timeout":
            raise httpx.ReadTimeout("unknown")
        if code == "offline":
            raise httpx.ConnectError("offline")
        return httpx.Response(code, request=httpx.Request("POST", url),
                              json={"id": bot, "detail": "private data"})

    monkeypatch.setattr(httpx, "post", create)
    result = connectors.approve(uuid4(), body, (db, uuid4(), "user", None))
    assert result["state"] == expected
    assert "private data" not in str(result)
    if hint:
        assert hint in result["notice"]
    state, receipt = db.execute.call_args.args[1][:2]
    assert state == expected
    if expected == "declined":
        assert receipt.obj == {"notice": result["notice"]}
    else:
        assert receipt.obj == ({"bot": bot, "region": "eu-central-1"} if code == 201 else None)


@pytest.mark.parametrize("error,hint", [("missing_scope","chat:write"), ("channel_not_found","Messages tab"),
                                        ("messages_tab_disabled","App Home"), ("cannot_dm_bot","member ID")])
def test_slack_declines(monkeypatch, error, hint):
    monkeypatch.setenv("SLACK_TEAM_ID", "T1")
    monkeypatch.setattr(connectors, "slack", lambda method, **kw:
                        {"ok": True, "team_id": "T1"} if method == "auth.test" else
                        {"ok": False, "error": error})
    with pytest.raises(connectors.Declined, match=hint):
        connectors.dispatch(connectors.Proposal(**context, kind="slack", consent=True), "U1", "message", {})


def test_slack_send_and_paged_import(monkeypatch):
    monkeypatch.setenv("SLACK_TEAM_ID", "T1")
    monkeypatch.setenv("SLACK_BOT_TOKEN", "dummy")

    def post(url, headers, json, timeout):
        assert url.endswith("/chat.postMessage") and json["channel"] == "U1"
        assert headers["Authorization"] == "Bearer dummy"
        return httpx.Response(200, request=httpx.Request("POST", url),
                              json={"ok": True, "channel": "D1", "ts": "1"})

    def get(url, headers, params, timeout):
        data = {"ok": True, "team_id": "T1", "user_id": "UBOT"}
        if url.endswith("/conversations.replies"):
            assert params["channel"] == "D1" and params["ts"] == "1"
            page = "second" if params.get("cursor") == "next" else "first"
            data["messages"] = [{"user": "U1", "ts": page, "thread_ts": "1", "text": page},
                                {"user": "U2", "ts": "3", "thread_ts": "1", "text": "other"}]
            if page == "first":
                data["response_metadata"] = {"next_cursor": "next"}
        return httpx.Response(200, request=httpx.Request("GET", url), json=data)

    monkeypatch.setattr(httpx, "post", post)
    monkeypatch.setattr(httpx, "get", get)
    body = connectors.Proposal(**context, kind="slack", consent=True)
    with pytest.raises(connectors.Declined, match="mapping"):
        connectors.dispatch(body, "UBOT", "message", {})
    receipt = connectors.dispatch(body, "U1", "message", {})
    assert connectors.replies(receipt) == "first\nsecond"


def test_slack_reply_scope(monkeypatch):
    monkeypatch.setenv("SLACK_TEAM_ID", "T1")
    monkeypatch.setattr(connectors, "slack", lambda method, **kw:
                        {"ok": True, "team_id": "T1"} if method == "auth.test" else
                        {"ok": False, "error": "missing_scope"})
    with pytest.raises(connectors.Declined, match="im:history"):
        connectors.replies({"recipient":"U1","channel":"D1","ts":"1"})


@pytest.mark.parametrize("status,hint", [("fatal","without a recording"), ("in_waiting_room","admission")])
def test_bot_progress(monkeypatch, status, hint):
    monkeypatch.setattr(connectors, "recall", lambda *a, **kw: {"status_changes":[{"code":status}]})
    with pytest.raises(connectors.Declined, match=hint):
        connectors.transcript({"region":"eu-central-1","bot":str(uuid4())}, "dummy")


def test_local_recall_reload_and_approval_binding(monkeypatch, tmp_path):
    monkeypatch.setenv("FOUNDELLECT_LOCAL_RECALL", "1")
    monkeypatch.setenv("RECALL_REGION", "ap-northeast-1")
    monkeypatch.setenv("RECALL_API_KEY", "stale")
    monkeypatch.setattr(connectors, "__file__", str(tmp_path / "backend/app/connectors.py"))
    env = tmp_path / ".env"
    assert connectors.recall_credentials() == (None, None)
    env.write_text("RECALL_REGION='eu-central-1'\nRECALL_API_KEY=fresh")
    assert connectors.recall_credentials() == ("eu-central-1", "fresh")
    body = connectors.Proposal(**context, kind="meeting", consent=True,
                               meeting_url="https://meet.google.com/abc-defg-hij")
    def signature():
        region, key = connectors.recall_credentials()
        cfg = {"meeting": region, "recall_key": key}
        return connectors.fingerprint(body, *connectors.plan(body, cfg), cfg)
    before = signature()
    env.write_text("RECALL_REGION=eu-central-1\nRECALL_API_KEY=rotated")
    assert signature() != before
    env.write_text("RECALL_REGION=invalid\nRECALL_API_KEY=fresh")
    assert connectors.recall_credentials() == (None, None)


@pytest.mark.parametrize("code,content,error", [
    (200, "application/json", None), (401, "application/json", "recall_auth"),
    (403, "application/json", "recall_auth"), (429, "application/json", "recall_limit"),
    (200, "text/html", "recall_unavailable"), (302, "text/html", "recall_unavailable"),
    (503, "application/json", "recall_unavailable"), (0, "", "recall_unavailable")
])
def test_recall_preview_and_status(monkeypatch, code, content, error):
    from unittest.mock import MagicMock
    db = MagicMock()
    tx = db, uuid4(), "user", None
    cfg = {"meeting": "eu-central-1", "recall_key": "secret-test-value", "slack": None}
    monkeypatch.setattr(connectors, "settings", lambda *_: cfg)
    db.execute.return_value.fetchall.return_value = []
    assert connectors.status(connectors.Context(**context), tx) == {
        "meeting": "eu-central-1", "slack": None, "history": []}
    db.reset_mock()
    db.execute.return_value.fetchone.return_value = {"id": uuid4()}
    body = connectors.Proposal(**context, kind="meeting", consent=True,
                               meeting_url="https://meet.google.com/abc-defg-hij")
    def stream(method, url, **kw):
        assert method == "GET" and url == "https://eu-central-1.recall.ai/api/v1/bot/"
        assert kw["headers"] == {"Authorization": cfg["recall_key"]}
        assert not kw["follow_redirects"]
        if not code:
            raise httpx.ConnectError("connection failed")
        return httpx.Response(code, headers={"Content-Type": content})
    from contextlib import nullcontext
    monkeypatch.setattr(httpx, "stream", lambda *a, **kw: nullcontext(stream(*a, **kw)))
    if error:
        with pytest.raises(connectors.HTTPException) as exc:
            connectors.preview(body, tx)
        assert exc.value.status_code == 424 and exc.value.detail == error
        db.execute.assert_not_called()
    else:
        preview = connectors.preview(body, tx)
        assert "eu-central-1" in preview["message"]
        assert cfg["recall_key"] not in str(preview) + str(db.execute.call_args)
        db.execute.assert_called_once()
