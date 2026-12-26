// B2E (Back to Earning): read Blend pools and a saver's positions from public
// Soroban RPC, say which savings stopped earning, what they could earn instead
// and with what risks, and build the one-signature move through the guard.
// Read-only except buildMove, which returns an unsigned transaction.
import {
  rpc, TransactionBuilder, Account, Keypair, Networks, Contract, Address,
  nativeToScVal, scValToNative, xdr, SorobanDataBuilder, Operation,
} from "@stellar/stellar-sdk";

// Pools are the ones Blend's own app lists (blend-ui src/utils/version.ts and
// the v2.1 backstop's reward zone, read 23 Dec 2026). Backstops from Blend's
// published deployments.
export const NETWORKS = {
  mainnet: {
    rpc: "https://soroban-rpc.mainnet.stellar.gateway.fm",
    passphrase: Networks.PUBLIC,
    explorer: "https://stellar.expert/explorer/public",
    usdc: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    assets: { CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75: "USDC" },
    pools: [
      { id: "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO", name: "Blend v2.1 pool", backstop: "CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ" },
      { id: "CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD", name: "Blend v2 Fixed pool", backstop: "CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7" },
      { id: "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS", name: "YieldBlox v2 pool", backstop: "CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7" },
      { id: "CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI", name: "Blend v2 pool CDMAVJ", backstop: "CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7" },
      { id: "CC4HHXPKR3FIXUQEC53MAK2IVWD6APAEBBXP5XCIW5FISN6PQOAC6UXG", name: "Blend v2 pool CC4HHX", backstop: "CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7" },
    ],
    guard: null, // moves on mainnet are off: the guard is not audited
    example: "GCIO5IMYLGWYBCASNSLKXSIMFXXEE2TC2BCAGWVSQFZLQ4DO2DONBW2I",
    // backups, in case the first example moves its savings: accounts with savings in the pool on ice and no loan (found 26 Dec 2026)
    examples: ["GDG7ILTS4D5CNLZPL5MMDO7ND6PZNNNVOQESTTZU4Y3IBVRNTXB4PKRY", "GCJLJCU6P7JLZNONXANNK4RWBSLLTRWNEB6CSK7R3SBHGY4C7HBNCHOM", "GB4ECIZGO4HBGU5ZVP7MKVXG3674XWDBANHLIC2LFEZCNL2KUBQZKVLP", "GDNFNGBOYMRLSKZQ5Y2SY4DP4GSNPYMW2CFOKWO54HDBWKMSJPXBB3S7", "GDXCYEFVBUK4N4A25WEZYO4QAX7HLP3QUHFCOAK4TAUNRZ3VV2W7YMFU", "GBEADGEZLRNLPPRIDWUK3N7TZ375ULP7LUENBRC7D6Z5NYPZJATYY3HL"],
  },
  testnet: {
    rpc: "https://soroban-testnet.stellar.org",
    passphrase: Networks.TESTNET,
    explorer: "https://stellar.expert/explorer/testnet",
    usdc: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", // testnet demo uses native XLM: Blend's testnet USDC is not freely available
    assets: { CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC: "XLM" },
    pools: [
      { id: "CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q", name: "Blend Testnet v2.1 pool", backstop: "CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI" },
      { id: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF", name: "Blend Testnet v2 pool", backstop: "CBDVWXT433PRVTUNM56C3JREF3HIZHRBA64NB2C3B2UNCKIS65ZYCLZA" },
      // made with demo-pool.js from Blend's v2.1 testnet factory, then put on ice by its admin (ph0enix),
      // to recreate the mainnet situation on testnet: savings in a pool on ice earn about nothing
      { id: "CDHOZQY4V4PF5J7IVLQ6OODBWUDCKHQOKWSG35EQKID4QXP7IWRFGTTJ", name: "B2E demo pool (on ice)", backstop: "CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI", demoOld: true },
    ],
    guard: "CBKC4FYGNDCYH3AB5C7YJX3MXNL6BF5EFN25OX2CEGNZIJDEC4SXL5Z5",
    example: null,
  },
};

export const STATUS = { 0: "active", 1: "active", 2: "on ice", 3: "on ice", 4: "frozen", 5: "frozen", 6: "being set up" };
const S7 = 10_000_000n, S12 = 1_000_000_000_000n;

// ---- rate maths: the same integer steps as the guard contract (src/lib.rs) ----

/** Supply rate, 7 decimals (654000n = 6.54% a year). Rounds down. */
export function supplyRate(cfg, data, bstopRate) {
  const supplied = (data.b_supply * data.b_rate) / S12;
  if (supplied <= 0n) return 0n;
  const borrowed = (data.d_supply * data.d_rate) / S12;
  const util = (borrowed * S7) / supplied;
  const t = BigInt(cfg.util), rb = BigInt(cfg.r_base), r1 = BigInt(cfg.r_one), r2 = BigInt(cfg.r_two), r3 = BigInt(cfg.r_three);
  const m = data.ir_mod;
  let br;
  if (util <= t) br = ((((util * S7) / t) * r1) / S7 + rb) * m / S7;
  else if (util <= 9_500_000n) br = (((((util - t) * S7) / (9_500_000n - t)) * r2) / S7 + r1 + rb) * m / S7;
  else br = ((((util - 9_500_000n) * S7) / 500_000n) * r3) / S7 + ((r2 + r1 + rb) * m) / S7;
  return (((br * util) / S7) * (S7 - BigInt(bstopRate))) / S7;
}

/** The same reserve after `amount` more is supplied (rate modifier unchanged until the next accrual). */
export function afterDeposit(data, amount) {
  return { ...data, b_supply: data.b_supply + (amount * S12) / data.b_rate };
}

export function reserveFigures(cfg, data, bstopRate) {
  const supplied = (data.b_supply * data.b_rate) / S12;
  const borrowed = (data.d_supply * data.d_rate) / S12;
  return {
    supplied, borrowed, free: supplied - borrowed,
    lent: supplied > 0n ? Number((borrowed * 10_000n) / supplied) / 100 : 0, // percent
    rate: supplyRate(cfg, data, bstopRate),
  };
}

export const pct = (r7) => Number(r7) / 1e5; // 7-decimal rate -> percent
export const units = (v, d = 7) => Number(v) / 10 ** d;

// ---- reading the chain ----

const servers = {};
const server = (net) => (servers[net] ??= new rpc.Server(NETWORKS[net].rpc));

export async function call(net, contractId, fn, args = []) {
  const n = NETWORKS[net];
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), { fee: "100", networkPassphrase: n.passphrase })
    .addOperation(new Contract(contractId).call(fn, ...args)).setTimeout(30).build();
  const r = await server(net).simulateTransaction(tx);
  // `refused`: the contract itself said no, as opposed to a network that could not be read
  if (rpc.Api.isSimulationError(r)) throw Object.assign(new Error(`${fn} on ${contractId.slice(0, 6)}: ${r.error.slice(0, 160)}`), { refused: true });
  return scValToNative(r.result.retval);
}

