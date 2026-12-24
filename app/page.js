// The web page (../web). Same library as the command line; bundled into ../web/app.bundle.js by `npm run build:web`.
import { StrKey } from "@stellar/stellar-sdk";
import * as freighter from "@stellar/freighter-api";
import { NETWORKS, check, watch, buildMove, buildDeposit, sendSigned, testnetStory, explainError, pct, units } from "./b2e.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sym = (net) => (net === "mainnet" ? "USDC" : "XLM");
const money = (v, net) => `${units(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${sym(net)}`;
const rate = (r, dp = 2) => `${pct(r).toFixed(dp)}%`;
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const txLink = (net, h) => `<a href="${NETWORKS[net].explorer}/tx/${h}" target="_blank" rel="noopener">${short(h)}</a>`;

// ---- the dial: cold marker = rate now, needle and warm arc = rate after the move ----
const SCALES = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
function setDial(now, after, caption) {
  const a = pct(after), n = pct(now);
  const max = SCALES.find((x) => x >= a * 1.25) ?? 1000;
  const frac = (v) => Math.max(0, Math.min(1, v / max));
  $("#dialfill").setAttribute("stroke-dasharray", `${(frac(a) * 100).toFixed(2)} 100`);
  $("#needle").style.transform = `rotate(${frac(a) * 180}deg)`;
  $("#coldmark").style.transform = `rotate(${frac(n) * 180}deg)`;
  $("#dialnum").textContent = rate(after);
  $("#readnow").textContent = `now ${rate(now, n < 0.01 ? 4 : 2)}`;
  $("#readafter").textContent = `after the move ${rate(after)}`;
  $("#ticks").innerHTML = [0, 0.5, 1].map((f) => {
    const t = Math.PI * (1 - f), c = Math.cos(t), si = Math.sin(t);
    return `<text x="${280 + 196 * c}" y="${250 - 196 * si + (f === 0.5 ? 4 : -6)}" text-anchor="middle">${max * f}%</text>`;
  }).join("");
  if (caption) $("#dialcap").innerHTML = caption;
}

// ---- theme ----
$("#theme").addEventListener("click", () => {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const now = document.documentElement.dataset.theme ?? (dark ? "dark" : "light");
  const next = now === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("b2e-theme", next); } catch {}
});

// ---- check ----
const out = $("#out");
async function runCheck(net, address) {
  heroSet = true;
  out.innerHTML = `<p class="empty">Reading Blend pools on ${net}…</p>`;
  history.replaceState(null, "", `?net=${net}&a=${address}#check`);
  try {
    const r = await check(net, address);
    if (!r.positions.length) {
      out.innerHTML = `<p class="empty">No ${sym(net)} savings for ${esc(short(address))} in the Blend pools B2E watches on ${net}.</p>`;
      return;
    }
    out.innerHTML = r.positions.map((p, i) => page(net, address, p, i)).join("") +
      `<p class="ticks"><span>Read from the network at ${new Date(r.readAt).toLocaleTimeString()}</span><span>Rates change; these are today's</span></p>`;
    r.positions.forEach((p, i) => p.move && wireMove(net, address, p, i));
    const top = r.positions.find((p) => p.move);
    if (top) setDial(top.rateNow, top.move.rateAfter, `${money(top.amount, net)} in ${esc(top.pool.name)} · <span class="w">${top.move.yearlyDifference >= 0n ? "+" : "−"}${money(top.move.yearlyDifference < 0n ? -top.move.yearlyDifference : top.move.yearlyDifference, net)} a year</span>`);
  } catch (e) {
    out.innerHTML = `<p class="empty">Could not read the network: ${esc(e.message ?? e)}. Try again in a moment.</p>`;
  }
}

