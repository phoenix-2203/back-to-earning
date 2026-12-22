#!/usr/bin/env python3
"""One-command check of the README's claims. Read-only: no keys, no wallet.

  python3 scripts/verify.py

1. runs the test suite
2. re-reads every testnet transaction in evidence/testnet-proof.json from
   Horizon and checks it did what the evidence says: the guarded payment
   FAILED on-chain with op_under_dest_min, the others succeeded, and the
   unguarded and guarded fills paid what is claimed
3. runs one live mainnet check (fairfill check 1 NGNC) to show it answers
"""
import base64
import json
import subprocess
import sys
import urllib.request
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
H = "https://horizon-testnet.stellar.org"
UA = {"User-Agent": "fairfill-verify/0.1"}
ok_all = True


def get(path):
    with urllib.request.urlopen(urllib.request.Request(H + path, headers=UA), timeout=30) as r:
        return json.load(r)


def line(ok, text):
    global ok_all
    ok_all &= ok
    print(("PASS  " if ok else "FAIL  ") + text)


r = subprocess.run([sys.executable, "-m", "pytest", "-q", str(ROOT / "tests")], capture_output=True, text=True, cwd=ROOT)
last = (r.stdout.strip().splitlines() or ["no output"])[-1]
line(r.returncode == 0, f"tests: {last}")

ev = json.loads((ROOT / "evidence" / "testnet-proof.json").read_text())
from stellar_sdk.xdr import TransactionResult  # noqa: E402

for s in ev["steps"]:
    if "hash" not in s:
        continue
    t = get(f"/transactions/{s['hash']}")
    want_fail = s["step"].startswith("3.")
    if want_fail:
        res = TransactionResult.from_xdr(t["result_xdr"])
        code = res.result.results[0].tr.path_payment_strict_send_result.code.name
        line(t["successful"] is False and code == "PATH_PAYMENT_STRICT_SEND_UNDER_DESTMIN",
             f"{s['step']}: on-chain in ledger {t['ledger']}, failed with {code}")
    else:
        line(t["successful"] is True, f"{s['step']}: on-chain in ledger {t['ledger']}, succeeded")
    if "ngnc_received" in s:
        ops = get(f"/transactions/{s['hash']}/operations")["_embedded"]["records"]
        got = sum(Decimal(o["amount"]) for o in ops if o["type"] == "path_payment_strict_send")
        claimed = Decimal(s["ngnc_received"])
        line(got == claimed,
             f"   paid {got:,.2f} NGNC on-chain (evidence says {claimed:,.2f})")

try:
    from fairfill.check import check
    c = check("1", "NGNC")
    line(c["verdict"]["status"] in {"ok", "refuse", "unknown", "no_route"},
         f"live mainnet check, 1 USDC -> NGNC: {c['verdict']['status']} ({c['verdict']['reason']})")
except Exception as e:
    line(False, f"live mainnet check could not run: {e}")

print("\nALL PASS" if ok_all else "\nSOMETHING FAILED")
sys.exit(0 if ok_all else 1)
