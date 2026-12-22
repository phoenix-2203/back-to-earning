#!/usr/bin/env python3
"""Testnet proof: the book is drained between the check and the signature.

This replays, on Stellar testnet, what the recorder saw on mainnet on
22 Dec 2026: a deep order filled within ten minutes, after which 100 USDC got
about half the earlier rate. Every account and both tokens are created fresh
on testnet by this script; "USDC" and "NGNC" here are test tokens issued by
this script, not the real assets.

  1. book is healthy; Fairfill checks 100 USDC -> PASS, and the wallet builds
     the payment with Fairfill's floor as destMin
  2. another trader takes the deep order before the payment lands
  3. the guarded payment reaches the network -> Stellar refuses it
     (op_under_dest_min); the USDC stays put
  4. an unguarded wallet sends the same 100 USDC with no floor -> it fills
     at the drained price
  5. Fairfill checks again -> REFUSE, with the amount that is safe now
  6. the maker refills the book -> Fairfill passes, the guarded payment fills

Writes evidence/testnet-proof.json. Keys go to evidence/testnet-keys.secret
(git-ignored; testnet only, throwaway).
"""
import json
import sys
import time
import urllib.request
from decimal import Decimal
from pathlib import Path

from stellar_sdk import Asset, Keypair, Network, Server, TransactionBuilder
from stellar_sdk.exceptions import BadRequestError

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from fairfill.check import check  # noqa: E402

