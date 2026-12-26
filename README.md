# B2E: Back to Earning

**Your savings stopped earning. See it, and move them safely.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screens/check-dark.png">
  <img src="docs/screens/check-light.png" alt="A real mainnet account checked by B2E: 7,601.40 USDC in the Blend v2 Fixed pool, on ice, earning 0.0006% a year; an active pool would pay about 6.5%, with the lent-out share, free cash, safety fund and the two manual steps shown">
</picture>

That is a real mainnet account, read live on 23 December 2026. Its 7,601.40 USDC sits as collateral in a Blend pool that was put on ice. It earned about 0.0006% a year. An active Blend pool was paying about 6.5% that day.

B2E finds savings like these, shows the rate now, the rate after a move and the risks, and moves them in **one signature**. If the new pool would pay less than the lowest rate you set, or keep less cash free to withdraw than you asked for, the whole transaction is undone and nothing leaves the old pool.

**The landing page** reads the pools live: a rate dial, the old pool draining since 23 December, the 1,281 accounts drawn as frozen dots, and a replay of the accepted and refused testnet moves.

**Try it in a minute:** open **[back-to-earning.vercel.app](https://back-to-earning.vercel.app/)** and press *a real account on ice*, or go straight to [the app](https://back-to-earning.vercel.app/app/). No wallet is needed to check, and [the testnet story](https://back-to-earning.vercel.app/app/?story=ok) runs with a throwaway key. To run it yourself: `cd app && npm ci && npm run web`, then open http://localhost:8080.

| | |
| --- | --- |
| Built for | Stellar Hacks: Full Orbit (December 2026) |
| Demo video | [2:54 on YouTube](https://youtu.be/2-yl-ZT5ld0) |
| Live page | [back-to-earning.vercel.app](https://back-to-earning.vercel.app/) (landing) and [/app](https://back-to-earning.vercel.app/app/) (the checker) |
| Check | Any address, mainnet or testnet, no wallet |
| Move | Testnet only, through the guard contract [`CBKC4F…L5Z5`](https://stellar.expert/explorer/testnet/contract/CBKC4FYGNDCYH3AB5C7YJX3MXNL6BF5EFN25OX2CEGNZIJDEC4SXL5Z5) |
| Proof | `npm run verify` re-checks the claims below from live sources: 20 checks with `-- --tests` |
| Tests | 13 contract tests (one on real mainnet state), 10 library tests |
| Build on it | [INTEGRATE.md](INTEGRATE.md): check an address, watch pools or offer the move from your own app |
| Builder | ph0enix ([phoenix-2203](https://github.com/phoenix-2203)) |

Jump to: [the problem](#the-problem) · [one move, step by step](#one-move-step-by-step) · [other ways to do this](#other-ways-to-do-this) · [proof](#proof) · [limits](#limits) · [how to run](#how-to-run) · [build on it](INTEGRATE.md)

## The problem

Blend lending pools can be put **on ice** or **frozen**. A pool on ice stops new loans; with no borrowers, savers earn almost nothing. Blend's own app shows a banner, but the money stays where it is until the saver notices, withdraws and deposits again somewhere else.

One such pool is the Blend v2 Fixed pool (`CAJJZS…BXBD`). A full read of it on 23 December 2026 at 00:00 UTC ([method and figures](docs/HOLDERS.md)) found:

- **$9,417,491** of USDC still in it, earning about 0.0005% a year;
- **1,281 accounts holding more than $50** each, $3,999,583 together, median $250;
- 1,276 of them holding it as collateral (how Blend's app deposits); 14 with an open loan;
- 45 accounts still *depositing* USDC into it in the 7 days before.

"Accounts" are Stellar addresses, not people: one person can have several. Most of the rest of the pool belongs to one savings-vault contract, which its owner can move.

**What if they all moved?** The rate a saver sees counts their own deposit, and so does B2E's check. Moved together into the best active pool, those 1,281 accounts' $4M would pull its rate from 6.23% to about 2.28%. Between them they would still earn about $91,000 a year more than in the pool on ice. (Rates read on 24 December 2026 at 17:15 UTC; they change.) The [landing page](https://back-to-earning.vercel.app/) works this out live from the pools' current state, with the same rate maths as Blend's contract.

## One move, step by step

```mermaid
sequenceDiagram
    participant S as Saver
    participant G as B2E guard
    participant O as Old pool (on ice)
    participant N as New pool (active)
    S->>G: move_funds(amount, lowest rate, least free cash), one signature
    G->>G: both pools come from Blend's factories? new pool active?
    G->>O: withdraw exactly the signed amount
    O-->>S: USDC back to the saver
    G->>N: deposit it, as collateral if it was collateral
    G->>N: read the rate and the free cash now
    alt rate and free cash meet the saver's minimums
        G-->>S: done: event "move" with amount, rate, free cash
    else either is worse
        G-->>S: error 4 or 6: the whole transaction is undone, nothing moved
    end
```

1. **Find.** [`app/b2e.js`](app/b2e.js) reads each Blend pool B2E knows about and the address's position in each: amount, collateral or plain supply, and whether it has a loan.
2. **Compare.** It works out the new pool's rate *after* your own deposit lands, with the same integer steps as Blend's contract. The JavaScript and Rust versions are tied together by shared test values (`parity_vectors`).
3. **Move.** [`contracts/guard`](contracts/guard) withdraws and deposits in one transaction, then checks the rate and free cash against your minimums. It holds no money, has no admin, charges no fee and cannot be upgraded.

Money never passes through the guard: the withdrawal goes to the saver and the deposit comes from the saver, all under one signature that covers the exact amount.

**Collateral or plain supply?** Both earn the same rate. Collateral can back a loan; plain supply cannot. B2E keeps a position as collateral unless you choose otherwise, and it leaves accounts with an open loan alone.

## What it checks for

The page and `node cli.js watch` flag any pool B2E watches that is:

- on ice or frozen;
- paying under 0.05% a year (*stopped paying*);
- keeping under 5% of its savings free to withdraw (*low free cash*);
- losing its safety fund: 30% or more queued to leave, the level at which Blend itself puts a pool on ice;
- without a safety fund at all.

The safety fund is shown in dollars from Blend's backstop, or as *unknown* when it can't be read.

![The pools B2E watches on mainnet, with status, rate, savings, share lent out, free cash, safety fund and flags](docs/screens/pools.png)

## Other ways to do this

| Approach | What it does | How B2E differs |
| --- | --- | --- |
| Withdraw, then deposit by hand | The lending app warns that a pool is on ice; you take the money out and put it in elsewhere | One signature instead of two steps, with a minimum rate and free cash you set; it also finds savings you may have forgotten |
| Savings vaults | You hand your money to a vault that spreads and rebalances it | Your savings stay in your own name in a Blend pool, and the check is on the rate you get |
| Loan movers | Move a loan between pools, often with a flash loan | Built for borrowers; B2E is for savers with no loan |
| Moving to a different lending app | Leave Blend for another protocol | B2E stays inside Blend and only moves between pools from Blend's own factories |
| Protected withdrawals | A withdrawal you sign in advance that only goes through above a payout you set, for pools short of cash | Gets money out of a pool that has run dry; B2E finds money in a pool that has cash but stopped paying, and puts it back to work |
| Pool health dashboards | Grade pools and show their health | They look; B2E looks, then moves only if your minimums hold |

## Proof

| Claim | Proof |
| --- | --- |
| The guard on testnet is the build in this repo | [`CBKC4F…L5Z5`](https://stellar.expert/explorer/testnet/contract/CBKC4FYGNDCYH3AB5C7YJX3MXNL6BF5EFN25OX2CEGNZIJDEC4SXL5Z5); `npm run verify -- --tests` rebuilds it and compares the bytes (sha256 `ce37afac…fc5e`) |
| A move signed, then sent 60 seconds later, was accepted | [`ceef4a…0293`](https://stellar.expert/explorer/testnet/tx/ceef4ab01f775e88c93581160c823f0a39c0bbb2a0d3be941408427db00b0293) |
| Savings in a pool on ice, moved with a minimum of 95% of the shown rate: accepted | [`0887c8…0ee0`](https://stellar.expert/explorer/testnet/tx/0887c8135f1aa6422939c46b41597569c2d987627feb68162f0957e282453ee0) |
| A move signed by hand in the Varial wallet, in the live app (the builder's own testnet account, 26 December): accepted, 100 XLM from 0% to 182.22% | [`0fd82f…2cd1`](https://stellar.expert/explorer/testnet/tx/0fd82fdf0ca371b587712c487b1d2a32ded91a85852d51fe4bceae52fe792cd1) |
| The same as the move out of the pool on ice, asking for 1000% a year: refused, nothing moved | [`833734…dddd`](https://stellar.expert/explorer/testnet/tx/8337346148de48d47fd7db40396502aacff376c0ffd02ddaaa8fd6e5432afddd) |
| A testnet pool on ice to recreate the mainnet case, made with Blend's own factory | [`CDHOZQ…GTTJ`](https://stellar.expert/explorer/testnet/contract/CDHOZQY4V4PF5J7IVLQ6OODBWUDCKHQOKWSG35EQKID4QXP7IWRFGTTJ), made by [`app/demo-pool.js`](app/demo-pool.js) |
| The move works on real mainnet state: 7,601.40 USDC moved, collateral kept | [`test_mainnet.rs`](contracts/guard/src/test_mainnet.rs), on 18 real ledger entries saved at ledger 66,138,438 |
| Blend's contracts in the tests are the ones on mainnet | `blend-contract-sdk` 2.25.0, whose pool wasm is byte-identical to mainnet's (`a41fc53d…`) |
| The rate maths matches Blend's | `formula_matches_mainnet_example` and 150 random pool states in [`test_rate.rs`](contracts/guard/src/test_rate.rs) |
| Who still has savings in the old pool | [docs/HOLDERS.md](docs/HOLDERS.md), a dated snapshot with its method |

All testnet transactions are also read from Horizon by `npm run verify`, because testnet RPC keeps them for about a week only.

## Limits

- **The rate changes.** Every rate is today's, read from the network when you ask. It moves as people borrow and repay.
- **No pool is safe.** B2E shows the risks it can see; it never calls a pool safe.
- **The guard contract is not audited.**
- **Mainnet moves are off.** The guard is deployed on testnet only. On mainnet, B2E checks and links the two manual steps in Blend's app (withdraw, then deposit), which have no minimum-rate check.
- **The testnet pool on ice is a demo.** Blend's testnet has no pool on ice, so ph0enix made one with Blend's own testnet factory and put it on ice as its admin ([`app/demo-pool.js`](app/demo-pool.js)). Testnet rates are artificial (about 180% a year), so the testnet story proves the move and the refusal work; the real gap is the mainnet one.
- **USDC only on mainnet; XLM on testnet,** because Blend's testnet USDC is not freely available.
- **Five mainnet pools are watched,** listed in [`app/b2e.js`](app/b2e.js). A pool not on that list is not found.
- **A little dust can stay behind.** The move signs an exact amount; interest earned between the check and the send stays in the old pool (about 0.0002 XLM in the testnet moves).

## What's next

Not built yet, in this order:

1. An outside audit of the guard contract, then a mainnet deployment with a small cap.
2. Alerts, so a saver hears about it when a pool stops paying. Today you can bookmark the check for your address.
3. More assets than USDC, and pools found from Blend's factories instead of a fixed list.

## How to run

Needs Node 22.12 or newer (the Stellar SDK requires it).

```bash
cd app
npm ci
npm run web                     # landing on http://localhost:8080, the app on /app/
node cli.js check               # the example mainnet account; or: node cli.js check G...
node cli.js watch               # every watched pool and its flags
node cli.js demo --testnet      # a throwaway testnet key: savings in a pool on ice, one move accepted, one refused
npm test                        # library tests
npm run verify                  # live checks; add -- --tests for the test suites and the rebuild
```

The contract (stable Rust, tested with 1.97; `soroban-sdk` 25.0.1):

```bash
cd contracts/guard
rustup target add wasm32v1-none
cargo test --release
cargo build --release --target wasm32v1-none
```

In the app, **Testnet** with the Varial wallet (formerly Freighter) set to Testnet lets you deposit 100 testnet XLM into the demo pool on ice and then move it with your own signature.

## Stellar pieces used

| Piece | Used for | Where |
| --- | --- | --- |
| Soroban smart contract | The guard: withdraw, deposit and check in one transaction | [`contracts/guard/src/lib.rs`](contracts/guard/src/lib.rs) |
| Blend v2 and v2.1 pools and factories | Savings, rates, `submit`, `is_pool` | `lib.rs`, [`app/b2e.js`](app/b2e.js) |
| Blend backstop | The safety fund and its withdrawal queue | `readPool` in `app/b2e.js` |
| Soroban auth | One signature covering the guard and both pools | `test_move.rs`: `one_signature_survives_a_day_between_signing_and_sending` |
| Ledger snapshots | Running the move on real mainnet state in a test | [`test_mainnet.rs`](contracts/guard/src/test_mainnet.rs) |
| Stellar RPC, Horizon, friendbot | Reading, sending, checking history, funding test accounts | `app/b2e.js`, `app/verify.js` |
| Varial wallet, through `@stellar/varial-sdk` | Signing a testnet move in the app | [`app/page.js`](app/page.js) |

## Layout

```
contracts/guard/   the Soroban guard contract and its tests
app/b2e.js         the library: read pools, positions, rates, risks; build moves
app/index.js       the public functions, for other projects (INTEGRATE.md)
app/examples/      a small alert bot built on them
app/cli.js         command line: check, watch, demo
app/page.js        the app page's code (web/app/), bundled into web/app.bundle.js
app/landing.js     the landing page's code (web/), bundled into web/landing.bundle.js
app/dial.js        the live rate dial both pages share
app/verify.js      one command to re-check the claims
web/               the static site: landing page, app/ page, fonts
docs/              the holder snapshot and screenshots
```

This repository was started on 22 December 2026 as Fairfill, a cash-out check. That code was removed on 23 December when the project became B2E; its history and the data it recorded (`data` branch) are kept. All the B2E code was written during the hackathon.

## Licence

[MIT](LICENSE), © 2026 ph0enix. Fonts: Unbounded, Manrope and Geist Mono, SIL Open Font Licence. Not financial advice.
