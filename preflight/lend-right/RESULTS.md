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

| testnet move, real signatures, 60 s between signing and sending | Blend's testnet v2 pool → "Testnet v2.1" pool (`CB3447…`) | [moved 499.9999997 XLM, one signature, 0.0024457 XLM of new interest left behind](https://stellar.expert/explorer/testnet/tx/22cd3c058f421afff990a5022592784b6a6fa72a953ed5c6f74e447d6d0cf50a); [refused on-chain, error 4, old position untouched](https://stellar.expert/explorer/testnet/tx/1a5cb2e42fa7e2be38f0816245396ae9bd717c99692eadf6f53af6e5c248a6b7) |

Correction: an earlier version of this file said testnet has a single Blend v2 pool. It has at least two; "Testnet v2.1" (`CB3447…`) is listed in Freighter's code and runs the same pool code (`a41fc53d…`).

## What the live tests changed

1. **Exact amounts only.** A wallet signs exact numbers, and a position keeps earning between signing and sending. `move_funds` now takes an exact amount, refuses `i128::MAX`, and fails with `AmountChanged` if the withdrawal returns anything else. The day's interest stays in the old pool as a small leftover (test A3).
2. **Resource headroom.** The first testnet move ([`f9a716a9…`](https://stellar.expert/explorer/testnet/tx/f9a716a9e730efc33089dd9a43fd955d8d28f22a94dd479487d89faf1f5e04a8)) failed because it wrote 1,980 bytes against 1,952 reserved by simulation a minute earlier; nothing moved. The client now adds 20% to reserved resources.
3. **Same kind of position.** Blend's own deposit form supplies as collateral (`LendAnvil.tsx` line 109), and its "supplied positions" list adds supply and collateral together. `move_funds` keeps the old kind by default (`to_collateral`). Both earn the pool's supply rate; collateral can also back a loan.

Not tested: signing from a real wallet app (the testnet signatures above were made with a script holding a testnet key).

## Closest rivals

| Rival | What it does | Checked |
| --- | --- | --- |
| Blend's app | Shows an "on-ice" banner; no button to move between pools | code read |
| DeFindex | Moves its own vault's money ($15.1M out of the old pool in 7 days) | on-chain |
| SWITCH (Full Orbit) | Moves a Blend **loan** (debt and collateral) between pools in one signature, with a flash loan | README read |
| Seidar | "DeFi position manager on Stellar (Blend, XOXNO, Peridot)", [github.com/seidar-hq/seidar](https://github.com/seidar-hq/seidar); reported to build moves into XOXNO | repo exists, 249 commits, no README; code not read |
| XOXNO | Reported to take in positions from the old Fixed V2 pool into XOXNO | not confirmed from public pages |
| Portage (Full Orbit) | Reported to shift collateral and one debt from Blend's v2 test pool to v2.1 | not found; a different project named Portage is a bridge |
| Mercury, BlendSentinel (Full Orbit) | Grade lending pools; Mercury grades a frozen pool D | README read |

No public project found moves plain savings with no loan from the old Blend pool to the new one with one signature. Hidden Full Orbit entries may exist.

```bash
cd guard
cargo test --release -- --nocapture
```
