# Fairfill

**A cash-out guard for Stellar.** Before a wallet or AI agent turns USDC into a local-currency token on Stellar, Fairfill measures every route at the exact amount, compares it with a reference rate, and sets the swap's minimum so the network itself refuses a bad fill.

Work in progress for Stellar Hacks: Full Orbit (December 2026).

## What runs today

An hourly recorder ([`scripts/record.py`](scripts/record.py), [workflow](.github/workflows/record.yml)) reads Stellar mainnet through Horizon and stores one snapshot per hour on the [`data`](../../tree/data) branch: for NGNC, ARS, PEN and BRL, what 10, 100 and 1,000 USDC would return through the best route Horizon finds, next to the recent trade price and an outside exchange rate. It is read-only and uses no keys.

```bash
python3 scripts/record.py   # one snapshot, printed as JSON
```

## Licence

[MIT](LICENSE), © 2026 ph0enix.
