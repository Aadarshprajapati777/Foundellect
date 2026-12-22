from uuid import uuid4

from app.tests.test_approval import client, database, signed
from app.tests.test_connectors import owner

sweep = "/system/sweep"
context = dict(issue="APP-1", issue_id="42", updated="now", owner="assignee")


def issues(*items):
    return {"issues": [dict(context, **item) for item in items]}


def test_sweep_queues_owner_suggestions_for_mapped_work_only(owner, signed, database):
    assert client.post(sweep).status_code in (401, 403)
    system = signed(principal=None)
    body = issues({}, {"issue": "APP-2", "issue_id": "43", "owner": "unmapped"},
                  {"issue": "OTHER-9", "issue_id": "44"},
                  {"issue": "APP-3", "issue_id": "45", "owner": None})
    assert client.post(sweep, headers=system, json=body).json() == {"suggested": 1}
    assert client.post(sweep, headers=system, json=body).json() == {"suggested": 0}
    status = client.post("/api/v1/connectors/status", headers=owner, json=context).json()
    assert len(status["suggested"]) == 1 and status["suggested"][0]["kind"] == "slack"


def test_preview_consumes_the_suggestion(owner, signed, database):
    system = signed(principal=None)
    other_issue = dict(context, issue="APP-9", issue_id="46")
    assert client.post(sweep, headers=system, json=issues(other_issue)).json() == {"suggested": 1}
    body = dict(other_issue, kind="slack", consent=True)
    assert client.post("/api/v1/connectors/preview", headers=owner, json=body).status_code == 200
    status = client.post("/api/v1/connectors/status", headers=owner, json=other_issue).json()
    assert status["suggested"] == []


def test_user_tokens_cannot_issue_sweep_without_workspace(owner, signed):
    foreign = signed("stranger", cloud="00000000-0000-0000-0000-000000000001")
    # The sweep never acts on workspaces outside the token's installation.
    body = issues({"issue": "APP-7", "issue_id": "48"})
    assert client.post(sweep, headers=foreign, json=body).json() == {"suggested": 0}


def test_wildcard_owner_allows_first_user_on_a_new_site(signed, database, monkeypatch):
    monkeypatch.setenv("WORKSPACE_OWNERS", "*")
    response = client.post("/api/v1/workspace", headers=signed(cloud=str(uuid4())), json={
        "action": "save", "version": 0, "company": "Test", "timezone": "UTC", "project": "APP"})
    assert response.status_code == 200 and response.json()["role"] == "owner"
