#!/usr/bin/env node
// B2E command line.
//   node cli.js check <G... address> [--testnet] [--json]
//   node cli.js watch [--testnet] [--json]
//   node cli.js demo            testnet only: a throwaway account deposits, then
//                               one move is accepted and one is refused on-chain
import { NETWORKS, check, watch, testnetStory, pickExample, pct, units } from "./b2e.js";

const argv = process.argv.slice(2);
const net = argv.includes("--testnet") ? "testnet" : "mainnet";
const asJson = argv.includes("--json");
const [cmd, arg] = argv.filter((a) => !a.startsWith("--"));
const N = NETWORKS[net];
const sym = net === "mainnet" ? "USDC" : "XLM";
const money = (v) => `${units(v).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${sym}`;
const json = (x) => JSON.stringify(x, (k, v) => (typeof v === "bigint" ? v.toString() : k === "cfg" || k === "data" ? undefined : v), 2);

function printCheck(r) {
  if (r.unread.length) console.log(`Could not read: ${r.unread.join(", ")}. Savings there would be missing below; try again.`);
  if (!r.positions.length) return console.log(`No ${sym} savings in the Blend pools B2E watches (${net}).`);
  for (const p of r.positions) {
    console.log(`\n${money(p.amount)} in ${p.pool.name} (${p.pool.status}) as ${p.collateral ? "collateral" : "plain supply"}`);
    console.log(`  Earning now      ${pct(p.rateNow).toFixed(4)}% a year${p.stopped ? "  <- stopped earning" : ""}`);
    if (p.why) { console.log(`  ${p.why}`); continue; }
    if (!p.move) { console.log("  No active pool to move to."); continue; }
    if (p.settled) { console.log(`  Nothing to do     no other active pool B2E watches would pay more (next best ${pct(p.move.rateAfter).toFixed(2)}% in ${p.move.to.name})`); continue; }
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
  const log = (e) => console.log(`  ${e.text}${e.url ? "\n    " + e.url : ""}`);
  console.log("\n1. A move the saver accepts (minimum: 95% of the rate the check showed)");
  const ok = await testnetStory({ log });
  console.log("\n2. A move the guard refuses (minimum: 1000% a year)");
  const no = await testnetStory({ minRatePct: 1000, log });
  if (ok.move.status !== "SUCCESS" || no.move.status !== "FAILED") { console.log("\ndemo did not behave as expected"); process.exitCode = 1; }
  else console.log("\nBoth behaved as expected: one move accepted, one refused with nothing moved.");
}

try {
  if (cmd === "check" && arg) { const r = await check(net, arg); asJson ? console.log(json(r)) : printCheck(r); }
  else if (cmd === "check") { const ex = await pickExample(net); if (!ex) throw new Error("give an address"); console.error(`(no address given; example account ${ex})`); const r = await check(net, ex); asJson ? console.log(json(r)) : printCheck(r); }
  else if (cmd === "watch") { const r = await watch(net); asJson ? console.log(json(r)) : printWatch(r); }
  else if (cmd === "demo") await demo();
  else console.log("usage: node cli.js check [address] [--testnet] [--json] | watch [--testnet] [--json] | demo --testnet");
} catch (e) { console.error(String(e.message ?? e)); process.exitCode = 1; }
