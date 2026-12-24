#!/usr/bin/env node
// Testnet only. Recreates the mainnet situation on testnet: a Blend pool that its admin has put on ice,
// so savings in it earn about nothing, next to an active pool. Run once by ph0enix to make the demo pool;
// kept here so anyone can see how it was made.
//
//   B2E_TESTNET_SECRET=S... node demo-pool.js      (a testnet key; it pays the fees and becomes the pool's admin)
//
// Steps: deploy a pool from Blend's v2.1 testnet factory (copying the oracle and XLM settings of Blend's
// own testnet pool), set the XLM reserve while the pool is in setup (no week-long wait then), then set the
// status to 2, admin on ice. Blend allows that with no safety fund. Nobody can borrow from it, so it pays ~0%.
import { Keypair, TransactionBuilder, Contract, nativeToScVal, scValToNative, rpc } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { NETWORKS, call } from "./b2e.js";

const n = NETWORKS.testnet;
const FACTORY_V21 = "CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS";
const TEMPLATE = n.pools.find((p) => /Testnet v2 pool/.test(p.name)).id;
const secret = process.env.B2E_TESTNET_SECRET;
if (!secret) throw new Error("set B2E_TESTNET_SECRET to a testnet secret key");
const kp = Keypair.fromSecret(secret);
const s = new rpc.Server(n.rpc);
const addr = (a) => nativeToScVal(a, { type: "address" });

async function invoke(contract, fn, args) {
  const tx = new TransactionBuilder(await s.getAccount(kp.publicKey()), { fee: "10000000", networkPassphrase: n.passphrase })
    .addOperation(new Contract(contract).call(fn, ...args)).setTimeout(300).build();
  const prepared = await s.prepareTransaction(tx);
  prepared.sign(kp);
  const sent = await s.sendTransaction(prepared);
  for (let i = 0; i < 60; i++) {
    const g = await s.getTransaction(sent.hash);
    if (g.status === "SUCCESS") { console.log(`${fn}: ${sent.hash}`); return g.returnValue ? scValToNative(g.returnValue) : null; }
    if (g.status === "FAILED") throw new Error(`${fn} failed: ${sent.hash}`);
    await new Promise((z) => setTimeout(z, 2000));
  }
  throw new Error(`${fn} timed out: ${sent.hash}`);
}

const cfg = await call("testnet", TEMPLATE, "get_config");
const res = await call("testnet", TEMPLATE, "get_reserve", [addr(n.usdc)]);
const rc = res.config;

const pool = await invoke(FACTORY_V21, "deploy", [
  addr(kp.publicKey()), nativeToScVal("B2E demo: on ice"), nativeToScVal(randomBytes(32)), addr(cfg.oracle),
  nativeToScVal(cfg.bstop_rate, { type: "u32" }), nativeToScVal(4, { type: "u32" }), nativeToScVal(0n, { type: "i128" }),
]);
console.log(`pool: ${pool}`);

// ReserveConfig as Soroban expects it: a map with keys in sorted order.
const u32 = ["c_factor", "decimals", "index", "l_factor", "max_util", "r_base", "r_one", "r_three", "r_two", "reactivity", "util"];
const fields = { ...rc, index: 0, supply_cap: 10n ** 15n, enabled: true };
const types = Object.fromEntries(Object.keys(fields).map((k) => [k, ["symbol", u32.includes(k) ? "u32" : k === "supply_cap" ? "i128" : null]]));
const sorted = Object.fromEntries(Object.keys(fields).sort().map((k) => [k, fields[k]]));
await invoke(pool, "queue_set_reserve", [addr(n.usdc), nativeToScVal(sorted, { type: types })]);
await invoke(pool, "set_reserve", [addr(n.usdc)]);
await invoke(pool, "set_status", [nativeToScVal(2, { type: "u32" })]);
const after = await call("testnet", pool, "get_config");
console.log(`status now ${after.status} (2 = admin on ice). Add ${pool} to NETWORKS.testnet.pools as the old pool.`);
