"""One cash-out check against live Horizon: route, reference, verdict, safe amount."""
from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

from .guard import decide, market_reference, safe_max
from .horizon import Asset, Horizon

CORRIDORS = json.loads((Path(__file__).resolve().parent.parent / "config" / "corridors.json").read_text())
TINY = Decimal("0.1")  # USDC: a tiny amount, to read the top of the market


def assets(code: str, usdc_issuer=None, token_issuer=None):
    usdc = Asset("USDC", usdc_issuer or CORRIDORS["usdc"]["issuer"])
    if token_issuer:
        return usdc, Asset(code, token_issuer)
    for c in CORRIDORS["corridors"]:
        if c["code"].upper() == code.upper():
            return usdc, Asset(c["code"], c["issuer"])
    raise SystemExit(f"unknown token {code}; known: {', '.join(c['code'] for c in CORRIDORS['corridors'])}")


def check(amount, code, tolerance=Decimal("0.02"), network="mainnet", horizon=None,
          usdc_issuer=None, token_issuer=None, with_safe_max=True) -> dict:
    h = horizon or Horizon(network)
    usdc, token = assets(code, usdc_issuer, token_issuer)
    amount, tolerance = Decimal(str(amount)), Decimal(str(tolerance))
    recent_rate, n, age = h.recent(usdc, token)
    tiny = h.best_route(usdc, token, min(TINY, amount))
    ref = market_reference(tiny.rate if tiny else None, recent_rate, n, age)
    route = h.best_route(usdc, token, amount)
    v = decide(amount, route, ref, tolerance)
    out = {"network": network, "token": token.code, "issuer": token.issuer, "tolerance": str(tolerance),
           "reference": {"rate": None if ref.rate is None else str(ref.rate), "why": ref.why, "parts": ref.parts, "block": ref.block},
           "verdict": v.as_dict()}
    if with_safe_max and v.status == "refuse":
        out["safe_now_usdc"] = str(safe_max(lambda x: h.best_route(usdc, token, x), amount, ref, tolerance))
    return out
