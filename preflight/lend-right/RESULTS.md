# Pre-flight: "Your savings stopped earning. See it, and move them safely."

Throwaway research code, kept off `main`. Nothing here is part of the Fairfill submission. Read 22–23 Dec 2026 (UTC).

## Who holds the USDC in the old Blend v2 Fixed pool (`CAJJZS…`)

| | Records | Holding USDC | USDC held |
| --- | --- | --- | --- |
| Normal accounts (G…) | 35,641 | 6,937 | $4,027,300 |
| Contracts (C…) | 147 | 34 | $5,389,190 |
| of which DeFindex's USDC strategy | | | $5,382,026 |
| **Pool total, read from the pool contract** | | | **$9,417,491** |

- Normal accounts holding more than $50: **1,281** (together $3,999,583; median $250; 497 above $500; 83 above $5,000).
- Of those 1,281: 1,276 hold it as collateral; 14 have an open loan and cannot simply withdraw; 12 deposited USDC in the last 7 days.
- In the last 7 days, 45 normal accounts deposited USDC into this pool (145 deposits, largest $7,487).
- The pool's USDC supply rate is 0.00%: 0.2% of it is lent out, and status 3 ("on ice") blocks new borrowing (`pool/src/pool/pool.rs` line 77 in blend-contracts-v2).
- Method and raw counts: [`holders-2026-12-23.json`](holders-2026-12-23.json).

## One signature: withdraw, deposit, undo if the result is poor

`guard/` is a Soroban contract with `move_funds`: withdraw from one Blend pool, deposit the exact amount received into another, and undo everything unless the new pool then pays at least `min_rate` and keeps at least `min_free` free to withdraw. Both pools must come from a Blend factory, and the new pool must be active.

| Test | Against | Result |
| --- | --- | --- |
| 17 unit tests: deposit guard (P1–P8), flaw hunt (150 random states), move (M1–M8) | Blend contracts byte-identical to mainnet (`blend-contract-sdk` 2.25.0, pool wasm `a41fc53d…`) | pass |
| `test_mainnet` | a copy of real mainnet ledger entries at ledger 66,138,438 ([`guard/mainnet_snapshot.json`](guard/mainnet_snapshot.json)): both real pools, both real factories, the real USDC contract, a real depositor | pass: a 50% rate demand was refused and undone; a free-cash demand was refused and undone; then $7,601.40 moved with one authorisation, new rate 6.523%, $1,417,438 free afterwards |
| testnet deposit guard | Blend's TestnetV2 pool | [accepted, one signature](https://stellar.expert/explorer/testnet/tx/27af327761ed01a2e9df46c99988052c0f4471049f150ba63cff8af97126df34); [refused on-chain, error 4](https://stellar.expert/explorer/testnet/tx/6b11bfc8709d4908eedb1dcee473c1ed7f7eafd98ecf2760f34d48cee892ac9b) |

Not tested: `move_funds` on a live network (testnet has a single Blend v2 pool), and signing from a real wallet app.

```bash
cd guard
cargo test --release -- --nocapture
```