HORIZON = "https://horizon-testnet.stellar.org"
PASS = Network.TESTNET_NETWORK_PASSPHRASE
EXPLORER = "https://stellar.expert/explorer/testnet/tx/"
server = Server(HORIZON)
log = {"network": "testnet", "started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "steps": []}

names = ["usdc_issuer", "ngnc_issuer", "maker", "drainer", "guarded_wallet", "unguarded_wallet"]
keys = {n: Keypair.random() for n in names}
(ROOT / "evidence" / "testnet-keys.secret").write_text(json.dumps({n: k.secret for n, k in keys.items()}, indent=1))
log["accounts"] = {n: k.public_key for n, k in keys.items()}
USDC = Asset("USDC", keys["usdc_issuer"].public_key)
NGNC = Asset("NGNC", keys["ngnc_issuer"].public_key)


def fund(pk):
    for i in range(4):
        try:
            urllib.request.urlopen(urllib.request.Request(f"https://friendbot.stellar.org/?addr={pk}", headers={"User-Agent": "fairfill-testnet-proof/0.1"}), timeout=60).read()
            return
        except Exception:
            time.sleep(3 * (i + 1))
    raise SystemExit(f"friendbot failed for {pk}")


def submit(signer, build, expect_fail=False):
    acct = server.load_account(signer.public_key)
    tb = TransactionBuilder(acct, PASS, base_fee=200).set_timeout(120)
    build(tb)
    tx = tb.build()
    tx.sign(signer)
    try:
        r = server.submit_transaction(tx)
        return {"hash": r["hash"], "ok": True}
    except BadRequestError as e:
        extras = (e.extras or {}).get("result_codes", {})
        if not expect_fail:
            raise SystemExit(f"unexpected failure: {extras}")
        return {"hash": tx.hash_hex(), "ok": False, "result_codes": extras}


def balance(pk, asset):
    for b in server.accounts().account_id(pk).call()["balances"]:
        if b.get("asset_code") == asset.code and b.get("asset_issuer") == asset.issuer:
            return Decimal(b["balance"])
    return Decimal(0)


def step(name, **kw):
    kw["step"] = name
    if "hash" in kw:
        kw["link"] = EXPLORER + kw["hash"]
    log["steps"].append(kw)
    print(f"- {name}: " + json.dumps({k: v for k, v in kw.items() if k not in ('step',)}, default=str)[:400])


def fairfill(amount):
    time.sleep(10)  # Horizon's path finder answers from a cached ledger a few seconds old
    return check(amount, "NGNC", Decimal("0.02"), "testnet",
                 usdc_issuer=USDC.issuer, token_issuer=NGNC.issuer)


def place_book():
    """Shape of the mainnet NGNC market on 22 Dec: a little near the top, then a long thin tail."""
    def b(tb):
        for usdc_amt, rate in (("150", "1575"), ("60", "1500"), ("1000", "800")):
            # maker sells NGNC, buys USDC at `rate` NGNC per USDC
            tb.append_manage_buy_offer_op(selling=NGNC, buying=USDC, amount=usdc_amt, price=rate)
    return submit(keys["maker"], b)


# -- setup ---------------------------------------------------------------
for n in names:
    fund(keys[n].public_key)
for n in ("maker", "drainer", "guarded_wallet", "unguarded_wallet"):
    submit(keys[n], lambda tb: (tb.append_change_trust_op(USDC), tb.append_change_trust_op(NGNC)))
submit(keys["usdc_issuer"], lambda tb: [tb.append_payment_op(keys[n].public_key, USDC, "1000")
                                        for n in ("drainer", "guarded_wallet", "unguarded_wallet")])
submit(keys["ngnc_issuer"], lambda tb: tb.append_payment_op(keys["maker"].public_key, NGNC, "5000000"))
r = place_book()
step("setup: maker places the book", hash=r["hash"],
     book="150 USDC wanted at 1,575 NGNC; 60 at 1,500; 1,000 at 800")

# a few small trades so the recent-trades cross-check has data
for _ in range(5):
    submit(keys["drainer"], lambda tb: tb.append_path_payment_strict_send_op(
        keys["drainer"].public_key, USDC, "1", NGNC, "1", []))

# -- 1. healthy book: check passes, wallet builds with the floor -----------
c1 = fairfill(100)
v1 = c1["verdict"]
step("1. Fairfill checks 100 USDC", verdict=v1["status"], route_out=v1["route"]["out"],
     market=c1["reference"]["rate"], dest_min=v1["dest_min"])
assert v1["status"] == "ok", v1
acct = server.load_account(keys["guarded_wallet"].public_key)
guarded_tx = (TransactionBuilder(acct, PASS, base_fee=200).set_timeout(300)
              .append_path_payment_strict_send_op(keys["guarded_wallet"].public_key, USDC, "100",
                                                  NGNC, v1["dest_min"], [])
              .add_text_memo("fairfill floor").build())
guarded_tx.sign(keys["guarded_wallet"])

# -- 2. someone drains the deep order before it lands -----------------------
r = submit(keys["drainer"], lambda tb: tb.append_path_payment_strict_send_op(
    keys["drainer"].public_key, USDC, "200", NGNC, "1", []))
step("2. another trader takes the deep order (200 USDC)", hash=r["hash"])

# -- 3. the guarded payment arrives: Stellar refuses it --------------------
before = balance(keys["guarded_wallet"].public_key, USDC)
try:
    server.submit_transaction(guarded_tx)
    raise SystemExit("guarded payment filled; expected op_under_dest_min")
except BadRequestError as e:
    codes = (e.extras or {}).get("result_codes", {})
after = balance(keys["guarded_wallet"].public_key, USDC)
step("3. guarded payment reaches the network", hash=guarded_tx.hash_hex(), result_codes=codes,
     usdc_before=str(before), usdc_after=str(after))
assert codes.get("operations") == ["op_under_dest_min"], codes

# -- 4. an unguarded wallet sends the same amount, no floor ----------------
r = submit(keys["unguarded_wallet"], lambda tb: tb.append_path_payment_strict_send_op(
    keys["unguarded_wallet"].public_key, USDC, "100", NGNC, "0.0000001", []))
got = balance(keys["unguarded_wallet"].public_key, NGNC)
step("4. unguarded wallet sends 100 USDC with no floor", hash=r["hash"], ngnc_received=str(got),
     rate=str(got / 100), vs_checked_rate=str(Decimal(v1["route"]["out"]) / 100))

# -- 5. Fairfill checks again: refuse, with the safe amount ----------------
c5 = fairfill(100)
step("5. Fairfill checks 100 USDC again", verdict=c5["verdict"]["status"], reason=c5["verdict"]["reason"],
     safe_now_usdc=c5.get("safe_now_usdc"))
assert c5["verdict"]["status"] == "refuse", c5

# -- 6. maker refills; the guarded payment goes through ---------------------
r = place_book()
step("6a. maker refills the book", hash=r["hash"])
c6 = fairfill(100)
v6 = c6["verdict"]
assert v6["status"] == "ok", c6
r = submit(keys["guarded_wallet"], lambda tb: tb.append_path_payment_strict_send_op(
    keys["guarded_wallet"].public_key, USDC, "100", NGNC, v6["dest_min"], []).add_text_memo("fairfill floor"))
got = balance(keys["guarded_wallet"].public_key, NGNC)
step("6b. Fairfill passes; guarded payment fills", hash=r["hash"], dest_min=v6["dest_min"],
     ngnc_received=str(got))
assert got >= Decimal(v6["dest_min"])

log["finished"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
(ROOT / "evidence" / "testnet-proof.json").write_text(json.dumps(log, indent=2, default=str) + "\n")
print("wrote evidence/testnet-proof.json")
