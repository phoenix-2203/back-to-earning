"""Fairfill as an MCP server (stdio, JSON-RPC 2.0), so an AI agent checks a
cash-out before it signs one. Standard library only.

Tools:
  fairfill_check  amount, token[, tolerance_pct, network] -> verdict, floor, safe amount
  fairfill_build  amount, token, source[, destination, tolerance_pct, network]
                  -> UNSIGNED transaction XDR with the floor as destMin, or a refusal

The server never sees or asks for a secret key. Signing stays with the wallet
or the Stellar CLI keystore.

Run:  python3 -m fairfill.mcp
"""
from __future__ import annotations

import json
import sys
from decimal import Decimal

from . import __version__
from .check import CORRIDORS, check

TOKENS = [c["code"] for c in CORRIDORS["corridors"]]
COMMON = {
    "amount": {"type": "string", "description": "USDC to send, e.g. \"100\""},
    "token": {"type": "string", "enum": TOKENS, "description": "local-currency token to receive"},
    "tolerance_pct": {"type": "number", "default": 2, "description": "most you accept below the market rate, in percent"},
    "network": {"type": "string", "enum": ["mainnet", "testnet"], "default": "mainnet"},
}
TOOLS = [
    {"name": "fairfill_check",
     "description": "Check a USDC cash-out on Stellar before signing it. Returns PASS with the destMin floor the "
                    "network will enforce, REFUSE with the reason and the largest amount that passes now, or "
                    "UNKNOWN when there is no market signal. Read-only.",
     "inputSchema": {"type": "object", "properties": COMMON, "required": ["amount", "token"]}},
    {"name": "fairfill_build",
     "description": "Build an UNSIGNED path payment for a cash-out that passed the check, with Fairfill's floor "
                    "as destMin, so Stellar refuses any worse fill. Refuses to build when the check does not pass. "
                    "Sign it in a wallet or with `stellar tx sign`; this tool never handles keys.",
     "inputSchema": {"type": "object", "properties": {
         **COMMON, "source": {"type": "string", "description": "sending account G..."},
         "destination": {"type": "string", "description": "receiving account G... (default: source)"}},
         "required": ["amount", "token", "source"]}},
]


def call(name, a):
    tol = Decimal(str(a.get("tolerance_pct", 2))) / 100
    net = a.get("network", "mainnet")
    if name == "fairfill_check":
        return check(a["amount"], a["token"], tol, net)
    if name == "fairfill_build":
        from .cli import build
        r = check(a["amount"], a["token"], tol, net, with_safe_max=False)
        if r["verdict"]["status"] != "ok":
            return {"built": False, "check": r}
        xdr = build(r, a["source"], a.get("destination") or a["source"], net, CORRIDORS["usdc"]["issuer"])
        return {"built": True, "unsigned_xdr": xdr, "dest_min": r["verdict"]["dest_min"], "check": r}
    raise KeyError(name)


def handle(msg):
    m, mid = msg.get("method"), msg.get("id")
    if m == "initialize":
        res = {"protocolVersion": msg.get("params", {}).get("protocolVersion", "2025-06-18"),
               "capabilities": {"tools": {}}, "serverInfo": {"name": "fairfill", "version": __version__}}
    elif m == "tools/list":
        res = {"tools": TOOLS}
    elif m == "tools/call":
        p = msg.get("params", {})
        try:
            data = call(p.get("name"), p.get("arguments") or {})
            res = {"content": [{"type": "text", "text": json.dumps(data, indent=2)}], "isError": False}
        except SystemExit as e:  # build() exits with a plain reason
            res = {"content": [{"type": "text", "text": str(e)}], "isError": True}
        except Exception as e:
            res = {"content": [{"type": "text", "text": f"{type(e).__name__}: {e}"}], "isError": True}
    elif m == "ping":
        res = {}
    elif mid is None:  # notification
        return None
    else:
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"unknown method {m}"}}
    return {"jsonrpc": "2.0", "id": mid, "result": res}


def main():
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            reply = handle(json.loads(line))
        except json.JSONDecodeError:
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}}
        if reply is not None:
            sys.stdout.write(json.dumps(reply) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
