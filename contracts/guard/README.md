# B2E guard contract

`move_funds` moves savings from one Blend pool to another in one signed transaction and undoes the whole move if the new pool would pay less than the saver's minimum rate, or keep less cash free to withdraw than they asked for. No admin, no fees, no upgrade function, holds no funds.

| Error | Meaning |
| --- | --- |
| 1 `BadAmount` | amount not above zero, "everything" (`i128::MAX`), or a negative free-cash minimum |
| 2 `NotBlendPool` | a pool none of the trusted Blend factories deployed |
| 3 `PoolNotActive` | the new pool is on ice or frozen |
| 4 `RateBelowMin` | the new pool would pay less than `min_rate` |
| 5 `BadMinRate` | `min_rate` outside 0–1000% a year |
| 6 `LowFreeCash` | less than `min_free` would be free to withdraw |
| 7 `NothingToMove` | the withdrawal returned nothing |
| 8 `AmountChanged` | the withdrawal returned a different amount from the one signed |

```bash
rustup target add wasm32v1-none
cargo test --release                              # 13 tests, about 15 s after the first build
cargo build --release --target wasm32v1-none      # target/wasm32v1-none/release/b2e_guard.wasm
```

Tests run against Blend's contracts from `blend-contract-sdk` 2.25.0, byte-identical to mainnet (pool `a41fc53d…`), and one test (`test_mainnet`) runs on a copy of real mainnet ledger entries saved in `mainnet_snapshot.json` (ledger 66,138,438, 23 Dec 2026 just after 00:00 UTC). Not audited.