const addr = (a) => nativeToScVal(a, { type: "address" });

/** One pool: status, the tracked asset's reserve figures, and its backstop (safety fund). */
export async function readPool(net, pool) {
  const n = NETWORKS[net];
  const cfg = await call(net, pool.id, "get_config");
  const out = { ...pool, status: cfg.status, statusName: STATUS[cfg.status] ?? `status ${cfg.status}`, bstopRate: cfg.bstop_rate, reserve: null, backstop: null };
  try {
    const r = await call(net, pool.id, "get_reserve", [addr(n.usdc)]);
    out.reserve = { index: r.config.index, cfg: r.config, data: r.data, ...reserveFigures(r.config, r.data, cfg.bstop_rate) };
  } catch (e) { if (!e.refused) throw e; /* the pool has no reserve for this asset */ }
  try {
    const b = await call(net, pool.backstop, "pool_data", [addr(pool.id)]);
    // backstop deposits are BLND:USDC pool tokens; value them at the backstop's own spot price
    out.backstop = { tokens: b.tokens, usd: (units(b.tokens) * units(b.token_spot_price)), queuedPct: units(b.q4w_pct) * 100 };
  } catch (e) { out.backstop = { error: String(e.message ?? e) }; }
  return out;
}

export async function readPools(net) {
  return Promise.all(NETWORKS[net].pools.map((p) => readPool(net, p).catch((e) => ({ ...p, error: String(e.message ?? e) }))));
}

