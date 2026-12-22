# /// script
# requires-python = ">=3.11"
# dependencies = ["fastmcp>=3.0,<4"]
# ///
"""Run with uv run --script scripts/verify-mcp.py. Uses browser OAuth and no API key."""
import asyncio
import json
import re
import sys

URL = "https://mcp.atlassian.com/forge/0e98065d-f63b-4564-892e-a7603ed6bcff"
READS = {"getprojecthealth": ("projectKey", "EO"), "getissuecontext": ("issueKey", "PROC-69")}


def select_tools(tools):
    selected = {}
    for tool in tools:
        key = re.sub("[^a-z0-9]", "", tool.name.lower())
        if key not in READS or key in selected:
            raise ValueError("Unexpected tool list. No calls sent.")
        param, _ = READS[key]
        if param not in tool.inputSchema.get("properties", {}):
            raise ValueError("Unexpected input schema. No calls sent.")
        selected[key] = tool.name
    if set(selected) != set(READS):
        raise ValueError("Missing one or both Foundellect read tools.")
    return selected


def validate(result, target):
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
    if target == "EO":
        if not all(row["key"].startswith("EO-") for row in work):
            raise ValueError("Unexpected project in report.")
    elif work[0]["key"] != target or not any(
        item.get("key") == "PROC-70" and item.get("id") == "10970"
        for item in data.get("graph", {}).get("items", [])
    ):
        raise ValueError("Expected dependency PROC-70 was not verified.")
    return len(work)


async def main():
    from fastmcp import Client
    print("Select one-atlas-zpek in Atlassian. Review consent for the Foundellect read tools.")
    async with Client(URL, auth="oauth", timeout=60, init_timeout=240) as client:
        selected = select_tools(await client.list_tools())
        for key, (param, target) in READS.items():
            result = await client.call_tool(selected[key], {param: target})
            count = validate(result, target)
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
