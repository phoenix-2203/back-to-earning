#!/usr/bin/env python3
"""Replay past mainnet cash-outs: how far below the market did they fill?

For each token, walk its recent trades (USDC/token and XLM/token books, which
every route into the token ends on), collect the operations behind them, and
keep the path payments that sent USDC (Circle's issuer) and delivered the token.

For each cash-out, the market rate is estimated as the best rate any small
cash-out (at most 1 USDC) got within two hours either side. Cash-outs with no
small cash-out nearby are counted as "no reference", never as fair or unfair.

Read-only. Writes evidence/history-<TOKEN>.json and prints a summary.
  python3 scripts/history.py NGNC [--pages 10]
"""
import argparse
import json
import statistics
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from fairfill.check import assets  # noqa: E402
from fairfill.horizon import Asset, Horizon  # noqa: E402

SMALL = Decimal("1")
WINDOW = timedelta(hours=2)


def ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("token")
    ap.add_argument("--pages", type=int, default=10, help="pages of 200 trades per book")
    a = ap.parse_args()
    h = Horizon()
    usdc, tok = assets(a.token)
    op_ids, oldest = set(), None
    for base in (usdc, Asset("XLM")):
        cursor = None
        for _ in range(a.pages):
            p = {**base.params("base"), **tok.params("counter"), "order": "desc", "limit": 200}
            if cursor:
                p["cursor"] = cursor
            recs = h.get("/trades", p)["_embedded"]["records"]
            if not recs:
                break
            for r in recs:
                op_ids.add(r["_links"]["operation"]["href"].rsplit("/", 1)[-1])
                oldest = min(oldest or r["ledger_close_time"], r["ledger_close_time"])
            cursor = recs[-1]["paging_token"]

    def fetch(i):
        try:
            return h.get(f"/operations/{i}")
        except Exception:
            return None

    with ThreadPoolExecutor(8) as ex:
        ops = [o for o in ex.map(fetch, sorted(op_ids)) if o]
    outs = []
    for o in ops:
        if not o["type"].startswith("path_payment"):
            continue
        if o.get("source_asset_code") != "USDC" or o.get("source_asset_issuer") != usdc.issuer:
            continue
        if o.get("asset_code") != tok.code or o.get("asset_issuer") != tok.issuer:
            continue
        sent, got = Decimal(o["source_amount"]), Decimal(o["amount"])
        if sent <= 0:
            continue
        outs.append({"op": o["id"], "tx": o["transaction_hash"], "at": o["created_at"], "type": o["type"],
                     "from": o["from"], "usdc": str(sent), "got": str(got), "rate": str(got / sent)})
    outs.sort(key=lambda x: x["at"])
    small = [(ts(x["at"]), Decimal(x["rate"])) for x in outs if Decimal(x["usdc"]) <= SMALL]
    for x in outs:
        t = ts(x["at"])
        near = [r for (st, r) in small if abs(st - t) <= WINDOW]
        if near:
            ref = max(near)
            x["reference"] = str(ref)
            x["below"] = str(max(Decimal(0), 1 - Decimal(x["rate"]) / ref))
    judged = [x for x in outs if "below" in x and Decimal(x["usdc"]) > SMALL]
    bad = [x for x in judged if Decimal(x["below"]) > Decimal("0.02")]
    lost = sum((Decimal(x["usdc"]) * Decimal(x["below"]) for x in bad), Decimal(0))
    summary = {
        "token": tok.code, "trades_from": oldest, "operations_read": len(ops), "cash_outs": len(outs),
        "senders": len({x["from"] for x in outs}),
        "over_1_usdc_with_reference": len(judged),
        "over_1_usdc_more_than_2pct_below": len(bad),
        "usdc_in_those": str(sum(Decimal(x["usdc"]) for x in bad)),
        "usdc_lost_vs_reference": str(lost.quantize(Decimal("0.01"))),
        "median_below_of_those": str(statistics.median([Decimal(x["below"]) for x in bad])) if bad else None,
        "worst": max(bad, key=lambda x: Decimal(x["usdc"]) * Decimal(x["below"])) if bad else None,
    }
    (ROOT / "evidence").mkdir(exist_ok=True)
    (ROOT / "evidence" / f"history-{tok.code}.json").write_text(
        json.dumps({"summary": summary, "method": __doc__.strip().splitlines()[0], "cash_outs": outs}, indent=1) + "\n")
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
