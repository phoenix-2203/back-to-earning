#!/usr/bin/env node
// One command that re-checks B2E's main claims from live sources. Read-only: no keys, no wallet.
//   npm run verify              live checks against mainnet, testnet and Horizon
//   npm run verify -- --tests   also runs the JS tests and, if Rust is installed, the contract tests
//                               and a rebuild of the guard compared byte for byte with the one deployed
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { rpc, xdr, scValToNative, nativeToScVal } from "@stellar/stellar-sdk";
import { NETWORKS, readPools, positions, check, call, pct, units, STOPPED, pickExample } from "./b2e.js";

// What is being claimed. Every value here is compared with what the network says now.
export const CLAIMS = {
  guardWasmSha256: "ce37afacecf38a13c0a3973eb205b9f363ed994ff2a0a18d2db10969bbc9fc5e",
  guardFactories: ["CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6", "CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS"],
  vaultContract: "CDB2WMKQQNVZMEBY7Q7GZ5C7E7IAFSNMZ7GGVD6WKTCEWK7XOIAVZSAP", // a savings-vault strategy contract that held most of the old pool on 23 Dec
  proofs: [
    { hash: "ceef4ab01f775e88c93581160c823f0a39c0bbb2a0d3be941408427db00b0293", expect: true, what: "a move signed, then sent 60 s later, accepted" },
    { hash: "0887c8135f1aa6422939c46b41597569c2d987627feb68162f0957e282453ee0", expect: true, what: "a move out of the demo pool on ice, with a 95%-of-shown-rate minimum, accepted" },
    { hash: "0fd82fdf0ca371b587712c487b1d2a32ded91a85852d51fe4bceae52fe792cd1", expect: true, what: "a move signed by hand in the Varial wallet, in the live app, accepted" },
    { hash: "8337346148de48d47fd7db40396502aacff376c0ffd02ddaaa8fd6e5432afddd", expect: false, what: "a move out of the demo pool on ice asking for 1000% a year, refused" },
  ],
};
const HORIZON = "https://horizon-testnet.stellar.org";
const OLD = NETWORKS.mainnet.pools[1].id, NEW = NETWORKS.mainnet.pools[0].id;

