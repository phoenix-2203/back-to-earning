// The landing page (../web/index.html). Live numbers and motion; bundled into ../web/landing.bundle.js.
import { watch, pct, units } from "./b2e.js";
import { setDial, themeToggle } from "./dial.js";

const $ = (s) => document.querySelector(s);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const SNAPSHOT = 9_417_491; // USDC in the old pool on 23 Dec 2026, 00:00 UTC (docs/HOLDERS.md)
const rate = (r, dp = 2) => `${pct(r).toFixed(dp)}%`;
themeToggle();

// ---- count a number up when it comes into view ----
function countUp(el, to, fmt = (v) => Math.round(v).toLocaleString("en-US")) {
  if (still) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 1100;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(to * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---- reveal sections, start counters and the replay when they scroll into view ----
const seen = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    en.target.classList.add("in");
    en.target.querySelectorAll("[data-count]").forEach((el) => {
      const n = Number(el.dataset.count);
      if (Number.isFinite(n) && el.dataset.count !== "") countUp(el, n);
    });
    if (en.target.id === "replay") play(current);
    seen.unobserve(en.target);
  }
}, { threshold: 0.25 });
document.querySelectorAll(".reveal").forEach((s) => seen.observe(s));

// ---- live: the pool on ice against the best active pool ----
let live = null;
(async () => {
  try {
    const rows = await watch("mainnet");
    const iced = rows.filter((p) => p.status >= 2 && p.reserve).sort((x, y) => (y.reserve.supplied > x.reserve.supplied ? 1 : -1))[0];
    const best = rows.filter((p) => p.status <= 1 && p.reserve).sort((x, y) => (y.reserve.rate > x.reserve.rate ? 1 : -1))[0];
    if (!iced || !best) throw new Error("no pools read");
    live = { usd: units(iced.reserve.supplied), rate: iced.reserve.rate, best: best.reserve.rate };
    setDial(iced.reserve.rate, best.reserve.rate, `${iced.name}, ${iced.statusName}, pays <span class="c">${rate(iced.reserve.rate, 4)}</span> · the best active pool pays <span class="w">${rate(best.reserve.rate)}</span>`);
    $("#stuckrate").textContent = rate(iced.reserve.rate, 4);
    $("#bestrate").textContent = rate(best.reserve.rate);
    const drained = SNAPSHOT - live.usd;
    $("#drained").innerHTML = `now: <b>$${(live.usd / 1e6).toFixed(2)}M</b> · ${drained >= 0 ? "−" : "+"}$${(Math.abs(drained) / 1e6).toFixed(2)}M since`;
    const fill = () => { countUp($("#stuck"), live.usd, (v) => `$${(v / 1e6).toFixed(2)}M`); $("#barfill").style.width = `${Math.min(100, (live.usd / SNAPSHOT) * 100).toFixed(1)}%`; };
    const prob = $("#problem");
    if (prob.classList.contains("in")) fill();
    else new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { fill(); o.disconnect(); } }, { threshold: 0.25 }).observe(prob);
  } catch (e) {
    $("#dialcap").textContent = "Could not read the network just now. The app has the same check.";
    for (const id of ["#stuck", "#stuckrate", "#bestrate", "#drained"]) $(id).textContent = "unknown";
  }
})();

// ---- the replay: two real testnet moves through the guard ----
const ENDS = {
  ok: { min: "minimum 173.69%", oldr: "0.00% a year", newr: "182.83% a year", pass: [true, true],
    cap: `500 XLM in a testnet pool on ice. Minimum set to 95% of the rate shown: 173.69%. The active pool would pay 182.83%, so both checks pass and the money lands. <a href="https://stellar.expert/explorer/testnet/tx/0887c8135f1aa6422939c46b41597569c2d987627feb68162f0957e282453ee0" target="_blank" rel="noopener">See the transaction</a>` },
  no: { min: "minimum 1000.00%", oldr: "0.00% a year", newr: "182.83% a year", pass: [false, true],
    cap: `Same 500 XLM, but the minimum is 1000% a year. The rate check fails, the transaction is undone, and the money never left the old pool. <a href="https://stellar.expert/explorer/testnet/tx/8337346148de48d47fd7db40396502aacff376c0ffd02ddaaa8fd6e5432afddd" target="_blank" rel="noopener">See the refused transaction</a>` },
};
let current = "ok", runs = [];
const coin = $("#coin"), guard = $("#guardnode"), ck = [$("#ck1"), $("#ck2")];
const wait = (ms) => new Promise((r) => runs.push(setTimeout(r, still ? 0 : ms)));
const move = (x, ms) => {
  if (still) { coin.style.transform = `translateX(${x}px)`; return Promise.resolve(); }
  return coin.animate([{ transform: getComputedStyle(coin).transform === "none" ? "translateX(0)" : getComputedStyle(coin).transform }, { transform: `translateX(${x}px)` }],
    { duration: ms, easing: "cubic-bezier(.5,0,.2,1)", fill: "forwards" }).finished.then(() => { coin.style.transform = `translateX(${x}px)`; });
};
async function play(end) {
  runs.forEach(clearTimeout); runs = []; coin.getAnimations().forEach((a) => a.cancel());
  const e = ENDS[end], token = Symbol(); play.token = token;
  coin.style.transform = "translateX(0)"; coin.classList.remove("back", "landed");
  guard.classList.remove("pass", "fail");
  ck.forEach((c, i) => { c.textContent = `○ ${i ? "free cash" : "rate"} ≥ your minimum`; c.classList.remove("ok", "bad"); });
  $("#minline").textContent = e.min; $("#oldrate").textContent = e.oldr; $("#newrate").textContent = e.newr;
  $("#flowcap").innerHTML = e.cap;
  await wait(400); if (play.token !== token) return;
  await move(310, 900); if (play.token !== token) return;
  for (let i = 0; i < 2; i++) {
    await wait(450); if (play.token !== token) return;
    ck[i].textContent = `${e.pass[i] ? "✓" : "✗"} ${i ? "free cash" : "rate"} ≥ your minimum`;
    ck[i].classList.add(e.pass[i] ? "ok" : "bad");
  }
  await wait(350); if (play.token !== token) return;
  if (e.pass.every(Boolean)) { guard.classList.add("pass"); await move(620, 900); coin.classList.add("landed"); }
  else { guard.classList.add("fail"); coin.classList.add("back"); await move(0, 700); }
}
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => { x.classList.toggle("on", x === t); x.setAttribute("aria-selected", x === t); });
  current = t.dataset.end; play(current);
}));
$("#replaybtn").addEventListener("click", () => play(current));
