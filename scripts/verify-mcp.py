# /// script
# requires-python = ">=3.11"
# dependencies = ["fastmcp>=3.0,<4"]
# ///
"""Run with uv run --script scripts/verify-mcp.py. Uses browser OAuth and no API key."""
import asyncio
import argparse
import json
import re
import sys

URL = "https://mcp.atlassian.com/forge/c85cbfe3-0d31-4c7c-b3bf-fc6090c4ab0c"
READS = {"getprojecthealth": "projectKey", "getissuecontext": "issueKey"}


def select_tools(tools):
    selected = {}
    for tool in tools:
        key = re.sub("[^a-z0-9]", "", tool.name.lower())
        if key not in READS or key in selected:
            raise ValueError("Unexpected tool list. No calls sent.")
        param = READS[key]
        if param not in tool.inputSchema.get("properties", {}):
            raise ValueError("Unexpected input schema. No calls sent.")
        selected[key] = tool.name
    if set(selected) != set(READS):
        raise ValueError("Missing one or both Foundellect read tools.")
    return selected


def validate(result, target, blocker, blocker_id):
    data = getattr(result, "structured_content", None) or getattr(result, "data", None)
    if not data:
        data = next((p.text for p in result.content if getattr(p, "type", "") == "text"), None)
    for _ in range(4):
        if isinstance(data, str):
            data = json.loads(data)
        elif isinstance(data, dict) and "result" in data and "target" not in data:
            data = data["result"]
        else:
            break
    if not isinstance(data, dict) or data.get("error") or data.get("target") != target:
        raise ValueError("No matching Foundellect report for " + target)
    work = data.get("work")
    if not isinstance(work, list) or not work or not data.get("checked"):
        raise ValueError("Missing work or timestamp for " + target)
    if target == "FTEST":
        if not all(row["key"].startswith("FTEST-") for row in work):
            raise ValueError("Unexpected project in report.")
    elif work[0]["key"] != target or not any(
        item.get("key") == blocker and item.get("id") == blocker_id
        for item in data.get("graph", {}).get("items", [])
    ):
        raise ValueError("Expected FTEST dependency was not verified.")
    return len(work)


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("issue")
    parser.add_argument("blocker")
    parser.add_argument("blocker_id")
    args = parser.parse_args()
    if (args.issue == args.blocker or not re.fullmatch(r"[1-9][0-9]*", args.blocker_id)
            or not all(re.fullmatch(r"FTEST-[1-9][0-9]*", key) for key in (args.issue,args.blocker))):
        parser.error("Use distinct FTEST issue keys and the numeric blocker ID.")
    from fastmcp import Client
    print("Select geekaadarshdev.atlassian.net. Review consent for the Foundellect read tools.")
    async with Client(URL, auth="oauth", timeout=60, init_timeout=240) as client:
        selected = select_tools(await client.list_tools())
        for key, param in READS.items():
            target = "FTEST" if param == "projectKey" else args.issue
            result = await client.call_tool(selected[key], {param: target})
            count = validate(result, target, args.blocker, args.blocker_id)
            print(f"PASS {selected[key]} {target} ({count} work items)")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as exc:
        # Never print OAuth URLs, tokens, issue text or remote error bodies.
        print("MCP verification incomplete.", type(exc).__name__, file=sys.stderr)
        if type(exc) is ValueError and str(exc).startswith(("Unexpected", "Missing", "No matching", "Expected")):
            print(str(exc), file=sys.stderr)
        sys.exit(1)
