"""Read-only Horizon calls. Standard library only."""
from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from decimal import Decimal

from .guard import Route

HORIZONS = {"mainnet": "https://horizon.stellar.org", "testnet": "https://horizon-testnet.stellar.org"}
UA = {"User-Agent": "fairfill/0.1 (+https://github.com/phoenix-2203/fairfill)"}


class Asset:
    def __init__(self, code: str, issuer: str | None = None):
        self.code, self.issuer = code, issuer

    @property
    def native(self):
        return self.issuer is None

    def params(self, prefix: str) -> dict:
        if self.native:
            return {f"{prefix}_asset_type": "native"}
        t = "credit_alphanum4" if len(self.code) <= 4 else "credit_alphanum12"
        return {f"{prefix}_asset_type": t, f"{prefix}_asset_code": self.code, f"{prefix}_asset_issuer": self.issuer}

    def canonical(self) -> str:
        return "native" if self.native else f"{self.code}:{self.issuer}"

    def __repr__(self):
        return self.code


class Horizon:
    def __init__(self, network="mainnet", url=None, tries=3):
        self.url, self.tries = url or HORIZONS[network], tries

    def get(self, path, params=None):
        url = self.url + path + ("?" + urllib.parse.urlencode(params) if params else "")
        last = None
        for i in range(self.tries):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                    return json.load(r)
            except Exception as e:
                last = e
                time.sleep(1.5 * (i + 1))
        raise RuntimeError(f"Horizon {path}: {type(last).__name__}: {last}")

    def best_route(self, send: Asset, dest: Asset, amount) -> Route | None:
        p = send.params("source")
        p.update(source_amount=str(amount), destination_assets=dest.canonical())
        recs = self.get("/paths/strict-send", p)["_embedded"]["records"]
        if not recs:
            return None
        b = max(recs, key=lambda r: Decimal(r["destination_amount"]))
        return Route(Decimal(str(amount)), Decimal(b["destination_amount"]),
                     tuple("XLM" if x["asset_type"] == "native" else f'{x["asset_code"]}:{x["asset_issuer"]}' for x in b["path"]))

    def recent(self, base: Asset, counter: Asset, n=20):
        """(volume-weighted counter-per-base price, trade count, age of newest trade in seconds)."""
        p = {**base.params("base"), **counter.params("counter"), "order": "desc", "limit": n}
        recs = self.get("/trades", p)["_embedded"]["records"]
        if not recs:
            return None, 0, None
        b = sum(Decimal(t["base_amount"]) for t in recs)
        c = sum(Decimal(t["counter_amount"]) for t in recs)
        newest = datetime.fromisoformat(recs[0]["ledger_close_time"].replace("Z", "+00:00"))
        return c / b, len(recs), int((datetime.now(timezone.utc) - newest).total_seconds())
