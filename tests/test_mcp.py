import json

from fairfill import mcp


def test_lists_both_tools_and_never_asks_for_a_key():
    tools = mcp.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})["result"]["tools"]
    assert {t["name"] for t in tools} == {"fairfill_check", "fairfill_build"}
    text = json.dumps(tools).lower()
    assert "secret" not in text and "seed" not in text


def test_initialize_and_unknown_method():
    r = mcp.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}})
    assert r["result"]["serverInfo"]["name"] == "fairfill"
    assert "error" in mcp.handle({"jsonrpc": "2.0", "id": 2, "method": "nope"})
    assert mcp.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None


def test_build_refuses_when_the_check_does_not_pass(monkeypatch):
    monkeypatch.setattr(mcp, "check", lambda *a, **k: {"verdict": {"status": "refuse", "reason": "x"}})
    r = mcp.handle({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                    "params": {"name": "fairfill_build", "arguments": {"amount": "100", "token": "NGNC", "source": "G"}}})
    body = json.loads(r["result"]["content"][0]["text"])
    assert body["built"] is False
