"""The guard's rules. Pure functions: no network, so every rule is testable.

One rule sits at the core: a cash-out may not fill more than `tolerance` below
the market rate right now (what a tiny amount gets). Fairfill turns that rule into the path payment's
`destMin`, so the Stellar network itself refuses a worse fill, even if the
order book moves between the check and the signature.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal, ROUND_DOWN, ROUND_UP

STROOP = Decimal("0.0000001")  # Stellar amounts have 7 decimal places


def floor7(x: Decimal) -> Decimal:
    return x.quantize(STROOP, rounding=ROUND_DOWN)


def ceil7(x: Decimal) -> Decimal:
    return x.quantize(STROOP, rounding=ROUND_UP)


@dataclass(frozen=True)
class Route:
    send: Decimal          # USDC sent
    out: Decimal           # token received
    path: tuple = ()       # intermediate assets, e.g. ("XLM",)

    @property
    def rate(self) -> Decimal:
        return self.out / self.send


@dataclass(frozen=True)
class Reference:
    """The market rate the guard protects.

    rate None means unknown: the guard will not vouch. `block` set means the
    market itself looks wrong right now, so every amount is refused.
    """
    rate: Decimal | None
    why: str
    parts: dict = field(default_factory=dict)
    block: str | None = None


def market_reference(tiny_rate=None, recent_rate=None, recent_trades=0, recent_age_s=None,
                     drain_limit=Decimal("0.10"), min_trades=5, max_age_s=6 * 3600) -> Reference:
    """The market rate right now, and whether the market itself looks drained.

      * tiny_rate: what a tiny amount (0.1 USDC) gets through the best route
        now. This is the price at the top of the market, before your own
        amount moves it, and it is the reference the guard protects.
      * recent trades: the volume-weighted price of the latest trades. Used
        only as a cross-check, and only if fresh and numerous enough: if the
        top of the market sits more than `drain_limit` below it, the deep
        orders have probably just been taken, and Fairfill refuses everything
        until the book refills.
    """
    parts = {}
    usable_recent = (recent_rate is not None and recent_trades >= min_trades
                     and recent_age_s is not None and recent_age_s <= max_age_s)
    if recent_rate is not None:
        parts["recent"] = {"rate": str(recent_rate), "trades": recent_trades, "age_s": recent_age_s,
                           "used": usable_recent}
    if tiny_rate is None:
        return Reference(None, "no route even for a tiny amount", parts)
    tiny_rate = Decimal(tiny_rate)
    parts["tiny"] = {"rate": str(tiny_rate)}
    if usable_recent:
        drain = 1 - tiny_rate / Decimal(recent_rate)
        parts["drain"] = str(drain)
        if drain > drain_limit:
            return Reference(tiny_rate, "top of the market now", parts,
                             block=f"the market now pays {pct(drain)} less than its recent trades: "
                                   f"the book looks drained (limit {pct(drain_limit)})")
        return Reference(tiny_rate, "top of the market now, checked against recent trades", parts)
    return Reference(tiny_rate, "top of the market now (recent trades too old or too few to cross-check)", parts)


@dataclass(frozen=True)
class Verdict:
    status: str                  # "ok" | "refuse" | "no_route" | "unknown"
    reason: str
    amount: Decimal
    reference: Decimal | None = None
    route: Route | None = None
    shortfall: Decimal | None = None  # 0.05 = route pays 5% below the reference
    dest_min: Decimal | None = None   # only set for "ok": the floor to put in the path payment

    def as_dict(self) -> dict:
        r = self.route
        return {
            "status": self.status, "reason": self.reason, "amount_usdc": str(self.amount),
            "reference_rate": None if self.reference is None else str(self.reference),
            "route": None if r is None else {"out": str(r.out), "rate": str(r.rate), "path": list(r.path)},
            "shortfall": None if self.shortfall is None else str(self.shortfall),
            "dest_min": None if self.dest_min is None else str(self.dest_min),
        }


def floor_for(amount: Decimal, reference: Decimal, tolerance: Decimal) -> Decimal:
    """The least the network may deliver: amount x reference x (1 - tolerance), rounded up to a stroop."""
    return ceil7(Decimal(amount) * Decimal(reference) * (1 - Decimal(tolerance)))


def decide(amount, route: Route | None, ref: Reference, tolerance=Decimal("0.02")) -> Verdict:
    amount, tolerance = Decimal(amount), Decimal(tolerance)
    if amount <= 0:
        return Verdict("refuse", "amount must be above zero", amount)
    if not (Decimal(0) <= tolerance < 1):
        return Verdict("refuse", "tolerance must be between 0 and 1", amount)
    if ref.rate is None:
        return Verdict("unknown", f"no reference rate ({ref.why}); Fairfill will not vouch for this fill", amount, route=route)
    if ref.block:
        return Verdict("refuse", ref.block, amount, ref.rate, route)
    if route is None:
        return Verdict("no_route", "no route on the network for this amount", amount, ref.rate)
    shortfall = (1 - route.rate / ref.rate)
    floor = floor_for(amount, ref.rate, tolerance)
    if route.out < floor:
        return Verdict("refuse", f"best route pays {pct(shortfall)} below the market rate (limit {pct(tolerance)})",
                       amount, ref.rate, route, shortfall)
    return Verdict("ok", f"within {pct(tolerance)} of the market rate", amount, ref.rate, route, shortfall, floor)


def safe_max(quote, amount, ref: Reference, tolerance=Decimal("0.02"), steps=14) -> Decimal:
    """Largest amount up to `amount` that passes now. `quote(x)` returns a Route or None.

    Binary search assumes the rate falls as the amount grows, which holds for one
    order book; the answer is re-checked so a non-monotonic book can't fool it.
    """
    amount = Decimal(amount)
    if ref.rate is None:
        return Decimal(0)

    def passes(x):
        return decide(x, quote(x), ref, tolerance).status == "ok"

    if passes(amount):
        return amount
    lo, hi = Decimal(0), amount
    for _ in range(steps):
        mid = floor7((lo + hi) / 2)
        if mid <= lo:
            break
        if passes(mid):
            lo = mid
        else:
            hi = mid
    lo = lo.quantize(Decimal("0.01"), rounding=ROUND_DOWN)
    return lo if lo > 0 and passes(lo) else Decimal(0)


def pct(x: Decimal) -> str:
    return f"{(Decimal(x) * 100).quantize(Decimal('0.1'))}%"
