// The web page (../web). Same library as the command line; bundled into ../web/app.bundle.js by `npm run build:web`.
import { StrKey } from "@stellar/stellar-sdk";
import * as varial from "@stellar/varial-sdk"; // the Varial wallet, called Freighter until October 2026
import { NETWORKS, check, watch, pickExample, buildMove, buildDeposit, fundTestnet, sendSigned, testnetStory, explainError, pct, units } from "./b2e.js";
import { setDial, themeToggle } from "./dial.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sym = (net) => (net === "mainnet" ? "USDC" : "XLM");
const money = (v, net) => `${units(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${sym(net)}`;
const rate = (r, dp = 2) => `${pct(r).toFixed(dp)}%`;
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const txLink = (net, h) => `<a href="${NETWORKS[net].explorer}/tx/${h}" target="_blank" rel="noopener">${short(h)}</a>`;

themeToggle();

// ---- check ----
const out = $("#out");
/** The end of a move, shown above the fresh check: what happened, from where to where, and the transaction. */
function moved({ net, ok, amount, from, to, rateBefore, rateAfter, minRate, hash }) {
  return `<div class="done ${ok ? "" : "undone"}" role="status"><b>${ok ? "Back to earning." : "Undone. Nothing moved."}</b>
    <p>${ok ? `${money(amount, net)} left ${esc(from)} and landed in ${esc(to)}, in one signature.` : `The new pool would have paid ${rate(rateAfter)}, under the ${rate(minRate)} minimum, so the network cancelled the whole transaction.`}</p>
    <div class="was"><span><small>${ok ? "was earning" : "still in"}</small><i class="c">${ok ? rate(rateBefore) : esc(from)}</i></span><span><small>${ok ? "earns now" : "would have paid"}</small><i class="w">${rate(rateAfter)}</i></span><span><small>your minimum</small><i>${rate(minRate)}</i></span></div>
    <p>See it on the network: ${txLink(net, hash)}</p></div>`;
}

