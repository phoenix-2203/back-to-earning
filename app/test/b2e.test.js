import { test } from "node:test";
import assert from "node:assert/strict";
import { supplyRate, afterDeposit, reserveFigures, flagsFor, explainError, pct } from "../b2e.js";

const cfg = { util: 8_000_000, r_base: 300_000, r_one: 400_000, r_two: 1_200_000, r_three: 50_000_000 };
const S7 = 10_000_000n, ONE12 = 1_000_000_000_000n;
const data = (supplied, borrowed, irMod) => ({ b_rate: ONE12, b_supply: supplied * S7, d_rate: ONE12, d_supply: borrowed * S7, ir_mod: irMod });

// The same vectors are asserted in the Rust contract (contracts/guard/src/test_rate.rs, parity_vectors),
// so the page and the contract compute identical rates.
export const VECTORS = [
  { supplied: 13_792_462n, borrowed: 12_383_304n, irMod: 6_138_999n, bstop: 2_000_000, rate: 653_763n },
  { supplied: 9_475_846n, borrowed: 20_445n, irMod: 1_000_000n, bstop: 2_000_000, rate: 51n },
  { supplied: 1_000_000n, borrowed: 500_000n, irMod: 10_000_000n, bstop: 1_000_000, rate: 247_500n },
  { supplied: 1_000_000n, borrowed: 970_000n, irMod: 10_000_000n, bstop: 2_000_000, rate: 16_994_400n },
];

test("rates match the shared vectors (same integer steps as the contract)", () => {
  for (const v of VECTORS) assert.equal(supplyRate(cfg, data(v.supplied, v.borrowed, v.irMod), v.bstop), v.rate, JSON.stringify(v, (k, x) => typeof x === "bigint" ? String(x) : x));
});

test("Blend's main pool on 22 Dec pays about 6.54%", () => {
  assert.ok(Math.abs(pct(supplyRate(cfg, data(13_792_462n, 12_383_304n, 6_138_999n), 2_000_000)) - 6.54) < 0.02);
});

test("a deposit lowers the rate and raises free cash", () => {
  const d = data(13_792_462n, 12_383_304n, 6_138_999n);
  const before = reserveFigures(cfg, d, 2_000_000), after = reserveFigures(cfg, afterDeposit(d, 1_000_000n * S7), 2_000_000);
  assert.ok(after.rate < before.rate);
  assert.equal(after.free - before.free, 1_000_000n * S7);
  assert.ok(Math.abs(pct(after.rate) - 4.10) < 0.05, `got ${pct(after.rate)}`);
});

test("an empty pool pays nothing", () => {
  assert.equal(supplyRate(cfg, data(0n, 0n, S7), 2_000_000), 0n);
});

test("warnings", () => {
  const pool = (status, supplied, borrowed, rate, fund) => ({ status, statusName: status > 1 ? "on ice" : "active", reserve: { supplied: supplied * S7, free: (supplied - borrowed) * S7, rate }, backstop: fund });
  assert.deepEqual(flagsFor(pool(1, 13_000_000n, 12_000_000n, 654_000n, { usd: 121_000, queuedPct: 6 })), []);
  assert.deepEqual(flagsFor(pool(3, 9_000_000n, 20_000n, 2n, { usd: 0, queuedPct: 5.2 })), ["on ice", "stopped paying", "no safety fund"]);
  assert.deepEqual(flagsFor(pool(1, 1_000_000n, 990_000n, 900_000n, { usd: 50_000, queuedPct: 35 })), ["low free cash (under 5%)", "safety fund leaving (35.0% queued)"]);
  assert.deepEqual(flagsFor(pool(1, 500n, 0n, 0n, { usd: 10, queuedPct: 0 })), [], "small pools are not judged on rate");
  assert.deepEqual(flagsFor({ error: "x" }), ["could not read"]);
});

test("guard errors are explained in plain words", () => {
  assert.match(explainError("HostError: Error(Contract, #4)"), /pay less than your minimum/);
  assert.match(explainError("HostError: Error(Contract, #6)"), /free to withdraw/);
});