function page(net, address, p, i) {
  const m = p.move;
  const lines = [
    ["Saved", `${money(p.amount, net)} as ${p.collateral ? "collateral" : "plain supply"}`],
    ["Earning now", `<span class="${p.stopped ? "down" : ""}">${rate(p.rateNow, 4)} a year</span>`],
  ];
  if (m) {
    const diff = m.yearlyDifference;
    lines.push(
      ["Could earn", `<span class="up">${rate(m.rateAfter)} a year</span> in ${esc(m.to.name)}, counting your own deposit`],
      ["Difference", `<span class="${diff >= 0n ? "up" : "down"}">about ${diff >= 0n ? "+" : "−"}${money(diff < 0n ? -diff : diff, net)} a year</span> at today's rates`],
      ["Lent out after", `${m.lentAfter}% of the pool`],
      ["Free to withdraw after", money(m.freeAfter, net)],
      ["Safety fund", m.safetyFundUsd == null ? "unknown" : `$${Math.round(m.safetyFundUsd).toLocaleString("en-US")}${m.safetyFundQueuedPct == null ? "" : `, ${m.safetyFundQueuedPct.toFixed(1)}% queued to leave`}`],
    );
  }
  const stamp = p.stopped ? `<span class="tag cold">Stopped earning</span>` : `<span class="tag warm">Earning</span>`;
  const defMin = m ? (Number(m.rateAfter) * 0.95) / 1e5 : 0;
  const moveBox = !m ? `<p class="where">${esc(p.why ?? "No active pool to move to.")}</p>` : `
    <div class="move">
      <b>Move it in one signature</b>
      <div class="fields">
        <label>Lowest rate you accept (% a year)<input id="minr${i}" type="number" step="0.01" min="0" max="1000" value="${defMin.toFixed(2)}"></label>
        <label>Least free cash after (${sym(net)})<input id="minf${i}" type="number" step="1" min="0" value="${Math.floor(units(p.amount))}"></label>
      </div>
      <p class="where" style="margin:0">If the new pool would pay less than your rate, or have less free cash than you set, the whole move is undone and nothing leaves the old pool. Default free cash: enough to take your own money out again.</p>
      ${net === "mainnet"
        ? `<p class="result">Mainnet moves are off: the guard contract is deployed on testnet only and is not audited. Until then, the same move is two steps in Blend's own app, without the minimum-rate check:</p>
           <ol class="manual"><li><a href="https://mainnet.blend.capital/withdraw?poolId=${p.pool.id}&assetId=${NETWORKS[net].usdc}" target="_blank" rel="noopener">Withdraw ${money(p.amount, net)} from ${esc(p.pool.name)}</a></li>
           <li><a href="https://mainnet.blend.capital/supply?poolId=${m.to.id}&assetId=${NETWORKS[net].usdc}" target="_blank" rel="noopener">Deposit it into ${esc(m.to.name)}</a>, then check the rate it shows before you confirm.</li></ol>
           <p class="where" style="margin:0">To try the one-signature move, switch the network to testnet.</p>`
        : `<div class="row" style="margin:0"><button type="button" id="mv${i}">Connect Freighter and move</button></div><div id="res${i}"></div>`}
    </div>`;
  return `<article class="card ${p.stopped ? "cold" : ""}">${stamp}<h3>${money(p.amount, net)}</h3><p class="where">in ${esc(p.pool.name)}, ${esc(p.pool.status)}</p>
    <dl class="lines">${lines.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>${moveBox}</article>`;
}

async function wallet(net, address) {
  if (!(await freighter.isConnected()).isConnected) throw new Error("Freighter is not installed in this browser. Use the testnet story above to try it with no wallet.");
  const acc = await freighter.requestAccess();
  if (acc.error) throw new Error(String(acc.error.message ?? acc.error));
  const netd = await freighter.getNetworkDetails();
  if (netd.networkPassphrase !== NETWORKS[net].passphrase) throw new Error("Switch Freighter to Testnet first.");
  if (address && acc.address !== address) throw new Error(`Freighter is on ${short(acc.address)}, but you checked ${short(address)}. Choose the same account.`);
  return acc.address;
}
async function sign(net, xdr, address) {
  const s = await freighter.signTransaction(xdr, { networkPassphrase: NETWORKS[net].passphrase, address });
  if (s.error) throw new Error(String(s.error.message ?? s.error));
  return s.signedTxXdr;
}

