import httpx

from app import github
from app.tests.test_approval import client, database, signed
from app.tests.test_connectors import owner


class Stub:
    def __init__(self, pages):
        self.pages = pages
        self.calls = []

    def get(self, path, params=None):
        self.calls.append((path, params or {}))
        data = self.pages.get(path)
        if isinstance(data, Exception):
            raise data
        return httpx.Response(200, json=data,
                              request=httpx.Request("GET", "https://api.github.com" + path))


def configured(monkeypatch):
    monkeypatch.setenv("GITHUB_TOKEN", "t")
    monkeypatch.setenv("GITHUB_OWNER", "octo")
    monkeypatch.setenv("GITHUB_REPO", "repo")


def test_unconfigured_or_unsafe_repository(monkeypatch):
    assert github.evidence("APP-1") == {"configured": False}
    monkeypatch.setenv("GITHUB_TOKEN", "t")
    monkeypatch.setenv("GITHUB_OWNER", "bad owner")
    monkeypatch.setenv("GITHUB_REPO", "repo")
    assert github.evidence("APP-1") == {"configured": False}


def test_issue_evidence_only_keeps_items_naming_the_key(monkeypatch):
    configured(monkeypatch)
    stub = Stub({
        "/search/issues": {"items": [
            {"number": 4, "title": "APP-1 Launch", "state": "closed",
             "pull_request": {"merged_at": "2026-12-20T00:00:00Z"},
             "html_url": "https://github.com/octo/repo/pull/4",
             "updated_at": "2026-12-21T00:00:00Z"},
            {"number": 5, "title": "APP-12 other work", "state": "open",
             "pull_request": {}, "html_url": "https://github.com/octo/repo/pull/5",
             "updated_at": "2026-12-21T00:00:00Z"}]},
        "/search/commits": {"items": [
            {"sha": "abc1234" * 6, "commit": {"message": "APP-1 wire connectors\n\nbody",
                                            "committer": {"date": "2026-12-21T00:00:00Z"}},
             "html_url": "https://github.com/octo/repo/commit/abc1234"},
            {"sha": "def5678" * 6, "commit": {"message": "unrelated"},
             "html_url": "https://github.com/octo/repo/commit/def5678"}]},
        "/repos/octo/repo/commits/" + "abc1234" * 6 + "/check-runs": {"check_runs": [
            {"conclusion": "success", "status": "completed"},
            {"conclusion": "failure", "status": "completed"},
            {"conclusion": None, "status": "in_progress"}]}})
    result = github.evidence("APP-1", http=stub)
    assert result["configured"] is True and "warning" not in result
    assert [p["number"] for p in result["pulls"]] == [4] and result["pulls"][0]["merged"] is True
    assert [c["sha"] for c in result["commits"]] == ["abc1234"]
    assert result["checks"] == {"total": 3, "passed": 1, "failed": 1, "pending": 1}
    assert stub.calls[0][1]["per_page"] == 10


def test_provider_failures_degrade_to_warnings(monkeypatch):
    configured(monkeypatch)
    stub = Stub({"/search/issues": httpx.ReadTimeout("slow")})
    result = github.evidence("APP-1", http=stub)
    assert result["warning"] == "GitHub could not be reached."
    denied = Stub({"/search/issues": httpx.HTTPStatusError(
        "denied", request=httpx.Request("GET", "https://api.github.com"),
        response=httpx.Response(403))})
    result = github.evidence("APP-1", http=denied)
    assert "token" in result["warning"]


def test_endpoint_requires_issue_key_and_membership(owner, signed, database, monkeypatch):
    monkeypatch.setattr(github, "evidence", lambda key: {"configured": False})
    assert client.get("/api/v1/github/issue", params={"key": "APP-1"}).status_code == 401
    assert client.get("/api/v1/github/issue", params={"key": "bad"},
                      headers=owner).status_code == 422
    assert client.get("/api/v1/github/issue", params={"key": "APP-1"},
                      headers=signed("stranger")).status_code == 403
    assert client.get("/api/v1/github/issue", params={"key": "APP-1"},
                      headers=owner).json() == {"configured": False}
