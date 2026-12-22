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
    assert connectors.transcript(receipt)=="Ana: Ship Monday"
    url="https://unrelated.example/transcript"
    with pytest.raises(ValueError):
        connectors.transcript(receipt)
