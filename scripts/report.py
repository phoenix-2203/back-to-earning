#!/usr/bin/env python3
"""Summarise the recorder's snapshots into docs/findings.md.

Reads every snapshots/*.jsonl from the `data` branch (fetched with git), so the
numbers in the README can be rebuilt by anyone:  python3 scripts/report.py
"""
import json
import statistics
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def snapshots():
    subprocess.run(["git", "-C", str(ROOT), "fetch", "-q", "origin", "data"], check=True)
    names = subprocess.run(["git", "-C", str(ROOT), "ls-tree", "--name-only", "FETCH_HEAD", "snapshots/"],
                           check=True, capture_output=True, text=True).stdout.split()
    for n in sorted(names):
        text = subprocess.run(["git", "-C", str(ROOT), "show", f"FETCH_HEAD:{n}"],
                              check=True, capture_output=True, text=True).stdout
        for line in text.splitlines():
            if line.strip():
                yield json.loads(line)


def main():
    snaps = list(snapshots())
    if not snaps:
        sys.exit("no snapshots yet")
    first, last = snaps[0]["taken_at"], snaps[-1]["taken_at"]
    out = [f"# Findings from the recorder", "",
           f"{len(snaps)} hourly snapshots of Stellar mainnet, {first} to {last}. "
           "Built by `python3 scripts/report.py` from the `data` branch.", "",
           "## Largest cash-out that stays within 2% of the market rate", "",
           "| Token | Hours measured | Median | Lowest | Highest | Hours under $10 | Hours the book looked drained |",
           "| --- | --- | --- | --- | --- | --- | --- |"]
    codes = [c["code"] for c in snaps[-1]["corridors"]]
    for code in codes:
        safe, drained = [], 0
        for s in snaps:
            for c in s["corridors"]:
                g = c.get("guard_2pct") if c["code"] == code else None
                if g and g.get("status") == "ok":
                    safe.append(Decimal(g["safe_usdc"]))
                    drained += bool(g.get("block"))
        if not safe:
            out.append(f"| {code} | 0 | - | - | - | - | - |")
            continue
        med = statistics.median(safe)
        out.append(f"| {code} | {len(safe)} | ${med:,.2f} | ${min(safe):,.2f} | ${max(safe):,.2f} | "
                   f"{sum(x < 10 for x in safe)} | {drained} |")
    out += ["", "## What 100 USDC would have got, compared with 0.1 USDC", "",
            "| Token | Hours | Median loss vs. the top of the market | Worst hour |", "| --- | --- | --- | --- |"]
    for code in codes:
        losses = []
        for s in snaps:
            for c in s["corridors"]:
                if c["code"] != code:
                    continue
                r = {x["amount_usdc"]: x for x in c["routes"] if x.get("status") == "ok"}
                if "0.1" in r and "100" in r:
                    losses.append(1 - r["100"]["per_usdc"] / r["0.1"]["per_usdc"])
        if losses:
            out.append(f"| {code} | {len(losses)} | {statistics.median(losses):.1%} | {max(losses):.1%} |")
        else:
            out.append(f"| {code} | 0 | - | - |")
    out += ["", "Hours are counted from snapshots that hold the field; earlier snapshots used an older recorder.", ""]
    (ROOT / "docs").mkdir(exist_ok=True)
    (ROOT / "docs" / "findings.md").write_text("\n".join(out))
    print("\n".join(out))


if __name__ == "__main__":
    main()
