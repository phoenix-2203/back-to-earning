from decimal import Decimal as D

import pytest

from fairfill.guard import Reference, Route, decide, floor_for, market_reference, safe_max

REF = Reference(D("1600"), "test")


def book(depth_at_rate):
    """A fake book: the first `depth` USDC fill at 1600, the rest at 800."""
    def quote(x):
        x = D(x)
        good = min(x, depth_at_rate)
        return Route(x, good * 1600 + (x - good) * 800)
    return quote


def test_ok_sets_dest_min_at_the_floor():
    v = decide(100, Route(D(100), D(159000)), REF, D("0.02"))
    assert v.status == "ok"
    assert v.dest_min == D("156800.0000000")
    assert v.dest_min <= v.route.out


def test_refuses_a_fill_below_the_floor():
    v = decide(100, Route(D(100), D(86971)), REF, D("0.02"))
    assert v.status == "refuse" and v.dest_min is None
    assert v.shortfall > D("0.45")


def test_exactly_at_the_floor_passes_and_one_stroop_below_refuses():
    floor = floor_for(D(100), D(1600), D("0.02"))
    assert decide(100, Route(D(100), floor), REF).status == "ok"
    assert decide(100, Route(D(100), floor - D("0.0000001")), REF).status == "refuse"


def test_unknown_reference_never_says_ok():
    v = decide(100, Route(D(100), D(160000)), Reference(None, "no data"))
    assert v.status == "unknown" and v.dest_min is None


def test_no_route():
    assert decide(100, None, REF).status == "no_route"


@pytest.mark.parametrize("amount,tol", [(0, "0.02"), (-5, "0.02"), (10, "1"), (10, "-0.1")])
def test_bad_inputs_refuse(amount, tol):
    assert decide(amount, Route(D(10), D(16000)), REF, D(tol)).status == "refuse"


def test_reference_uses_fresh_trades_and_small_route_taking_the_higher():
    r = market_reference(D("1611"), 20, 600, D("1460"))
    assert r.rate == D("1611")


def test_stale_or_thin_trades_are_ignored():
    assert market_reference(D("1611"), 20, 10 * 86400, D("1460")).rate == D("1460")
    assert market_reference(D("1611"), 2, 60, D("1460")).rate == D("1460")


def test_no_signal_is_unknown():
    assert market_reference(D("1611"), 20, 10 * 86400, None).rate is None


def test_dest_min_never_exceeds_what_the_route_delivers():
    for out in (D("156800"), D("157000"), D("170000")):
        v = decide(100, Route(D(100), out), REF)
        assert v.status == "ok" and v.dest_min <= out


def test_safe_max_finds_the_largest_amount_that_passes():
    q = book(D(40))
    best = safe_max(q, D(1000), REF, D("0.02"))
    assert decide(best, q(best), REF).status == "ok"
    assert decide(best + D("0.5"), q(best + D("0.5")), REF).status == "refuse"
    assert D(40) <= best < D(42)


def test_safe_max_returns_full_amount_when_it_passes():
    assert safe_max(book(D(5000)), D(1000), REF) == D(1000)


def test_safe_max_zero_when_unknown_or_nothing_passes():
    assert safe_max(book(D(40)), D(1000), Reference(None, "x")) == 0
    assert safe_max(lambda x: Route(D(x), D(x) * 100), D(1000), REF) == 0
