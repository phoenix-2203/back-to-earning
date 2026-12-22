# Fairfill

**Know what your USDC will really fetch before you cash it out on Stellar, and let the network refuse anything worse.**

```text
$ fairfill check 100 NGNC                          # Stellar mainnet, 22 Dec 2026, 21:48 UTC

  Market rate   1,577.22 NGNC per USDC  (top of the market now, checked against recent trades)
  Best route    867.43 per USDC  via USDC -> XLM -> NGNC
  You'd get     86,742.51 NGNC
  Below market  45.0%  (limit 2.0%)
  Verdict       REFUSE: best route pays 45.0% below the market rate (limit 2.0%)
  Safe now      up to 2.15 USDC; wait for the book to refill, or use the anchor
```

Wallets and agents that turn USDC into a local-currency token on Stellar (naira, pesos, soles, reais) usually show one quoted rate. That rate holds for a small amount. At 100 USDC, the best route on mainnet paid 45% less per dollar than a tiny amount did. Fairfill measures the route at **your exact amount**, compares it with the top of the market, and either refuses or hands back the payment with a floor (`destMin`). Stellar itself then rejects any fill below that floor, even if the market moves between the check and the signature.

| | |
| --- | --- |
| **Try it** | `pip install -e '.[tx,test]'` then `fairfill check 100 NGNC` (read-only, no wallet, no key) |
| **Check every claim** | `python3 scripts/verify.py`: tests, every testnet hash re-read from Horizon, one live mainnet check |
| **Testnet proof** | Stellar refusing a guarded payment after the book was drained: [`cf2df062…`](https://stellar.expert/explorer/testnet/tx/cf2df06280801a68fef9324097251a65cd87e725428a8c49b38b2d83a008038c) ([all steps](#the-refusal-on-testnet)) |
| **Mainnet data** | an hourly recorder, running since 22 Dec 2026 21:34 UTC, on the [`data`](../../tree/data) branch |
| **For agents** | an MCP server with `fairfill_check` and `fairfill_build`; it never touches a key |
| **Built for** | Stellar Hacks: Full Orbit (DoraHacks, December 2026) |
| **Builder** | ph0enix ([@phoenix-2203](https://github.com/phoenix-2203)) |

Jump to: [the rule](#the-one-rule) · [testnet refusal](#the-refusal-on-testnet) · [what the recorder measures](#what-the-recorder-measures) · [agents](#for-ai-agents) · [limits](#honest-limits) · [run it](#run-it)

## The one rule

A cash-out may not fill more than your tolerance (2% by default) below **the top of the market right now**, which is what 0.1 USDC gets through the best route.

```mermaid
sequenceDiagram
    participant W as Wallet or agent
    participant F as Fairfill
    participant H as Horizon (read-only)
    participant S as Stellar network
    W->>F: check 100 USDC -> NGNC
    F->>H: best route for 0.1 USDC (top of the market)
    F->>H: best route for exactly 100 USDC
    F->>H: last 20 trades (cross-check)
    alt within 2% and the market is not drained
        F-->>W: PASS + floor = 100 x market x 0.98
        W->>S: path payment, destMin = floor (signed by the wallet)
        S-->>W: fills, or fails with op_under_dest_min if the market moved
    else too far below the market
        F-->>W: REFUSE + the largest amount that passes now
    else no route or no market signal
        F-->>W: UNKNOWN: Fairfill will not vouch
    end
```

Three details matter:

- **The floor is enforced by Stellar, not by Fairfill.** Path payments carry a minimum the recipient must get. Fairfill only sets it, so a payment that fills below it fails on-chain and the sender keeps the USDC. Code: [`fairfill/guard.py`](fairfill/guard.py) (`floor_for`, `decide`).
- **A drained market is refused outright.** If the top of the market has fallen more than 10% below the last 20 trades (when those are fresh and numerous enough), the deep orders were probably just taken or pulled, and every amount is refused until the book refills.
- **Unknown is not a pass.** With no route even for 0.1 USDC, Fairfill says UNKNOWN and builds nothing.

When it refuses, it says how much would pass now (`safe_max`, a checked binary search), so the user can send part now and the rest later, or use the token's anchor withdrawal instead.

## The refusal on testnet

[`scripts/testnet_proof.py`](scripts/testnet_proof.py) creates fresh accounts and two **test tokens issued by the script** (labelled USDC and NGNC; not the real assets). It places a book shaped like the mainnet NGNC market and plays out a quote that goes stale before the signature lands. Run on 22 Dec 2026, recorded in [`evidence/testnet-proof.json`](evidence/testnet-proof.json):

| Step | What happened | Transaction |
| --- | --- | --- |
| Setup | A maker wants 150 USDC at 1,575 NGNC, 60 at 1,500, 1,000 at 800 | [`08c79e44…`](https://stellar.expert/explorer/testnet/tx/08c79e447ea817fdb4f6757a6564853bf1719fc660e0854bf67f154b0364bcb1) |
| 1 | Fairfill checks 100 USDC: **PASS**, route 157,500 NGNC, floor 154,350 | (read-only) |
| 2 | Another trader takes the deep order (200 USDC) before the payment lands | [`759f53a6…`](https://stellar.expert/explorer/testnet/tx/759f53a6d4b82f62dc77ee2660da30dbd2b8e80f8d7609b5f844c078e27a1d21) |
| 3 | The guarded payment arrives. **Stellar refuses it: `op_under_dest_min`.** Its 1,000 USDC balance is unchanged | [`cf2df062…`](https://stellar.expert/explorer/testnet/tx/cf2df06280801a68fef9324097251a65cd87e725428a8c49b38b2d83a008038c) |
| 4 | An unguarded wallet sends the same 100 USDC with no floor: it gets 83,500 NGNC, 835 per USDC instead of 1,575 (47% less) | [`a00e296d…`](https://stellar.expert/explorer/testnet/tx/a00e296d6c23639a23c1d2e5cf311a8e736ebce506fdc11d2ec5f7d1a70a52c2) |
| 5 | Fairfill checks again: **REFUSE**: "the market now pays 39.3% less than its recent trades: the book looks drained" | (read-only) |
| 6 | The maker refills; Fairfill passes, and the guarded payment fills at 157,500 NGNC | [`ae1d4dd9…`](https://stellar.expert/explorer/testnet/tx/ae1d4dd966f584c3ab62233efc0353bfe815d6caf5f46109502e852c5cc9e4af), [`7499c140…`](https://stellar.expert/explorer/testnet/tx/7499c1402e0926d417fe7dfca98f376c462d544b1753e08ad88d9b1fe144eb4b) |

Every row is re-checked from Horizon by `python3 scripts/verify.py`, including the failure code of step 3.

## What the recorder measures

Every hour a GitHub Action ([`.github/workflows/record.yml`](.github/workflows/record.yml)) runs [`scripts/record.py`](scripts/record.py) against Stellar mainnet, read-only, and appends one snapshot to the [`data`](../../tree/data) branch. For each token below it records the best route at 0.1, 1, 10, 100 and 1,000 USDC, the last 20 trades, an outside exchange rate for context, and the largest amount that passes the 2% guard.

| Token | Issuer (checked against its home domain) |
| --- | --- |
| NGNC (Nigerian naira) | [`GASBV6W7…`](https://stellar.expert/explorer/public/asset/NGNC-GASBV6W7GGED66MXEVC7YZHTWWYMSVYEY35USF2HJZBLABLYIFQGXZY6), ngnc.online |
| ARS (Argentine peso) | [`GCYE7C77…`](https://stellar.expert/explorer/public/asset/ARS-GCYE7C77EB5AWAA25R5XMWNI2EDOKTTFTTPZKM2SR5DI4B4WFD52DARS), api.anclap.com |
| PEN (Peruvian sol) | [`GA4TDPNU…`](https://stellar.expert/explorer/public/asset/PEN-GA4TDPNUCZPTOHB3TKUYMDCRVATXKEADH7ZEYEBWJKQKE2UBFCYNBPEN), api.anclap.com |
| BRL (Brazilian real) | [`GDVKY2GU…`](https://stellar.expert/explorer/public/asset/BRL-GDVKY2GU2DRXWTBEYJJWSFXIGBZV6AZNBVVSUHEPZI54LIS6BA7DVVSP), ntokens.com |

`python3 scripts/report.py` rebuilds the summary from the data branch. The findings table will go here once there are enough hours to say something.

## For AI agents

```bash
python3 -m fairfill.mcp      # MCP server over stdio
```

| Tool | Does |
| --- | --- |
| `fairfill_check` | amount, token, tolerance → PASS with floor, REFUSE with reason and safe amount, or UNKNOWN |
| `fairfill_build` | the same check, then an **unsigned** path payment XDR with the floor as `destMin`; refuses to build if the check does not pass |

Neither tool asks for or accepts a secret key. Signing stays with the user's wallet or the Stellar CLI keystore (`stellar tx sign --sign-with-key <alias>`).

## Honest limits

- **Classic path payments only.** Soroban contracts can't call the classic DEX, so the guard lives in the payment's `destMin` rather than in a contract.
- **The reference is the market's own top.** If every order in a market is bad, the top is bad too. The drained-market check catches a sudden drop against recent trades, not a market that has been bad for hours. The outside exchange rate is recorded for context but not enforced: on 22 Dec, NGNC on Stellar traded about 14% above the outside naira rate, so enforcing it would refuse fair fills.
- **Splitting.** "Safe now" suggests sending part now. Sending the rest at once through the same book gets the same bad price; it helps only after the book refills.
- **Anchors.** Fairfill does not perform anchor (SEP-24) withdrawals. It points to them as the alternative for large amounts.
- **Four tokens** are configured. Others work with `--token-issuer`.
- **Testnet proof uses test tokens** issued by the proof script. Mainnet is read-only here: Fairfill has not sent a mainnet payment.

## Run it

Python 3.10 or newer.

```bash
git clone https://github.com/phoenix-2203/fairfill && cd fairfill
pip install -e '.[tx,test]'              # stellar-sdk (to build transactions) and pytest

fairfill check 100 NGNC                  # live mainnet verdict
fairfill check 100 BRL --tolerance 5     # accept up to 5% below market
fairfill check 100 NGNC --json           # for scripts and agents
fairfill build 1 NGNC --from G...        # unsigned XDR, destMin = floor
python3 scripts/verify.py                # re-check every claim in this README
python3 scripts/testnet_proof.py         # replay the refusal with fresh testnet accounts
```

`check` exits 0 on PASS and 2 otherwise, so a script can stop on a refusal.

```text
fairfill/guard.py    the rules: reference, verdict, floor, safe amount (no network)
fairfill/horizon.py  read-only Horizon calls
fairfill/check.py    one live check
fairfill/cli.py      fairfill check | build
fairfill/mcp.py      MCP server for agents
scripts/             recorder, report, testnet proof, verify
tests/               21 tests
```

## Licence

[MIT](LICENSE), © 2026 ph0enix.