/** A saver's position in the tracked asset in every pool. */
export async function positions(net, address, pools) {
  const res = [];
  for (const p of pools) {
    if (!p.reserve) continue;
    const pos = await call(net, p.id, "get_positions", [addr(address)]);
    const i = p.reserve.index, d = p.reserve.data;
    const sup = pos.supply.get?.(i) ?? pos.supply[i] ?? 0n;
    const col = pos.collateral.get?.(i) ?? pos.collateral[i] ?? 0n;
    const liab = [...(pos.liabilities instanceof Map ? pos.liabilities.values() : Object.values(pos.liabilities))].some((v) => v > 0n);
    const amount = ((sup + col) * d.b_rate) / S12;
    if (amount > 0n || liab) res.push({ pool: p, amount, collateral: col > sup, hasLoan: liab });
  }
  return res;
}

// ---- judging a position ----

export const STOPPED = 5_000n; // below 0.05% a year counts as "stopped earning"

/** Names of the pools that could not be read. Unknown is not the same as empty. */
export const unreadPools = (pools) => pools.filter((p) => p.error).map((p) => p.name);

/** For each position: earning now, and the best active pool to move it to, with the risks after the move. */
export async function check(net, address) {
  const pools = await readPools(net);
  const held = await positions(net, address, pools);
  const active = pools.filter((p) => p.reserve && p.status <= 1);
  return {
    network: net, address, readAt: new Date().toISOString(),
    unread: unreadPools(pools), // not empty: savings in these pools would be missing below
    positions: held.map((h) => {
      const nowRate = h.pool.reserve.rate;
      const stopped = h.pool.status > 1 || nowRate < STOPPED;
      const options = active.filter((p) => p.id !== h.pool.id).map((p) => {
        const after = afterDeposit(p.reserve.data, h.amount);
        const f = reserveFigures(p.reserve.cfg, after, p.bstopRate);
        return { pool: p, rateAfter: f.rate, freeAfter: f.free, lentAfter: f.lent, backstop: p.backstop };
      }).sort((a, b) => Number(b.rateAfter - a.rateAfter));
      const best = options[0] ?? null;
      return {
        pool: { id: h.pool.id, name: h.pool.name, status: h.pool.statusName },
        amount: h.amount, collateral: h.collateral, hasLoan: h.hasLoan,
        rateNow: nowRate, stopped,
        // true when the pool is active and paying, and no other active pool would pay this deposit more
        settled: !stopped && (!best || best.rateAfter <= nowRate),
        move: !best || h.hasLoan ? null : {
          to: { id: best.pool.id, name: best.pool.name, status: best.pool.statusName },
          rateAfter: best.rateAfter, freeAfter: best.freeAfter, lentAfter: best.lentAfter,
          safetyFundUsd: best.backstop?.usd ?? null, safetyFundQueuedPct: best.backstop?.queuedPct ?? null,
          yearlyDifference: (h.amount * (best.rateAfter - nowRate)) / S7, // in token units, at today's rates
        },
        why: h.hasLoan ? "This position has a loan against it in the same pool; B2E only moves savings with no loan." : null,
      };
    }),
  };
}

/**
 * Warnings for one pool. Thresholds: under 0.05% a year is "stopped paying";
 * under 5% of savings free is "low free cash"; 30% of the safety fund queued to
 * leave is the level at which Blend itself puts a pool on ice.
 * Only pools holding at least 1,000 of the asset are judged on rate and cash.
 */
export function flagsFor(p) {
  const flags = [];
  if (p.error) return ["could not read"];
  if (p.status > 1) flags.push(p.statusName);
  if (p.reserve) {
    const big = p.reserve.supplied >= 1_000n * S7;
    if (big && p.reserve.rate < STOPPED) flags.push("stopped paying");
    if (big && p.reserve.free * 20n < p.reserve.supplied) flags.push("low free cash (under 5%)");
  }
  if (p.backstop?.queuedPct >= 30) flags.push(`safety fund leaving (${p.backstop.queuedPct.toFixed(1)}% queued)`);
  if (p.backstop && !p.backstop.error && p.backstop.usd < 1) flags.push("no safety fund");
  return flags;
}

/** Every pool with its warnings. */
export async function watch(net) {
  return (await readPools(net)).map((p) => ({ ...p, flags: flagsFor(p) }));
}

// ---- the move ----

/**
 * Build the one-signature move as an unsigned transaction with the saver as
 * source, simulated, with 20% headroom on the reserved resources: a pool's
 * state can change between simulating and sending (seen on testnet).
 *
 * If simulation refuses the move, returns { refused, error } and no
 * transaction, unless `sendAnyway` is set: then the transaction is built from a
 * simulation with no minimums and the saver's minimums are put back before
 * signing, so the network itself refuses it on-chain (used by the demo).
 */
