#!/usr/bin/env python3
"""Fairfill recorder: one snapshot of what cashing out USDC into local-currency
tokens on Stellar mainnet really returns, at several amounts.

Read-only. No keys. Standard library only, so it runs anywhere Python 3.9+ does.
Prints one JSON object (one line). Each value that could not be read is recorded
as {"status": "unknown", "why": ...}, never as zero.
"""
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

HORIZON = "https://horizon.stellar.org"
FX_URL = "https://open.er-api.com/v6/latest/USD"
UA = {"User-Agent": "fairfill-recorder/0.1 (+https://github.com/phoenix-2203/fairfill)"}
CONFIG = json.loads((Path(__file__).resolve().parent.parent / "fairfill" / "corridors.json").read_text())


def get(url, params=None, tries=3):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return json.load(r)
        except Exception as e:  # network or HTTP error: retry, then report
            last = e
            time.sleep(2 * (i + 1))
    raise RuntimeError(f"{type(last).__name__}: {last}")


def asset_type(code):
    return "credit_alphanum4" if len(code) <= 4 else "credit_alphanum12"


def holders(c):
    recs = get(f"{HORIZON}/assets", {"asset_code": c["code"], "asset_issuer": c["issuer"]})["_embedded"]["records"]
    if not recs:
        return {"status": "unknown", "why": "asset not found"}
    return {"status": "ok", "authorized_accounts": recs[0]["accounts"]["authorized"], "supply": recs[0]["balances"]["authorized"]}


def recent_price(c, usdc, n=20):
    """Volume-weighted price of the last n USDC/<token> trades, in token per USDC."""
    recs = get(f"{HORIZON}/trades", {
        "base_asset_type": asset_type(usdc["code"]), "base_asset_code": usdc["code"], "base_asset_issuer": usdc["issuer"],
        "counter_asset_type": asset_type(c["code"]), "counter_asset_code": c["code"], "counter_asset_issuer": c["issuer"],
        "order": "desc", "limit": n})["_embedded"]["records"]
    if not recs:
        return {"status": "unknown", "why": "no trades"}
    base = sum(float(t["base_amount"]) for t in recs)
    counter = sum(float(t["counter_amount"]) for t in recs)
    return {"status": "ok", "price": counter / base, "trades": len(recs),
            "newest": recs[0]["ledger_close_time"], "oldest": recs[-1]["ledger_close_time"]}


def best_route(c, usdc, amount):
    """Horizon's own path finder: the best strict-send route for this exact amount."""
    recs = get(f"{HORIZON}/paths/strict-send", {
        "source_asset_type": asset_type(usdc["code"]), "source_asset_code": usdc["code"], "source_asset_issuer": usdc["issuer"],
        "source_amount": amount, "destination_assets": f"{c['code']}:{c['issuer']}"})["_embedded"]["records"]
    if not recs:
        return {"status": "no_route", "amount_usdc": amount}
    best = max(recs, key=lambda r: float(r["destination_amount"]))
    out = float(best["destination_amount"])
    return {"status": "ok", "amount_usdc": amount, "out": best["destination_amount"],
            "per_usdc": out / float(amount),
            "path": [p.get("asset_code", "XLM") for p in best["path"]], "routes_seen": len(recs)}


def main():
    snap = {"recorder": "fairfill/0.2", "taken_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "network": "mainnet"}
    try:
        fx = get(FX_URL)
        snap["fx_reference"] = {"status": "ok", "source": FX_URL, "updated": fx.get("time_last_update_utc"),
                                "rates": {c["fiat"]: fx["rates"].get(c["fiat"]) for c in CONFIG["corridors"]}}
    except Exception as e:
        snap["fx_reference"] = {"status": "unknown", "why": str(e)}
    usdc = CONFIG["usdc"]
    rows = []
    for c in CONFIG["corridors"]:
        row = {"code": c["code"], "issuer": c["issuer"], "home_domain": c["home_domain"], "fiat": c["fiat"]}
        for key, fn in (("holders", lambda: holders(c)), ("recent", lambda: recent_price(c, usdc))):
            try:
                row[key] = fn()
            except Exception as e:
                row[key] = {"status": "unknown", "why": str(e)}
        row["routes"] = []
        for amt in CONFIG["amounts_usdc"]:
            try:
                row["routes"].append(best_route(c, usdc, amt))
            except Exception as e:
                row["routes"].append({"status": "unknown", "amount_usdc": amt, "why": str(e)})
        try:  # the headline number: the most that fills within 2% of the top of the market, right now
            from decimal import Decimal
            from fairfill.check import check
            g = check("1000", c["code"], Decimal("0.02"))
            row["guard_2pct"] = {"status": "ok", "verdict": g["verdict"]["status"],
                                 "reference": g["reference"]["rate"], "block": g["reference"]["block"],
                                 "safe_usdc": g.get("safe_now_usdc", "1000" if g["verdict"]["status"] == "ok" else "0")}
        except Exception as e:
            row["guard_2pct"] = {"status": "unknown", "why": str(e)}
        rows.append(row)
    snap["corridors"] = rows
    json.dump(snap, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
