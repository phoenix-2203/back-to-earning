#!/usr/bin/env node
// B2E command line.
//   node cli.js check <G... address> [--testnet] [--json]
//   node cli.js watch [--testnet] [--json]
//   node cli.js demo            testnet only: a throwaway account deposits, then
//                               one move is accepted and one is refused on-chain
import { NETWORKS, check, watch, buildMove, explainError, pct, units } from "./b2e.js";
import { rpc, Keypair, TransactionBuilder, Contract, nativeToScVal } from "@stellar/stellar-sdk";

const argv = process.argv.slice(2);
const net = argv.includes("--testnet") ? "testnet" : "mainnet";
const asJson = argv.includes("--json");
const [cmd, arg] = argv.filter((a) => !a.startsWith("--"));
const N = NETWORKS[net];
const sym = net === "mainnet" ? "USDC" : "XLM";
const money = (v) => `${units(v).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${sym}`;
const json = (x) => JSON.stringify(x, (k, v) => (typeof v === "bigint" ? v.toString() : k === "cfg" || k === "data" ? undefined : v), 2);

function printCheck(r) {
  if (!r.positions.length) return console.log(`No ${sym} savings in the Blend pools B2E watches (${net}).`);
  for (const p of r.positions) {
    console.log(`\n${money(p.amount)} in ${p.pool.name} (${p.pool.status}) as ${p.collateral ? "collateral" : "plain supply"}`);
    console.log(`  Earning now      ${pct(p.rateNow).toFixed(4)}% a year${p.stopped ? "  <- stopped earning" : ""}`);
    if (p.why) { console.log(`  ${p.why}`); continue; }
    if (!p.move) { console.log("  No active pool to move to."); continue; }
    const m = p.move;
    console.log(`  Could earn       ${pct(m.rateAfter).toFixed(2)}% a year in ${m.to.name} (${m.to.status}), counting your own deposit; rates change`);
    console.log(`  Difference       about ${money(m.yearlyDifference)} a year at today's rates`);
    console.log(`  Risks after the move:`);
    console.log(`    lent out       ${m.lentAfter}% of the pool's ${sym}`);
    console.log(`    free cash      ${money(m.freeAfter)} could be withdrawn right now`);
    console.log(`    safety fund    ${m.safetyFundUsd == null ? "unknown" : "$" + Math.round(m.safetyFundUsd).toLocaleString("en-US")}${m.safetyFundQueuedPct == null ? "" : `, ${m.safetyFundQueuedPct.toFixed(1)}% queued to leave`}`);
    console.log("    no pool is risk-free; the guard contract is not audited");
  }
}

function printWatch(rows) {
  for (const p of rows) {
    const r = p.reserve;
    const line = r ? `${pct(r.rate).toFixed(2)}% a year, ${money(r.supplied)} saved, ${r.lent}% lent out, ${money(r.free)} free` : "no " + sym + " reserve";
    const fund = p.backstop?.usd == null ? "safety fund unknown" : `safety fund $${Math.round(p.backstop.usd).toLocaleString("en-US")}`;
    console.log(`${p.flags.length ? "!" : " "} ${p.name.padEnd(26)} ${(p.statusName ?? "").padEnd(7)} ${line}; ${fund}${p.flags.length ? "\n    " + p.flags.join("; ") : ""}`);
  }
}

