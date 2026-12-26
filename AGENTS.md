# Notes for coding agents

B2E checks Blend pool positions on Stellar and moves savings between Blend pools in one transaction through a Soroban guard contract. See README.md for what it does and its limits.

## Layout

- `contracts/guard/`: Soroban contract `b2e-guard` (Rust, soroban-sdk 25.0.1, blend-contract-sdk 2.25.0). Entry point `move_funds` in `src/lib.rs`; tests in `src/test_*.rs`; real mainnet ledger entries in `mainnet_snapshot.json`.
- `app/b2e.js`: shared library (ES module). Reads pools, positions, rates and the backstop over Stellar RPC; builds unsigned move transactions.
- `app/index.js`: the public functions other projects import as `b2e`, documented in `INTEGRATE.md`; `app/examples/savings-alert.js` uses only these. A test fails if an export is missing from the guide.
- `app/cli.js`: `check`, `watch`, `demo --testnet`.
- `app/page.js` (the app at `web/app/`) and `app/landing.js` (the landing page at `web/`), sharing `app/dial.js`; bundled by esbuild into `web/app.bundle.js` and `web/landing.bundle.js` (committed, so `web/` works as a static site).
- `app/verify.js`: read-only live checks of the README's claims.
- `docs/HOLDERS.md`: dated snapshot of the old pool's holders, with method.

## Commands

```bash
cd app && npm ci
npm test                      # 10 library tests, offline
npm run verify                # live checks: mainnet RPC, testnet RPC, Horizon; no keys
npm run verify -- --tests     # also library tests, contract tests and a wasm rebuild compared with the deployed hash
npm run build:web             # rebuild both bundles after editing app/page.js, landing.js, dial.js or b2e.js
cd ../contracts/guard && cargo test --release    # 13 tests
```

## Facts worth knowing

- Rates are 7-decimal fixed point (`10_000_000` = 100% a year). Token amounts are 7 decimals.
- The JS rate maths (`supplyRate` in `app/b2e.js`) and the Rust maths (`supply_rate` in `lib.rs`) are pinned to the same test values: `parity_vectors` in Rust and the vectors test in `app/test/b2e.test.js`. Change both together.
- `move_funds` needs an exact amount, because signed sub-invocation arguments must match at execution. `i128::MAX` is refused.
- `buildMove` adds headroom to simulated resources, since pool state can change between simulation and sending.
- Mainnet has no guard address (`NETWORKS.mainnet.guard = null`): moves on mainnet are deliberately off.
- Network access: Stellar RPC endpoints, Horizon testnet and friendbot. No API keys or secrets are used anywhere.
- Error codes of the guard are listed in `contracts/guard/README.md` and explained in plain words by `explainError` in `app/b2e.js`.