function wireMove(net, address, p, i) {
  const btn = $(`#mv${i}`);
  if (!btn) return;
  const res = $(`#res${i}`);
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    const say = (cls, html) => (res.innerHTML = `<p class="result ${cls}">${html}</p>`);
    try {
      const who = await wallet(net, address);
      const minRate = BigInt(Math.round(Number($(`#minr${i}`).value) * 1e5));
      const minFree = BigInt(Math.round(Number($(`#minf${i}`).value) * 1e7));
      say("", "Building the move and checking it against the network…");
      const o = { address: who, oldPool: p.pool.id, newPool: p.move.to.id, amount: p.amount, fromCollateral: p.collateral, toCollateral: p.collateral, minRate, minFree };
      let b = await buildMove(net, o);
      if (b.refused) {
        say("no", `${esc(explainError(b.error))}<br>Nothing was sent. <button type="button" class="ghost" id="any${i}">Send it anyway, to see the network refuse it</button>`);
        await new Promise((ok) => $(`#any${i}`).addEventListener("click", ok, { once: true }));
        b = await buildMove(net, { ...o, sendAnyway: true });
      }
      say("", "Waiting for your signature in Freighter…");
      const r = await sendSigned(net, await sign(net, b.xdr, who));
      if (r.status === "SUCCESS") say("ok", `Moved. ${txLink(net, r.hash)}. Checking again…`), setTimeout(() => runCheck(net, address), 1500);
      else say("no", `Refused by the guard, nothing moved: ${txLink(net, r.hash)}`);
    } catch (e) {
      say("no", esc(e.message ?? e));
    } finally { btn.disabled = false; }
  });
}

$("#form").addEventListener("submit", (e) => {
  e.preventDefault();
  const a = $("#addr").value.trim();
  if (!StrKey.isValidEd25519PublicKey(a) && !StrKey.isValidContract(a)) {
    out.innerHTML = `<p class="empty">That is not a Stellar address. It should start with G (an account) or C (a contract).</p>`;
    return;
  }
  runCheck($("#net").value, a);
});
document.querySelectorAll("[data-example]").forEach((b) => b.addEventListener("click", () => {
  const net = b.dataset.example;
  $("#net").value = net; $("#addr").value = NETWORKS[net].example;
  runCheck(net, NETWORKS[net].example);
}));

// ---- the testnet story, no wallet ----
const story = $("#story"), log = $("#storylog");
let running = false;
document.querySelectorAll("[data-story]").forEach((b) => b.addEventListener("click", async () => {
  story.hidden = false;
  if (b.classList.contains("chip")) story.scrollIntoView({ behavior: "smooth" });
  if (running) return;
  running = true;
  document.querySelectorAll("#story [data-story]").forEach((x) => (x.disabled = true));
  const refuse = b.dataset.story === "no";
  const dialLog = (e) => { if (e.step === "check") { const m = e.text.match(/earning ([\d.]+)%; could earn ([\d.]+)%/); if (m) setDial(BigInt(Math.round(+m[1] * 1e5)), BigInt(Math.round(+m[2] * 1e5)), "Testnet story: 500 XLM in the demo pool on ice"); } };
  log.innerHTML = `<li>${refuse ? "Asking for 1000% a year, which no pool pays." : "Asking for 95% of the rate the check shows."}</li>`;
  try {
    const r = await testnetStory({
      minRatePct: refuse ? 1000 : null,
      log: (e) => dialLog(e) || log.insertAdjacentHTML("beforeend", `<li class="${e.status === "SUCCESS" ? "up" : e.status === "FAILED" ? "down" : ""}">${esc(e.text)}${e.hash ? ` ${txLink("testnet", e.hash)}` : ""}</li>`),
    });
    log.insertAdjacentHTML("beforeend", `<li>Check this account yourself: <a href="?net=testnet&a=${r.address}#check">${short(r.address)}</a></li>`);
  } catch (e) {
    log.insertAdjacentHTML("beforeend", `<li class="down">Stopped: ${esc(e.message ?? e)}</li>`);
  } finally {
    running = false;
    document.querySelectorAll("#story [data-story]").forEach((x) => (x.disabled = false));
  }
}));