export async function buildMove(net, o) {
  const n = NETWORKS[net];
  if (!n.guard) throw new Error(`moves are off on ${net}`);
  const s = server(net);
  const args = (minRate, minFree) => [
    addr(o.address), addr(o.oldPool), addr(o.newPool), addr(n.usdc),
    nativeToScVal(o.amount, { type: "i128" }), nativeToScVal(o.fromCollateral), nativeToScVal(o.toCollateral),
    nativeToScVal(minRate, { type: "i128" }), nativeToScVal(minFree, { type: "i128" })];
  const op = (minRate, minFree) => new Contract(n.guard).call("move_funds", ...args(minRate, minFree));
  const build = async (minRate, minFree) => new TransactionBuilder(await s.getAccount(o.address), { fee: "100000", networkPassphrase: n.passphrase })
    .addOperation(op(minRate, minFree)).setTimeout(600).build();
  let sim = await s.simulateTransaction(await build(o.minRate, o.minFree));
  let refused = null;
  if (rpc.Api.isSimulationError(sim)) {
    refused = sim.error;
    if (!o.sendAnyway) return { refused: true, error: sim.error };
    sim = await s.simulateTransaction(await build(0n, 0n));
    if (rpc.Api.isSimulationError(sim)) return { refused: true, error: sim.error };
  }
  const data = sim.transactionData.build();
  const r = data.resources;
  const resourceFee = BigInt(Math.ceil(Number(data.resourceFee) * 1.3) + 100_000);
  const sd = new SorobanDataBuilder(data)
    .setResources(Math.ceil(r.instructions * 1.2), Math.ceil(r.diskReadBytes * 1.2) + 500, Math.ceil(r.writeBytes * 1.2) + 500)
    .setResourceFee(resourceFee)
    .build();
  // the auth entries recorded in simulation, with the saver's own minimums (unchanged unless sendAnyway)
  const auth = sim.result.auth.map((a) => {
    const w = a.toXdrObject();
    const args = w.rootInvocation.function.contractFn.args;
    args[7] = nativeToScVal(o.minRate, { type: "i128" }).toXdrObject();
    args[8] = nativeToScVal(o.minFree, { type: "i128" }).toXdrObject();
    return xdr.SorobanAuthorizationEntry.fromXdrObject(w);
  });
  const fee = String(resourceFee + 100_000n);
  const tx = new TransactionBuilder(await s.getAccount(o.address), { fee, networkPassphrase: n.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: n.guard, function: "move_funds", args: args(o.minRate, o.minFree), auth }))
    .setSorobanData(sd).setTimeout(600).build();
  return { refused: !!refused, error: refused, xdr: tx.toXDR(), result: refused ? null : scValToNative(sim.result.retval) };
}

