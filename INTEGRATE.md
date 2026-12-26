# Build on B2E

For wallets, savings apps, alert bots and dashboards that want to tell people when their Blend savings stopped earning, and offer the move.

**Before you start**

- Reading works on mainnet and testnet, with no API key and no account.
- **Moves work on testnet only.** The guard contract is not audited, so `buildMove("mainnet", …)` throws.
- B2E covers USDC on mainnet and XLM on testnet, in the pools listed in `NETWORKS`. Savings in any other pool are not found.
- No outside project uses B2E yet. This is version 0.1.0, and it may change.

## Install

B2E is not on npm. Clone it, then install the folder into your project (Node 22.12 or newer):

```bash
git clone https://github.com/phoenix-2203/back-to-earning
cd your-project
npm install --install-links ../back-to-earning/app
```

It is an ES module that also runs in the browser through a bundler. It has one dependency, `@stellar/stellar-sdk`.

## 1. Check an address

```js
import { check, pct, units } from "b2e";

const report = await check("mainnet", "GCIO5IMYLGWYBCASNSLKXSIMFXXEE2TC2BCAGWVSQFZLQ4DO2DONBW2I");

if (report.unread.length) console.log("could not read:", report.unread); // unknown, not empty
for (const p of report.positions) {
  if (!p.stopped) continue;
  console.log(`${units(p.amount)} USDC in ${p.pool.name} earns ${pct(p.rateNow)}% a year`);
  if (p.move) console.log(`${p.move.to.name} would pay ${pct(p.move.rateAfter)}%, counting this deposit`);
}
```

| Field of a position | Meaning |
| --- | --- |
| `pool` | `id`, `name` and `status` of the pool it is in |
| `amount` | tokens, 7 decimals, as a `BigInt` |
| `rateNow` | rate a year, 7 decimals, as a `BigInt` (`577000n` is 5.77%) |
| `stopped` | the pool is on ice or frozen, or pays under 0.05% a year |
| `settled` | nothing to do: the pool is active and paying, and no other watched pool would pay more |
| `collateral`, `hasLoan` | how it is held; with a loan, `move` is `null` and `why` says so |
| `move` | the best active pool: `to`, `rateAfter`, `freeAfter`, `lentAfter` (percent), `safetyFundUsd` and `safetyFundQueuedPct` (`null` when unknown), `yearlyDifference` |

`move` can point to a pool that pays less than the one the savings are in, so offer it only when `settled` is false and `rateAfter` is above `rateNow`.

## 2. Watch the pools

```js
import { watch } from "b2e";

for (const pool of await watch("mainnet")) {
  if (pool.flags.length) console.log(`${pool.name}: ${pool.flags.join(", ")}`);
}
```

The flags are `on ice`, `frozen`, `stopped paying`, `low free cash (under 5%)`, `safety fund leaving (…% queued)`, `no safety fund` and `could not read`. A pool with no flags is not a safe pool; it only has none of these warnings.

Not using JavaScript? The command line prints the same data as JSON, with large numbers as strings:

```bash
node cli.js check G... --json
node cli.js watch --json
```

## 3. Offer the move (testnet)

`buildMove` returns an unsigned transaction. Your wallet signs it, so B2E never sees a key.

```js
import { check, buildMove, sendSigned, explainError } from "b2e";

export async function moveSavings(address, sign) {   // sign(xdr) returns the signed xdr
  const report = await check("testnet", address);
  const p = report.positions.find((x) => x.stopped && x.move && x.move.rateAfter > x.rateNow);
  if (!p) return "nothing to move";

  const built = await buildMove("testnet", {
    address,
    oldPool: p.pool.id,
    newPool: p.move.to.id,
    amount: p.amount,
    fromCollateral: p.collateral,
    toCollateral: p.collateral,
    minRate: (p.move.rateAfter * 95n) / 100n,        // let the saver choose this
    minFree: p.amount,                               // enough free cash to leave again
  });
  if (built.refused) return explainError(built.error); // nothing was sent

  const sent = await sendSigned("testnet", await sign(built.xdr));
  return sent.status;                                // SUCCESS, FAILED (nothing moved) or TIMEOUT (unknown)
}
```

- **Show the saver** the new rate, both minimums and the risks before they sign.
- **`TIMEOUT` is not a refusal.** The transaction may still go through, so look its hash up before trying again.
- **For something to move on testnet,** `buildDeposit` makes an unsigned deposit into the demo pool on ice, the one with `demoOld` in `NETWORKS.testnet.pools`.

## Call the contract directly

Guard on testnet: `CBKC4FYGNDCYH3AB5C7YJX3MXNL6BF5EFN25OX2CEGNZIJDEC4SXL5Z5`. It holds no money and has no admin, no fee and no upgrade function.

```
move_funds(from, old_pool, new_pool, asset, amount, from_collateral, to_collateral, min_rate, min_free)
  -> (amount, rate, free)
rate(pool, asset) -> i128        free(pool, asset) -> i128        factories() -> Vec<Address>
```

`from` must authorise the call. The amount must be exact. Rates and amounts have 7 decimals. Each completed move emits an event with the topics `move`, `from`, `old_pool`, `new_pool` and the data `asset`, `amount`, `rate`, `free`. Error codes are in [the contract's README](contracts/guard/README.md). It has been called by accounts, not yet from another contract.

## Everything the package exports

| Name | What it is |
| --- | --- |
| `check(net, address)` | an address's savings, what they earn, and the best move |
| `watch(net)` | every watched pool, with `flags` |
| `flagsFor(pool)` | the warnings for one pool |
| `buildMove(net, options)` | the unsigned move; `{ refused, error }` when the network would refuse it |
| `buildDeposit(net, { address, pool, amount, collateral })` | an unsigned deposit into a Blend pool |
| `sendSigned(net, xdr)` | sends a signed transaction and waits: `{ hash, status }` |
| `explainError(text)`, `GUARD_ERRORS` | the contract's refusals in plain words |
| `supplyRate(cfg, data, bstopRate)`, `afterDeposit(data, amount)` | the rate maths, the same integer steps as the contract |
| `STOPPED` | the "stopped earning" line: 0.05% a year |
| `pct(rate)`, `units(amount)` | 7-decimal numbers to percent and tokens, for display |
| `NETWORKS` | pools, addresses and RPC for each network |

The RPC endpoints are public and shared. For a real product, set your own before the first call: `NETWORKS.mainnet.rpc = "https://…"`.

## A working example

[`app/examples/savings-alert.js`](app/examples/savings-alert.js) is a small alert bot that uses only the functions above:

```bash
cd app && npm ci
node examples/savings-alert.js GCIO5IMYLGWYBCASNSLKXSIMFXXEE2TC2BCAGWVSQFZLQ4DO2DONBW2I
```

`npm test` checks the example's messages, that every exported name is described on this page, and that the code here imports only names that exist.
