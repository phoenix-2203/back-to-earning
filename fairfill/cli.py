"""fairfill: check a USDC cash-out on Stellar before you sign it.

  fairfill check 100 NGNC              verdict, floor and the safe amount now
  fairfill check 100 NGNC --json       the same, as JSON (for agents)
  fairfill build 100 NGNC --from G... [--to G...]
                                       an UNSIGNED path payment whose destMin
                                       is the guard's floor; sign it in your
                                       wallet or with `stellar tx sign`
"""
from __future__ import annotations

import argparse
import json
import sys
from decimal import Decimal

from .check import check
from .guard import pct

MARK = {"ok": "PASS", "refuse": "REFUSE", "no_route": "NO ROUTE", "unknown": "UNKNOWN"}


def fmt(x, places=2):
    return f"{Decimal(x):,.{places}f}"


def show(r: dict) -> str:
    v, ref = r["verdict"], r["reference"]
    lines = [f"Cash out {fmt(v['amount_usdc'])} USDC -> {r['token']}   ({r['network']})", ""]
    if ref["rate"]:
        lines.append(f"  Market rate   {fmt(ref['rate'])} {r['token']} per USDC  ({ref['why']})")
    else:
        lines.append(f"  Market rate   unknown  ({ref['why']})")
    if v["route"]:
        via = " -> ".join(["USDC", *(x.split(":")[0] for x in v["route"]["path"]), r["token"]])
        lines.append(f"  Best route    {fmt(v['route']['rate'])} per USDC  via {via}")
        lines.append(f"  You'd get     {fmt(v['route']['out'])} {r['token']}")
    if v["shortfall"] is not None:
        lines.append(f"  Below market  {pct(Decimal(v['shortfall']))}  (limit {pct(Decimal(r['tolerance']))})")
    lines.append(f"  Verdict       {MARK[v['status']]}: {v['reason']}")
    if v["dest_min"]:
        lines.append(f"  Floor         {fmt(v['dest_min'], 7)} {r['token']}  (destMin: the network refuses less)")
    if "safe_now_usdc" in r:
        s = Decimal(r["safe_now_usdc"])
        lines.append(f"  Safe now      {'up to ' + fmt(s) + ' USDC' if s > 0 else 'nothing at this tolerance'}"
                     + ("; wait for the book to refill, or use the anchor" if s < Decimal(v['amount_usdc']) else ""))
    fx = r.get("outside")
    if fx and fx.get("market_vs_outside"):
        d = Decimal(fx["market_vs_outside"])
        lines.append(f"  Outside rate  {fmt(fx['rate'])} {fx['fiat']} per USD; the token's market is "
                     f"{pct(abs(d))} {'above' if d >= 0 else 'below'} it (context only, not enforced)")
    return "\n".join(lines)


def build(r: dict, source: str, dest: str, network: str, usdc_issuer: str) -> str:
    try:
        from stellar_sdk import Asset, Network, Server, TransactionBuilder
    except ImportError:
        sys.exit("build needs stellar-sdk: pip install 'fairfill[tx]'")
    v = r["verdict"]
    if v["status"] != "ok":
        sys.exit(f"not building: verdict is {MARK[v['status']]} ({v['reason']})")
    url = {"mainnet": "https://horizon.stellar.org", "testnet": "https://horizon-testnet.stellar.org"}[network]
    passphrase = Network.PUBLIC_NETWORK_PASSPHRASE if network == "mainnet" else Network.TESTNET_NETWORK_PASSPHRASE
    acct = Server(url).load_account(source)
    path = [Asset.native() if p == "XLM" else Asset(*p.split(":")) for p in v["route"]["path"]]
    tx = (TransactionBuilder(acct, passphrase, base_fee=1000)
          .append_path_payment_strict_send_op(dest, Asset("USDC", usdc_issuer), v["amount_usdc"],
                                              Asset(r["token"], r["issuer"]), v["dest_min"], path)
          .add_text_memo("fairfill floor")
          .set_timeout(120).build())
    return tx.to_xdr()


def main(argv=None):
    p = argparse.ArgumentParser(prog="fairfill", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("check", "build"):
        s = sub.add_parser(name)
        s.add_argument("amount", help="USDC to send")
        s.add_argument("token", help="token to receive, e.g. NGNC, ARS, PEN, BRL")
        s.add_argument("--tolerance", default="2", help="percent below market you accept (default 2)")
        s.add_argument("--network", default="mainnet", choices=["mainnet", "testnet"])
        s.add_argument("--usdc-issuer", help="override the USDC issuer (testnet)")
        s.add_argument("--token-issuer", help="override the token issuer (testnet)")
        s.add_argument("--json", action="store_true")
        if name == "build":
            s.add_argument("--from", dest="source", required=True, help="your account (G...)")
            s.add_argument("--to", dest="dest", help="recipient (default: yourself)")
    a = p.parse_args(argv)
    r = check(a.amount, a.token, Decimal(a.tolerance) / 100, a.network,
              usdc_issuer=a.usdc_issuer, token_issuer=a.token_issuer, with_safe_max=a.cmd == "check")
    if a.cmd == "check":
        print(json.dumps(r, indent=2) if a.json else show(r))
        return 0 if r["verdict"]["status"] == "ok" else 2
    from .check import CORRIDORS
    print(build(r, a.source, a.dest or a.source, a.network, a.usdc_issuer or CORRIDORS["usdc"]["issuer"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
