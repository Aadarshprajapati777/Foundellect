import httpx
import pytest

from app.memory.interview import interview


def test_greeting_never_becomes_a_product_answer():
    answers, reply, mode = interview("Hi!", {}, "What are you building and what problem does it solve?", None, True)
    assert not answers and mode == "local" and reply.startswith("Hi! What are you building")
    assert "Who will use it" in interview("hello", {"product":"Menus"}, "", None, False)[1]


def test_grounding_and_ambiguity(monkeypatch):
    monkeypatch.setenv("FOUNDER_AI_KEY", "test")
    monkeypatch.setenv("FOUNDER_AI_MODEL", "test")
    calls = []

    def post(url, **kwargs):
        calls.append(kwargs)
        return httpx.Response(200, request=httpx.Request("POST", url), json={
            "choices": [{"message": {"content": '{"quotes":{"users":"cafes","success":"imaginary",'
                                               '"milestone":"Friday"},"ambiguous":["milestone"]}'}}]})

    monkeypatch.setattr(httpx, "post", post)
    current = {"product": "menu", "milestone": "Monday"}
    interview("We serve cafes", current, "", None, False)
    assert not calls
    values, reply, mode = interview("cafes, perhaps Friday", current, "Who?", None, True)
    assert len(calls) == 1 and mode == "ai"
    assert values == {"product": "menu", "users": "cafes"}
    assert "clarify" in reply
    assert current["milestone"] == "Monday"


@pytest.mark.parametrize("error", [httpx.TimeoutException("timeout"), ValueError("bad JSON")])
def test_provider_failure(monkeypatch, error):
    monkeypatch.setenv("FOUNDER_AI_KEY", "test")
    monkeypatch.setenv("FOUNDER_AI_MODEL", "test")

    def fail(*args, **kwargs):
        raise error

    monkeypatch.setattr(httpx, "post", fail)
    values, reply, mode = interview("We are building menus.", {}, "", None, True)
    assert mode == "fallback" and "product" in values and "Who" in reply



def test_direct_reply():
    from app.memory.interview import QUESTIONS
    current = {"product":"Menu"}
    args = (current, QUESTIONS["users"], None, False)
    assert interview("Independent cafes", *args)[0]["users"] == "Independent cafes"
    assert interview("Not sure", *args)[0] == current


def test_related_facts_respect_depth_and_status():
    from app.memory.retrieval import related

    def row(i, *refs):
        return dict(id=i, score=1, status="active", entities=[
            dict(type="topic",key=r) for r in refs]+[dict(type="jira_issue",key="APP-1")])

    rows = [row(1,"launch"), row(2,"launch","redis"), row(3,"redis","ops"),
            row(4,"ops"), row(5,"unrelated"), dict(row(6,"launch"),status="superseded")]
    assert [r["related_via"] for r in related(rows, rows[:1])] == [["launch"],["launch","redis"]]
    assert related(rows, []) == []