/** Explain a guard error code in plain words. */
export const GUARD_ERRORS = {
  1: "The amount is not valid (above zero and exact).",
  2: "One of the pools was not created by Blend.",
  3: "The new pool is on ice or frozen.",
  4: "After the move, the new pool would pay less than your minimum rate.",
  5: "The minimum rate is outside 0–1000% a year.",
  6: "After the move, less cash than your minimum would be free to withdraw.",
  7: "There is nothing to move in the old pool.",
  8: "The old pool paid out a different amount from the one you signed.",
};
export function explainError(text) {
  const m = /Error\(Contract, #(\d+)\)/.exec(text ?? "");
  return m ? `Refused: ${GUARD_ERRORS[m[1]] ?? `contract error ${m[1]}`}` : `Refused: ${String(text).slice(0, 200)}`;
}

// ---- testnet helpers shared by the command-line demo and the web page ----

/** A fresh testnet account funded by friendbot (testnet only). */
export async function fundTestnet(address) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`);
  if (!r.ok && r.status !== 400) throw new Error(`friendbot answered ${r.status}`);
}

/** Unsigned deposit into a Blend pool (kind 2 = as collateral, as Blend's own app does; 0 = plain supply). */
export async function buildDeposit(net, { address, pool, amount, collateral = true }) {
  const n = NETWORKS[net];
  const s = server(net);
  const req = nativeToScVal([{ address: n.usdc, amount, request_type: collateral ? 2 : 0 }], {
    type: { address: ["symbol", "address"], amount: ["symbol", "i128"], request_type: ["symbol", "u32"] },
  });
  const tx = new TransactionBuilder(await s.getAccount(address), { fee: "1000000", networkPassphrase: n.passphrase })
    .addOperation(new Contract(pool).call("submit", addr(address), addr(address), addr(address), req)).setTimeout(300).build();
  return (await s.prepareTransaction(tx)).toXDR();
}

/** Send a signed transaction and wait for its result: { hash, status } with status SUCCESS, FAILED or TIMEOUT. */
export async function sendSigned(net, signedXdr) {
  const n = NETWORKS[net];
  const s = server(net);
  const r = await s.sendTransaction(TransactionBuilder.fromXDR(signedXdr, n.passphrase));
  if (r.status === "ERROR") return { hash: r.hash, status: "FAILED" };
  for (let i = 0; i < 60; i++) {
    const g = await s.getTransaction(r.hash);
    if (g.status !== "NOT_FOUND") return { hash: r.hash, status: g.status };
    await new Promise((z) => setTimeout(z, 2000));
  }
  return { hash: r.hash, status: "TIMEOUT" };
}

/** Sign an XDR with a local keypair (throwaway testnet accounts only). */
export function signWith(net, xdrB64, keypair) {
  const tx = TransactionBuilder.fromXDR(xdrB64, NETWORKS[net].passphrase);
  tx.sign(keypair);
  return tx.toXDR();
}

/**
 * The whole testnet story with a throwaway key that never leaves this process:
 * fund it, deposit into the demo pool on ice, then move with the given minimum rate.
 * minRatePct null = 95% of the rate the check shows. `log` receives plain-words lines.
 */
export async function testnetStory({ minRatePct = null, log = () => {} } = {}) {
  const net = "testnet", n = NETWORKS[net];
  const old = n.pools.find((p) => p.demoOld).id;
  const kp = Keypair.random();
  const link = (h) => `${n.explorer}/tx/${h}`;
  log({ step: "account", text: `Throwaway testnet account ${kp.publicKey()}`, address: kp.publicKey() });
  await fundTestnet(kp.publicKey());
  const d = await sendSigned(net, signWith(net, await buildDeposit(net, { address: kp.publicKey(), pool: old, amount: 500n * 10_000_000n }), kp));
  log({ step: "deposit", text: `Deposited 500 XLM as collateral in the B2E demo pool, which is on ice: ${d.status}`, hash: d.hash, url: link(d.hash) });
  if (d.status !== "SUCCESS") throw new Error("the deposit did not go through");
  const r = await check(net, kp.publicKey());
  const p = r.positions.find((x) => x.pool.id === old);
  log({ step: "check", text: `Check: ${units(p.amount)} XLM earning ${pct(p.rateNow).toFixed(2)}%; could earn ${pct(p.move.rateAfter).toFixed(2)}% in ${p.move.to.name}` });
  const minRate = minRatePct == null ? (p.move.rateAfter * 95n) / 100n : BigInt(Math.round(minRatePct * 1e5));
  log({ step: "minimum", text: `Move ${units(p.amount)} XLM with a minimum rate of ${pct(minRate).toFixed(2)}%` });
  const b = await buildMove(net, { address: kp.publicKey(), oldPool: old, newPool: p.move.to.id, amount: p.amount, fromCollateral: true, toCollateral: true, minRate, minFree: 0n, sendAnyway: true });
  if (b.refused) log({ step: "simulation", text: `Simulation says: ${explainError(b.error)} Sending it anyway, so the network itself refuses it.` });
  const m = await sendSigned(net, signWith(net, b.xdr, kp));
  log({ step: "move", text: `Move: ${m.status === "SUCCESS" ? "accepted" : m.status === "FAILED" ? "refused, nothing moved" : m.status}`, hash: m.hash, url: link(m.hash), status: m.status });
  const after = await check(net, kp.publicKey());
  for (const x of after.positions) log({ step: "after", text: `Now ${units(x.amount)} XLM in ${x.pool.name}` });
  return {
    move: m, address: kp.publicKey(),
    facts: { amount: p.amount, from: p.pool.name, to: p.move.to.name, rateBefore: p.rateNow, rateAfter: p.move.rateAfter, minRate },
  };
}

/** The first example account that still has savings earning nothing, so the "try an example" path keeps working. */
export async function pickExample(net) {
  const n = NETWORKS[net];
  for (const a of [n.example, ...(n.examples ?? [])].filter(Boolean)) {
    try {
      const r = await check(net, a);
      if (r.positions.some((p) => p.stopped && p.move && !p.hasLoan)) return a;
    } catch { /* try the next one */ }
  }
  return n.example;
}
