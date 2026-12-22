"""One cash-out check against live Horizon: route, reference, verdict, safe amount."""
from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

from .guard import decide, market_reference, safe_max
from .horizon import Asset, Horizon

CORRIDORS = json.loads((Path(__file__).resolve().parent / "corridors.json").read_text())
TINY = Decimal("0.1")  # USDC: a tiny amount, to read the top of the market


def assets(code: str, usdc_issuer=None, token_issuer=None):
    usdc = Asset("USDC", usdc_issuer or CORRIDORS["usdc"]["issuer"])
    if token_issuer:
        return usdc, Asset(code, token_issuer)
    for c in CORRIDORS["corridors"]:
        if c["code"].upper() == code.upper():
            return usdc, Asset(c["code"], c["issuer"])
    raise SystemExit(f"unknown token {code}; known: {', '.join(c['code'] for c in CORRIDORS['corridors'])}")


FX_URL = "https://open.er-api.com/v6/latest/USD"


def outside_rate(code):
    """The outside USD rate for the token's currency, for context only. None if unavailable."""
    fiat = next((c["fiat"] for c in CORRIDORS["corridors"] if c["code"].upper() == code.upper()), None)
    if not fiat:
        return None
    try:
        import urllib.request
        req = urllib.request.Request(FX_URL, headers={"User-Agent": "fairfill/0.1"})
        with urllib.request.urlopen(req, timeout=15) as r:
            d = json.load(r)
        return {"fiat": fiat, "rate": str(d["rates"][fiat]), "updated": d.get("time_last_update_utc"), "source": FX_URL}
    except Exception:
        return None


def check(amount, code, tolerance=Decimal("0.02"), network="mainnet", horizon=None,
          usdc_issuer=None, token_issuer=None, with_safe_max=True, with_outside=True) -> dict:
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
    fx = outside_rate(code) if with_outside and network == "mainnet" and not token_issuer else None
    if fx and ref.rate:
        fx["market_vs_outside"] = str(ref.rate / Decimal(fx["rate"]) - 1)
    out["outside"] = fx
    if with_safe_max and v.status == "refuse":
        out["safe_now_usdc"] = str(safe_max(lambda x: h.best_route(usdc, token, x), amount, ref, tolerance))
    return out