// ---- a wallet user puts testnet savings into the old pool, then checks them ----
$("#seed").addEventListener("click", async () => {
  const net = "testnet", say = (t) => $("#seedlog").insertAdjacentHTML("beforeend", `<li>${t}</li>`);
  try {
    const who = await wallet(net, null);
    const old = NETWORKS[net].pools.find((p) => p.demoOld).id;
    say(`Depositing 100 XLM as collateral from ${short(who)}…`);
    const r = await sendSigned(net, await sign(net, await buildDeposit(net, { address: who, pool: old, amount: 100n * 10_000_000n }), who));
    say(`${r.status === "SUCCESS" ? "Done" : r.status}: ${txLink(net, r.hash)}`);
    if (r.status === "SUCCESS") { $("#net").value = net; $("#addr").value = who; runCheck(net, who); $("#check").scrollIntoView({ behavior: "smooth" }); }
  } catch (e) { say(`<span class="down">${esc(e.message ?? e)}</span>`); }
});

// ---- watched pools ----
let heroSet = false;
async function loadPools(net) {
  $("#watchnet").textContent = `${net}, ${sym(net)}`;
  const body = $("#pools tbody");
  try {
    const rows = await watch(net);
    body.innerHTML = rows.map((p) => {
      const r = p.reserve;
      const fund = p.backstop?.usd == null ? "unknown" : `$${Math.round(p.backstop.usd).toLocaleString("en-US")}`;
      return `<tr class="${p.flags.length ? "flagged" : ""}"><td>${esc(p.name)}</td><td>${esc(p.statusName ?? "")}</td>
        <td class="num">${r ? rate(r.rate) : "–"}</td><td class="num">${r ? money(r.supplied, net) : "–"}</td>
        <td class="num">${r ? r.lent + "%" : "–"}</td><td class="num">${r ? money(r.free, net) : "–"}</td>
        <td class="num">${fund}</td><td class="flag">${p.flags.map(esc).join("; ")}</td></tr>`;
    }).join("");
    if (net === "mainnet") {
      const iced = rows.filter((p) => p.status >= 2 && p.reserve).sort((x, y) => (y.reserve.supplied > x.reserve.supplied ? 1 : -1))[0];
      const best = rows.filter((p) => p.status <= 1 && p.reserve).sort((x, y) => (y.reserve.rate > x.reserve.rate ? 1 : -1))[0];
      if (iced && best) {
        $("#stuck").textContent = `$${(units(iced.reserve.supplied) / 1e6).toFixed(2)}M`;
        if (!heroSet) setDial(iced.reserve.rate, best.reserve.rate, `${esc(iced.name)}, ${esc(iced.statusName)} · the best active pool pays <span class="w">${rate(best.reserve.rate)}</span>`);
      }
    }
  } catch (e) {
    body.innerHTML = `<tr><td colspan="8">Could not read the network: ${esc(e.message ?? e)}</td></tr>`;
  }
}
$("#net").addEventListener("change", () => loadPools($("#net").value));

// ---- start: a shared link opens straight on its check ----
const q = new URLSearchParams(location.search);
const startNet = q.get("net") === "testnet" ? "testnet" : "mainnet";
$("#net").value = startNet;
loadPools(startNet);
if (q.get("a")) { $("#addr").value = q.get("a"); runCheck(startNet, q.get("a")); }
