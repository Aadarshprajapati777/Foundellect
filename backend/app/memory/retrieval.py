"""Small-workspace exact search. No provider receives text unless configured."""
import hashlib
import math
import os
import re
from collections import Counter
from datetime import datetime, timezone

import httpx
from fastapi import HTTPException

ALIASES = {
    "release": "launch", "released": "launch", "ship": "launch", "shipping": "launch",
    "deadline": "due", "deadlines": "due", "blocked": "blocker", "blocking": "blocker",
    "blockers": "blocker", "delayed": "delay", "slipped": "delay", "postponed": "delay",
    "authentication": "login", "signin": "login", "auth": "login", "outage": "downtime",
    "payments": "payment", "pricing": "price", "cost": "price", "db": "database",
    "decided": "decision", "agreed": "decision", "decisions": "decision",
    "commitments": "commitment", "risks": "risk", "assigned": "owner",
}
STOP = set("what which how when who is the a an to and about on for of with in was do did we our".split())


def tokens(text):
    return [ALIASES.get(w, w) for w in re.findall(r"\w+", text.casefold()) if w not in STOP]


def model():
    return os.getenv("MEMORY_EMBED_MODEL") or "local-concepts-v1"


def unit(vector):
    norm = math.hypot(*vector)
    return [v / norm for v in vector] if norm else vector


def concept_vectors(texts):
    vectors = []
    for text in texts:
        vector = [0.] * 512
        for word, n in Counter(tokens(text)).items():
            index = int(hashlib.sha256(word.encode()).hexdigest()[:8], 16) % len(vector)
            vector[index] += 1 + math.log(n)
        vectors.append(unit(vector))
    return vectors


def embed(texts):
    if not texts:
        return []
    if model() == "local-concepts-v1":
        return concept_vectors(texts)
    try:
        # Explicit operator-configured, self-hosted OpenAI-compatible embedding endpoint.
        endpoint = os.environ["MEMORY_EMBED_URL"]
        response = httpx.post(endpoint, json={"model": model(), "input": texts}, timeout=6)
        response.raise_for_status()
        data = sorted(response.json()["data"], key=lambda v: v["index"])
        if [v["index"] for v in data] != list(range(len(texts))):
            raise ValueError
        vectors = [v["embedding"] for v in data]
        if any(not 1 <= len(v) <= 4096 or len(v) != len(vectors[0])
               or not all(math.isfinite(x) for x in v) or not math.hypot(*v) for v in vectors):
            raise ValueError
        return [unit(v) for v in vectors]
    except (KeyError, TypeError, ValueError, httpx.HTTPError, OverflowError):
        raise HTTPException(503, "Embedding service unavailable") from None


def content(row):
    return " ".join([row["value"], row.get("owner") or "", *row["topics"]])


def similarity(a, b):
    return sum(x*y for x, y in zip(a, b)) if len(a) == len(b) else 0.


def entities(row):
    return {(e["type"], e["key"]) for e in row["entities"]
            if e["type"] != "jira_issue"}


def related(rows, ranked):
    """Traverse only active facts on the same authorized issue. Never bridge via the issue itself."""
    seen = {row["id"] for row in ranked}
    frontier = {}
    for row in sorted(ranked, key=lambda r: r["score"], reverse=True)[:3]:
        if row["status"] == "active":
            for entity in entities(row):
                frontier[entity] = [entity[1]]
    results = []
    for depth in (1, 2):
        following = {}
        for row in rows:
            if row["id"] in seen or row["status"] != "active":
                continue
            refs = entities(row)
            paths = [frontier[e] for e in refs if e in frontier]
            if not paths:
                continue
            path = min(paths)
            seen.add(row["id"])
            results.append(dict(row, related_via=path, score=0.1/depth))
            if len(results) == 8:
                return results
            for entity in refs - frontier.keys():
                following.setdefault(entity, path+[entity[1]])
        frontier = following
    return results


def rank(rows, query, include_related=False):
    terms = set(tokens(query))
    if not terms:
        return []
    try:
        vector = embed([query])[0]
    except HTTPException as error:
        if error.status_code != 503:
            raise
        vector = []
    now = datetime.now(timezone.utc)
    ranked = []
    for row in rows:
        text = " ".join((content(row), row["subject"], row["predicate"], row["fact_kind"],
                         *(e["name"] for e in row["entities"])))
        hits = terms.intersection(tokens(text))
        cosine = similarity(vector, row["embedding"]) if vector and row["embedding_model"] == model() else 0.
        if not hits and (model() == "local-concepts-v1" or cosine < .68):
            continue
        age = max(0, (now - row["recorded_at"]).total_seconds()/86400)
        intent = .25 if row["fact_kind"] in terms or ("owner" in terms and row["owner"]) else 0
        row["score"] = (2*len(hits)/len(terms) + cosine + intent + .15*row["confidence"]
                        + .2/(1+age/30) + float(query.casefold() in text.casefold()))
        ranked.append(row)
    # One hop via shared entity references, within the already authorized candidate set.
    anchors = sorted(ranked, key=lambda r: r["score"], reverse=True)[:3]
    for row in ranked:
        if any(a["id"] != row["id"] and entities(a) & entities(row) for a in anchors):
            row["score"] += .15
    ordered = sorted(ranked, key=lambda r: (r["score"], r["recorded_at"]), reverse=True)
    return ordered + related(rows, ordered) if include_related else ordered