async function demo() {
  if (net !== "testnet") throw new Error("demo runs on testnet only: node cli.js demo --testnet");
  const s = new rpc.Server(N.rpc);
  const old = N.pools.find((p) => /v2 pool$/.test(p.name)).id, nu = N.pools.find((p) => /v2\.1/.test(p.name)).id;
  const fund = async () => { const k = Keypair.random(); await fetch(`https://friendbot.stellar.org/?addr=${k.publicKey()}`); return k; };
  const send = async (tx, kp) => {
    tx.sign(kp);
    const r = await s.sendTransaction(tx);
    for (let i = 0; i < 60; i++) { const g = await s.getTransaction(r.hash); if (g.status !== "NOT_FOUND") return { hash: r.hash, status: g.status }; await new Promise((z) => setTimeout(z, 2000)); }
    return { hash: r.hash, status: "TIMEOUT" };
  };
  const deposit = async (kp) => {
    const a = await s.getAccount(kp.publicKey());
    const req = nativeToScVal([{ address: N.usdc, amount: 500n * 10_000_000n, request_type: 2 }], { type: { address: ["symbol", "address"], amount: ["symbol", "i128"], request_type: ["symbol", "u32"] } });
    const tx = new TransactionBuilder(a, { fee: "1000000", networkPassphrase: N.passphrase })
      .addOperation(new Contract(old).call("submit", ...[kp.publicKey(), kp.publicKey(), kp.publicKey()].map((x) => nativeToScVal(x, { type: "address" })), req)).setTimeout(300).build();
    return send(await s.prepareTransaction(tx), kp);
  };
  const link = (h) => `${N.explorer}/tx/${h}`;
  const one = async (label, minRatePct) => {
    const kp = await fund();
    const d = await deposit(kp);
    console.log(`\n${label}\n  throwaway account ${kp.publicKey()}\n  deposited 500 XLM as collateral in the testnet v2 pool: ${d.status} ${link(d.hash)}`);
    const r = await check("testnet", kp.publicKey());
    const p = r.positions.find((x) => x.pool.id === old);
    console.log(`  check: ${money(p.amount)} earning ${pct(p.rateNow).toFixed(2)}%; could earn ${pct(p.move.rateAfter).toFixed(2)}% in ${p.move.to.name}`);
    const minRate = minRatePct == null ? (p.move.rateAfter * 95n) / 100n : BigInt(Math.round(minRatePct * 1e5));
    console.log(`  move ${money(p.amount)} with a minimum rate of ${pct(minRate).toFixed(2)}%`);
    // build with the saver's minimum; if simulation refuses, build with 0 and raise it before signing,
    // so the refusal happens on-chain and anyone can look at it
    const b = await buildMove("testnet", { address: kp.publicKey(), oldPool: old, newPool: nu, amount: p.amount, fromCollateral: true, toCollateral: true, minRate, minFree: 0n, sendAnyway: true });
    if (b.refused) console.log(`  simulation says: ${explainError(b.error)}\n  sending it anyway, so the network itself refuses it`);
    const xdrB64 = b.xdr;
    const res = await send(TransactionBuilder.fromXDR(xdrB64, N.passphrase), kp);
    console.log(`  move: ${res.status} ${link(res.hash)}`);
    const after = await check("testnet", kp.publicKey());
    for (const x of after.positions) console.log(`  now ${money(x.amount)} in ${x.pool.name}`);
    return res;
  };
  const ok = await one("1. A move the saver accepts (minimum: 95% of the rate the check showed)", null);
  const no = await one("2. A move the guard refuses (minimum: 1000% a year)", 1000);
  if (ok.status !== "SUCCESS" || no.status !== "FAILED") { console.log("\ndemo did not behave as expected"); process.exitCode = 1; }
}

try {
  if (cmd === "check" && arg) { const r = await check(net, arg); asJson ? console.log(json(r)) : printCheck(r); }
  else if (cmd === "check") { const ex = N.example; if (!ex) throw new Error("give an address"); console.log(`(no address given; example account ${ex})`); const r = await check(net, ex); asJson ? console.log(json(r)) : printCheck(r); }
  else if (cmd === "watch") { const r = await watch(net); asJson ? console.log(json(r)) : printWatch(r); }
  else if (cmd === "demo") await demo();
  else console.log("usage: node cli.js check [address] [--testnet] [--json] | watch [--testnet] [--json] | demo --testnet");
} catch (e) { console.error(String(e.message ?? e)); process.exitCode = 1; }