async function runCheck(net, address, done = null) {
  heroSet = true;
  out.innerHTML = `<p class="empty">Reading Blend pools on ${net}…</p>`;
  history.replaceState(null, "", `?net=${net}&a=${address}#check`);
  try {
    const r = await check(net, address);
    const unread = r.unread.length ? `<p class="empty">Could not read ${esc(r.unread.join(", "))}. Savings there would not show here; try again.</p>` : "";
    if (!r.positions.length) {
      out.innerHTML = unread || `<p class="empty">No ${sym(net)} savings for ${esc(short(address))} in the Blend pools B2E watches on ${net}.</p>`;
      return;
    }
    const landed = done && r.positions.find((p) => p.pool.id === done.toId);
    if (landed) done.rateAfter = landed.rateNow; // the rate the network shows now, not the estimate
    out.innerHTML = unread + (done ? moved(done) : "") + r.positions.map((p, i) => page(net, address, p, i)).join("") +
      `<p class="ticks"><span>Read from the network at ${new Date(r.readAt).toLocaleTimeString()}</span><span>Rates change; these are today's</span></p>`;
    r.positions.forEach((p, i) => p.move && wireMove(net, address, p, i));
    const top = r.positions.find((p) => p.move && !p.settled) ?? r.positions.find((p) => p.move);
    if (done?.ok) setDial(done.rateBefore, done.rateAfter, `${money(done.amount, net)} is back to earning`);
    else if (top?.settled) {
      setDial(top.move.rateAfter, top.rateNow, `${money(top.amount, net)} in ${esc(top.pool.name)} · already earning`);
      $("#readnow").textContent = `next best ${rate(top.move.rateAfter)}`;
      $("#readafter").textContent = `now ${rate(top.rateNow)}`;
    } else if (top) setDial(top.rateNow, top.move.rateAfter, `${money(top.amount, net)} in ${esc(top.pool.name)} · <span class="w">${top.move.yearlyDifference >= 0n ? "+" : "−"}${money(top.move.yearlyDifference < 0n ? -top.move.yearlyDifference : top.move.yearlyDifference, net)} a year</span>`);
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
  if (m && p.settled) lines.push(["Next best pool", `${rate(m.rateAfter)} a year in ${esc(m.to.name)}`]);
  else if (m) {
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
  const moveBox = !m ? `<p class="where">${esc(p.why ?? "No active pool to move to.")}</p>`
    : p.settled ? `<p class="where settled"><b>Nothing to do.</b> No other active pool B2E watches would pay these savings more right now. Rates change, so come back or bookmark this page: the address is in the link.</p>` : `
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
        : `<div class="row" style="margin:0"><button type="button" id="mv${i}">Connect Varial and move</button></div><div id="res${i}"></div>`}
    </div>`;
  return `<article class="card ${p.stopped ? "cold" : ""}">${stamp}<h3>${money(p.amount, net)}</h3><p class="where">in ${esc(p.pool.name)}, ${esc(p.pool.status)}</p>
    <dl class="lines">${lines.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>${moveBox}</article>`;
}

async function wallet(net, address) {
  if (!(await varial.isConnected()).isConnected) throw new Error("The Varial wallet (formerly Freighter) was not found in this browser. The testnet story does the same move with no wallet.");
  const acc = await varial.requestAccess();
  if (acc.error) throw new Error(String(acc.error.message ?? acc.error));
  const netd = await varial.getNetworkDetails();
  if (netd.networkPassphrase !== NETWORKS[net].passphrase) throw new Error("Switch Varial to Testnet first.");
  if (address && acc.address !== address) throw new Error(`Varial is on ${short(acc.address)}, but you checked ${short(address)}. Choose the same account.`);
  return acc.address;
}
async function sign(net, xdr, address) {
  const s = await varial.signTransaction(xdr, { networkPassphrase: NETWORKS[net].passphrase, address });
  if (s.error) throw new Error(String(s.error.message ?? s.error));
  return s.signedTxXdr;
}

function wireMove(net, address, p, i) {
  const btn = $(`#mv${i}`);
  if (!btn) return;
  const res = $(`#res${i}`);
  const say = (cls, html) => (res.innerHTML = `<p class="result ${cls}">${html}</p>`);
  const go = async (sendAnyway) => {
    btn.disabled = true;
    try {
      const who = await wallet(net, address);
      const lowest = Number($(`#minr${i}`).value), least = Number($(`#minf${i}`).value);
      if (!(lowest >= 0 && lowest <= 1000 && least >= 0)) throw new Error("Set a lowest rate from 0 to 1000 and a free cash amount of 0 or more.");
      say("", "Building the move and checking it against the network…");
      const b = await buildMove(net, {
        address: who, oldPool: p.pool.id, newPool: p.move.to.id, amount: p.amount, fromCollateral: p.collateral, toCollateral: p.collateral,
        minRate: BigInt(Math.round(lowest * 1e5)), minFree: BigInt(Math.round(least * 1e7)), sendAnyway,
      });
      if (b.refused && !sendAnyway) {
        // nothing was sent; the saver can change the minimums and press the move button again
        say("no", `${esc(explainError(b.error))}<br>Nothing was sent. Change your minimums and try again, or <button type="button" class="chip" id="any${i}">send it anyway, to see the network refuse it</button>`);
        $(`#any${i}`).addEventListener("click", () => go(true), { once: true });
        return;
      }
      say("", "Waiting for your signature in Varial…");
      const r = await sendSigned(net, await sign(net, b.xdr, who));
      if (r.status === "SUCCESS") {
        say("ok", `Moved. ${txLink(net, r.hash)}. Reading the new position…`);
        await runCheck(net, address, { net, ok: true, amount: p.amount, from: p.pool.name, to: p.move.to.name, toId: p.move.to.id, rateBefore: p.rateNow, rateAfter: p.move.rateAfter, minRate: BigInt(Math.round(lowest * 1e5)), hash: r.hash });
        $("#check").scrollIntoView({ behavior: "smooth" });
      } else if (r.status === "FAILED") say("no", `The network undid the whole transaction, so nothing moved: ${txLink(net, r.hash)}`);
      else say("", `Not confirmed yet. Look at ${txLink(net, r.hash)} before you try again.`);
    } catch (e) {
      say("no", esc(e.message ?? e));
    } finally { btn.disabled = false; }
  };
  btn.addEventListener("click", () => go(false));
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
document.querySelectorAll("[data-example]").forEach((b) => b.addEventListener("click", async () => {
  const net = b.dataset.example;
  $("#net").value = net;
  out.innerHTML = `<p class="empty">Finding an example account on ${net}…</p>`;
  const a = await pickExample(net);
  $("#addr").value = a;
  runCheck(net, a);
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
  $("#storyend").innerHTML = "";
  log.innerHTML = `<li>${refuse ? "Asking for 1000% a year, which no pool pays." : "Asking for 95% of the rate the check shows."}</li>`;
  try {
    const r = await testnetStory({
      minRatePct: refuse ? 1000 : null,
      log: (e) => dialLog(e) || log.insertAdjacentHTML("beforeend", `<li class="${e.status === "SUCCESS" ? "up" : e.status === "FAILED" ? "down" : ""}">${esc(e.text)}${e.hash ? ` ${txLink("testnet", e.hash)}` : ""}</li>`),
    });
    $("#storyend").innerHTML = moved({ net: "testnet", ok: r.move.status === "SUCCESS", ...r.facts, hash: r.move.hash });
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
    await fundTestnet(who); // free testnet XLM for a new account; does nothing if it already exists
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
    const iced = rows.filter((p) => p.status >= 2 && p.reserve).sort((x, y) => (y.reserve.supplied > x.reserve.supplied ? 1 : -1))[0];
    const best = rows.filter((p) => p.status <= 1 && p.reserve).sort((x, y) => (y.reserve.rate > x.reserve.rate ? 1 : -1))[0];
    if (iced && best && !heroSet) {
      const state = iced.name.includes(iced.statusName) ? "" : `, ${esc(iced.statusName)}`; // the demo pool's name already says it
      setDial(iced.reserve.rate, best.reserve.rate, `${esc(iced.name)}${state} · the best active pool pays <span class="w">${rate(best.reserve.rate)}</span>`);
    }
  } catch (e) {
    body.innerHTML = `<tr><td colspan="8">Could not read the network: ${esc(e.message ?? e)}</td></tr>`;
  }
}
$("#net").addEventListener("change", () => {
  if ($("#net").value === "testnet") story.hidden = false;
  loadPools($("#net").value);
});

// ---- start: a shared link opens straight on its check ----
const q = new URLSearchParams(location.search);
const startNet = q.get("net") === "testnet" ? "testnet" : "mainnet";
$("#net").value = startNet;
loadPools(startNet);
if (q.get("a")) { $("#addr").value = q.get("a"); runCheck(startNet, q.get("a")); }
else if (q.get("example")) pickExample(startNet).then((a) => { $("#addr").value = a; runCheck(startNet, a); });
if (q.get("story") === "ok" || q.get("story") === "no") document.querySelector(`#story [data-story="${q.get("story")}"]`)?.click();