let passed = 0, failed = 0, skipped = 0;
const ok = (cond, text, detail = "") => {
  cond ? passed++ : failed++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${text}${detail ? `\n      ${detail}` : ""}`);
};
const skip = (text, why) => { skipped++; console.log(`SKIP  ${text}\n      ${why}`); };
const section = (t) => console.log(`\n${t}`);
const usd = (v) => `${units(v).toLocaleString("en-US", { maximumFractionDigits: 0 })} USDC`;

async function mainnet() {
  section("Mainnet, read now");
  const pools = await readPools("mainnet");
  const old = pools.find((p) => p.id === OLD), nu = pools.find((p) => p.id === NEW);
  ok(old.status === 2 || old.status === 3, "The Blend v2 Fixed pool is on ice", `status ${old.status} (${old.statusName})`);
  ok(old.reserve.rate < STOPPED, "Its USDC savings earn under 0.05% a year", `${pct(old.reserve.rate).toFixed(4)}% a year; ${usd(old.reserve.supplied)} still saved there`);
  ok(nu.status <= 1, "The Blend v2.1 pool is active", `status ${nu.status}; ${pct(nu.reserve.rate).toFixed(2)}% a year; ${usd(nu.reserve.supplied)} saved`);

  const [vault] = await positions("mainnet", CLAIMS.vaultContract, [old]);
  const share = vault ? Number((vault.amount * 1000n) / old.reserve.supplied) / 10 : 0;
  // the vault has been moving out since 23 Dec, so its share is reported, not required
  const others = old.reserve.supplied - (vault?.amount ?? 0n);
  ok(others > 0n, "Savings outside the one large vault contract are still in the old pool",
    `about ${usd(others)} in other positions; the vault ${CLAIMS.vaultContract.slice(0, 8)}… holds ${usd(vault?.amount ?? 0n)} (${share}%)`);

  const ex = await pickExample("mainnet");
  if (ex !== NETWORKS.mainnet.example) console.log(`      (the first example account has moved its savings; using backup ${ex.slice(0, 8)}…)`);
  const r = await check("mainnet", ex);
  const p = r.positions.find((x) => x.pool.id === OLD);
  ok(p && p.stopped, "An example account has savings in the old pool that stopped earning",
    p ? `${ex.slice(0, 8)}…: ${units(p.amount).toFixed(2)} USDC earning ${pct(p.rateNow).toFixed(4)}%` : "no position");
  ok(p?.move && p.move.rateAfter > p.rateNow, "B2E finds a better active pool for it, counting its own deposit",
    p?.move ? `${p.move.to.name}: ${pct(p.move.rateAfter).toFixed(2)}% after the move; ${usd(p.move.freeAfter)} free to withdraw` : "");
  ok(NETWORKS.mainnet.guard === null, "Mainnet moves are off: no guard address is configured for mainnet");
}

async function testnet() {
  section("Testnet guard contract, read now");
  const g = NETWORKS.testnet.guard;
  const wasm = await new rpc.Server(NETWORKS.testnet.rpc).getContractWasmByContractId(g);
  const sha = createHash("sha256").update(wasm).digest("hex");
  ok(sha === CLAIMS.guardWasmSha256, "The deployed guard is the build from contracts/guard", `${g}\n      wasm sha256 ${sha}`);
  const fac = await call("testnet", g, "factories");
  ok(JSON.stringify(fac) === JSON.stringify(CLAIMS.guardFactories), "It trusts only Blend's two testnet pool factories", fac.join(", "));
  const demo = NETWORKS.testnet.pools.find((p) => p.demoOld);
  const dc = await call("testnet", demo.id, "get_config");
  ok(dc.status === 2, "The testnet demo pool is on ice (status 2, set by its admin), like the old mainnet pool", demo.id);
  for (const pool of NETWORKS.testnet.pools) {
    const hits = await Promise.all(fac.map((f) => call("testnet", f, "is_pool", [nativeToScVal(pool.id, { type: "address" })])));
    ok(hits.some(Boolean), `${pool.name} comes from one of those factories`, pool.id);
  }

  section("Testnet proof transactions, from Horizon (keeps full history)");
  for (const pr of CLAIMS.proofs) {
    try {
      const j = await (await fetch(`${HORIZON}/transactions/${pr.hash}/operations`)).json();
      const op = j._embedded.records[0];
      const args = op.parameters.map((x) => scValToNative(xdr.ScVal.fromXDR(x.value, "base64")));
      const right = args[0] === g && args[1] === "move_funds";
      ok(right && op.transaction_successful === pr.expect, `${pr.what}`,
        `${pr.hash.slice(0, 12)}…: ${op.transaction_successful ? "succeeded" : "failed"}, called ${args[1]} on ${String(args[0]).slice(0, 8)}…, ${units(args[6]).toFixed(2)} XLM, minimum ${pct(args[9]).toFixed(2)}% a year`);
    } catch (e) {
      ok(false, pr.what, `could not read ${pr.hash.slice(0, 12)}… from Horizon: ${e.message}`);
    }
  }
}

function local() {
  section("Local tests");
  const here = fileURLToPath(new URL(".", import.meta.url));
  const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: "pipe", encoding: "utf8", env: { ...process.env, CARGO_TERM_COLOR: "never" } });
  try {
    const out = run("node --test test/*.test.js", here);
    const n = out.match(/# pass (\d+)/)?.[1];
    ok(/# fail 0/.test(out), "JavaScript tests pass", `${n} passed`);
  } catch (e) { ok(false, "JavaScript tests pass", String(e.stdout ?? e).slice(-400)); }

  let cargo = false;
  try { run("cargo --version"); cargo = true; } catch {}
  if (!cargo) return skip("Contract tests and rebuild", "Rust is not installed; see the README for the toolchain");
  const guard = fileURLToPath(new URL("../contracts/guard/", import.meta.url));
  try {
    const out = run("cargo test --quiet 2>&1", guard);
    const counts = [...out.matchAll(/(\d+) passed; (\d+) failed/g)].map((m) => [+m[1], +m[2]]);
    const pass = counts.reduce((a, c) => a + c[0], 0), fail = counts.reduce((a, c) => a + c[1], 0);
    ok(fail === 0 && pass > 0, "Contract tests pass, including the move against real mainnet state", `${pass} passed`);
  } catch (e) { ok(false, "Contract tests pass", String(e.stdout ?? e).slice(-600)); }
  try {
    run("cargo build --quiet --release --target wasm32v1-none 2>&1", guard);
    const file = `${guard}target/wasm32v1-none/release/b2e_guard.wasm`;
    const sha = existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : "missing";
    ok(sha === CLAIMS.guardWasmSha256, "Rebuilding the guard gives the same bytes as the one deployed", `sha256 ${sha}`);
  } catch (e) { skip("Rebuild of the guard", `needs the wasm32v1-none target (rustup target add wasm32v1-none): ${String(e.stdout ?? e).split("\n")[0]}`); }
}

const started = Date.now();
console.log("B2E verify: every check reads a live source now. No keys, no wallet.");
for (const step of [mainnet, testnet]) {
  try { await step(); } catch (e) { ok(false, `${step.name} checks could not run`, e.message); }
}
if (process.argv.includes("--tests")) local();
console.log(`\n${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ""} in ${((Date.now() - started) / 1000).toFixed(0)} s.`);
console.log("Not re-checked here: the count of accounts holding over $50 in the old pool (needs a full listing of the pool's records; method and figures in docs/HOLDERS.md).");
process.exitCode = failed ? 1 : 0;
