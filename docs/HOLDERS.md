# Who still has savings in the old pool

A snapshot of the Blend v2 Fixed pool (`CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD`), taken on 23 December 2026 at about 00:00 UTC (mainnet ledger about 66,138,400). The pool is on ice and its USDC savings earn about 0.0005% a year.

These figures will drift as people move out. `npm run verify` re-reads the pool's current total, the example account and the vault contract's share. It does not redo this count, because that needs a full listing of the pool's records (see "Method").

## Figures

| | Records | Holding USDC | USDC held |
| --- | ---: | ---: | ---: |
| Accounts (G… addresses) | 35,641 | 6,937 | $4,027,300 |
| Contracts (C… addresses) | 147 | 34 | $5,389,190 |
| Whole pool, read from the pool contract | | | $9,417,491 |

- **1,281 accounts held more than $50**, together $3,999,583. The median was $250. 497 held more than $500, and 83 more than $5,000.
- Of those 1,281, 1,276 held it as collateral, which is how Blend's own app deposits. 14 had an open loan, so B2E leaves them alone. 12 had deposited USDC in the 7 days before.
- In those 7 days (15 to 22 December), 45 accounts made 145 USDC deposits into this pool. The largest single deposit was $7,487.
- One contract, a savings-vault strategy (`CDB2WMKQQNVZMEBY7Q7GZ5C7E7IAFSNMZ7GGVD6WKTCEWK7XOIAVZSAP`), held $5,382,026: almost all of the contracts' share. Its owner can move it; B2E is not built for it.

"Accounts" means Stellar addresses. One person can have several, and some may belong to services, so these are not counts of people.

## Method

1. Listed all 41,613 storage keys of the pool contract through the stellar.expert API. This ran in a browser on stellar.expert, because the API refuses requests from scripts outside it.
2. Read every one of the 35,788 `Positions(address)` entries live from mainnet RPC with `getLedgerEntries`. None were missing and none failed.
3. USDC per position = (supply + collateral b-tokens) × b-rate 1,163,397,143,375 / 10¹², the USDC reserve's rate at that ledger.
4. Deposits came from the pool's `supply` and `supply_collateral` events over the 7 days that RPC keeps, paged in windows of 9,000 ledgers.

The full per-address results are in `preflight/lend-right/holders-2026-12-23.json` on the `preflight/lend-right` branch.
