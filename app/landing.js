// The landing page (../web/index.html). Live numbers and motion; bundled into ../web/landing.bundle.js.
// Every number shown is read from the network now or comes from the dated 23 Dec snapshot (docs/HOLDERS.md).
// All motion is skipped for visitors who ask for reduced motion.
import { watch, pct, units, supplyRate, afterDeposit } from "./b2e.js";
import { setDial, themeToggle } from "./dial.js";

const $ = (s) => document.querySelector(s);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const SNAPSHOT = 9_417_491;            // USDC in the old pool, 23 Dec 2026 00:00 UTC
const OVER50 = 3_999_583;              // held by the 1,281 accounts with over $50 then
const BANDS = [[83, 3, "over $5,000"], [414, 2, "$500 to $5,000"], [784, 1, "$50 to $500"]]; // count, size, label
const rate = (r, dp = 2) => `${pct(r).toFixed(dp)}%`;
const usd = (v) => `$${Math.round(v).toLocaleString("en-US")}`;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
themeToggle();

// ---------- small helpers ----------
function countUp(el, to, fmt = (v) => Math.round(v).toLocaleString("en-US"), ms = 1200) {
  if (still) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => { const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(to * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
const onView = (el, fn, threshold = 0.3) => new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { fn(); o.disconnect(); } }, { threshold }).observe(el);
const visible = (el) => { let v = true; new IntersectionObserver((e) => { v = e[0].isIntersecting; }).observe(el); return () => v; };

// ---------- headings rise in word by word ----------
document.querySelectorAll(".reveal h2").forEach((h) => {
  const words = h.textContent.trim().split(/\s+/);
  h.innerHTML = words.map((w, i) => `<span class="word" style="transition-delay:${i * 55}ms">${w}</span>`).join(" ");
});
const seen = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    en.target.classList.add("in");
    en.target.querySelectorAll("[data-count]").forEach((el) => { const n = Number(el.dataset.count); if (el.dataset.count && Number.isFinite(n)) countUp(el, n); });
    seen.unobserve(en.target);
  }
}, { threshold: 0.2 });
document.querySelectorAll(".reveal").forEach((s) => seen.observe(s));

// ---------- aurora behind the hero: cold and warm light, drawn small and scaled up ----------
(() => {
  const c = $("#aurora"); if (!c) return;
  const g = c.getContext("2d"), W = 160, H = 90; c.width = W; c.height = H;
  const on = visible(c);
  const blobs = [
    { k: "--cold", x: .22, y: .35, r: .55, sx: .00011, sy: .00017, p: 0 },
    { k: "--warm", x: .78, y: .40, r: .55, sx: .00013, sy: .00010, p: 2 },
    { k: "--cold", x: .55, y: .85, r: .40, sx: .00009, sy: .00014, p: 4 },
  ];
  const draw = (t) => {
    if (on() || still) {
      g.clearRect(0, 0, W, H);
      g.globalCompositeOperation = "lighter";
      for (const b of blobs) {
        const x = (b.x + Math.sin(t * b.sx * 6 + b.p) * 0.08) * W, y = (b.y + Math.cos(t * b.sy * 6 + b.p) * 0.1) * H;
        const gr = g.createRadialGradient(x, y, 0, x, y, b.r * W);
        gr.addColorStop(0, css(b.k) + "38"); gr.addColorStop(1, css(b.k) + "00");
        g.fillStyle = gr; g.fillRect(0, 0, W, H);
      }
    }
    if (!still) requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
})();

// ---------- live numbers: the pool on ice against the best active pool ----------
let live = null;
(async () => {
  try {
    const rows = await watch("mainnet");
    const iced = rows.filter((p) => p.status >= 2 && p.reserve).sort((x, y) => (y.reserve.supplied > x.reserve.supplied ? 1 : -1))[0];
    const best = rows.filter((p) => p.status <= 1 && p.reserve).sort((x, y) => (y.reserve.rate > x.reserve.rate ? 1 : -1))[0];
    if (!iced || !best) throw new Error("no pools read");
    // if all 1,281 moved together: the new pool's rate after their own deposits land
    const all = BigInt(OVER50) * 10_000_000n;
    const rateAll = supplyRate(best.reserve.cfg, afterDeposit(best.reserve.data, all), best.bstopRate);
    live = { usd: units(iced.reserve.supplied), rate: iced.reserve.rate, best: best.reserve.rate, rateAll, bestName: best.name };
    setDial(iced.reserve.rate, best.reserve.rate, `${iced.name}, ${iced.statusName}, pays <span class="c">${rate(iced.reserve.rate, 4)}</span> · the best active pool pays <span class="w">${rate(best.reserve.rate)}</span>`);
    // the "how to use" preview: the example account's 7,601.40 USDC at the rates read just now
    const eg = 76_014_000_000n, egRate = supplyRate(best.reserve.cfg, afterDeposit(best.reserve.data, eg), best.bstopRate);
    $("#useold").textContent = rate(iced.reserve.rate, 4);
    $("#usenew").textContent = rate(egRate);
    $("#usegain").textContent = `+${Math.round(units(eg) * (pct(egRate) - pct(iced.reserve.rate)) / 100)} USDC a year`;
    $("#usemin").textContent = `min ${(pct(egRate) * 0.95).toFixed(2)}%`;
    $("#stuckrate").textContent = rate(iced.reserve.rate, 4);
    $("#bestrate").textContent = rate(best.reserve.rate);
    $("#nowyear").textContent = usd(OVER50 * pct(iced.reserve.rate) / 100);
    const drained = SNAPSHOT - live.usd;
    $("#drained").innerHTML = `now: <b>$${(live.usd / 1e6).toFixed(2)}M</b> · ${drained >= 0 ? "−" : "+"}$${(Math.abs(drained) / 1e6).toFixed(2)}M since`;
    onView($("#problem"), () => {
      countUp($("#stuck"), live.usd, (v) => `$${(v / 1e6).toFixed(2)}M`, 1600);
      $("#barfill").style.width = `${Math.min(100, (live.usd / SNAPSHOT) * 100).toFixed(1)}%`;
    }, 0.25);
  } catch {
    $("#dialcap").textContent = "Could not read the network just now. The app has the same check.";
    for (const id of ["#stuck", "#stuckrate", "#bestrate", "#drained", "#nowyear"]) $(id).textContent = "unknown";
  }
})();

// ---------- 1,281 frozen accounts: snow that settles, then thaws on request ----------
(() => {
  const c = $("#snow"); if (!c) return;
  const g = c.getContext("2d"), tip = $("#snowtip");
  const dpr = Math.min(2, devicePixelRatio || 1);
  let W = 0, H = 0, dots = [], warm = 0, warmTo = 0, t0 = 0, started = false;
  let R = [0, 2.6, 4.2, 6.6];
  function layout() {
    W = c.clientWidth; const cell = W < 520 ? 11 : 15, cols = Math.floor(W / cell);
    R = [0, 2.6, 4.2, 6.6].map((r) => (r * cell) / 15);
    const list = BANDS.flatMap(([n, s, label]) => Array.from({ length: n }, () => ({ s, label })));
    H = Math.ceil(list.length / cols) * cell + 8;
    c.width = W * dpr; c.height = H * dpr; c.style.height = `${H}px`; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    dots = list.map((d, i) => {
      const old = dots[i];
      return { ...d, tx: (i % cols) * cell + cell / 2, ty: Math.floor(i / cols) * cell + cell / 2 + 4,
        sx: old?.sx ?? Math.random() * W, delay: old?.delay ?? Math.random() * 1400 + (i / list.length) * 900, sway: Math.random() * 6.28, wave: (i % cols) / cols };
    });
  }
  layout(); addEventListener("resize", layout);
  const on = visible(c);
  function frame(t) {
    if (!t0) t0 = t;
    warm += (warmTo - warm) * 0.04;
    if (on() || still) {
      g.clearRect(0, 0, W, H);
      const cold = css("--cold"), hot = css("--warm");
      for (const d of dots) {
        const k = still ? 1 : Math.min(1, Math.max(0, (t - t0 - d.delay) / 1100));
        const e = 1 - Math.pow(1 - k, 3);
        const x = d.sx + (d.tx - d.sx) * e + Math.sin(t / 500 + d.sway) * 6 * (1 - e);
        const y = -20 + (d.ty + 20) * e;
        // thaw sweeps left to right; thawed dots lift a little and glow
        const w = Math.min(1, Math.max(0, warm * 1.6 - d.wave * 0.6));
        const lift = still ? 0 : Math.sin(t / 380 + d.sway) * 1.2 * w;
        g.globalAlpha = 0.35 + 0.65 * e * (0.8 + 0.2 * Math.sin(t / 700 + d.sway * 3));
        g.fillStyle = w > 0.5 ? hot : cold;
        if (w > 0.5) { g.shadowColor = hot; g.shadowBlur = 8 * w; } else g.shadowBlur = 0;
        g.beginPath(); g.arc(x, y - lift * 2, R[d.s], 0, 6.283); g.fill();
      }
      g.globalAlpha = 1; g.shadowBlur = 0;
    }
    if (!still) requestAnimationFrame(frame);
  }
  onView(c, () => { if (!started) { started = true; requestAnimationFrame(frame); } }, 0.15);

  c.addEventListener("pointermove", (ev) => {
    const r = c.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    let best = null, bd = 144;
    for (const d of dots) { const dd = (d.tx - x) ** 2 + (d.ty - y) ** 2; if (dd < bd) { bd = dd; best = d; } }
    if (!best) { tip.hidden = true; return; }
    tip.hidden = false; tip.textContent = `One account · ${best.label} · 23 Dec`;
    tip.style.left = `${Math.min(best.tx, W - 200)}px`; tip.style.top = `${best.ty - 34}px`;
  });
  c.addEventListener("pointerleave", () => (tip.hidden = true));

  $("#thaw").addEventListener("click", () => {
    warmTo = warmTo ? 0 : 1;
    $("#thaw").textContent = warmTo ? "Back to frozen" : "What if they all moved?";
    if (!warmTo || !live) { $("#thawline").innerHTML = `Together they held <b>$3,999,583</b> on 23 Dec, earning <b class="c">${live ? usd(OVER50 * pct(live.rate) / 100) : "…"}</b> a year.`; return; }
    const gain = OVER50 * (pct(live.rateAll) - pct(live.rate)) / 100;
    $("#thawline").innerHTML = `Moved together into ${live.bestName}, its rate would drop from ${rate(live.best)} to <b class="w">${rate(live.rateAll)}</b> because of their own $4M. They would still earn about <b class="w" id="gain">$0</b> a year more, between them.`;
    countUp($("#gain"), gain, usd, 1600);
  });
})();

// ---------- the replay: two real testnet moves through the guard ----------
const ENDS = {
  ok: { min: 173.69, rate: 182.83, pass: [true, true],
    cap: `500 XLM in a testnet pool on ice. Minimum set to 95% of the rate shown: 173.69%. The active pool would pay 182.83%, so both checks pass and the money lands. <a href="https://stellar.expert/explorer/testnet/tx/0887c8135f1aa6422939c46b41597569c2d987627feb68162f0957e282453ee0" target="_blank" rel="noopener">See the transaction</a>` },
  no: { min: 1000, rate: 182.83, pass: [false, true],
    cap: `Same 500 XLM, but the minimum is 1000% a year. The rate falls short, the transaction is undone, and the money never left the old pool. <a href="https://stellar.expert/explorer/testnet/tx/8337346148de48d47fd7db40396502aacff376c0ffd02ddaaa8fd6e5432afddd" target="_blank" rel="noopener">See the refused transaction</a>` },
};
let current = "ok", token = 0;
const coin = $("#coin"), trailG = $("#trail"), ripG = $("#ripples"), ck = [$("#ck1"), $("#ck2")];
const sleep = (ms) => new Promise((r) => setTimeout(r, still ? 0 : ms));
const xOf = () => new DOMMatrixReadOnly(getComputedStyle(coin).transform).m41;
let trailOn = false;
function trail() {
  if (still) return;
  const tick = () => {
    if (!trailOn) return;
    const x = 140 + xOf();
    trailG.insertAdjacentHTML("beforeend", `<circle class="trailing${coin.classList.contains("back") ? " cold" : ""}" cx="${x.toFixed(1)}" cy="262" r="16"/>`);
    const last = trailG.lastElementChild;
    last.animate([{ opacity: 0.45, r: 16 }, { opacity: 0, r: 4 }], { duration: 650, easing: "ease-out", fill: "forwards" }).finished.then(() => last.remove());
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
async function glide(x, ms) {
  if (still) { coin.style.transform = `translateX(${x}px)`; return; }
  trailOn = true; trail();
  const from = xOf();
  await coin.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${x}px)` }], { duration: ms, easing: "cubic-bezier(.55,0,.25,1)", fill: "forwards" }).finished;
  coin.style.transform = `translateX(${x}px)`; trailOn = false;
}
function ripple(x) {
  if (still) return;
  for (let i = 0; i < 3; i++) {
    ripG.insertAdjacentHTML("beforeend", `<circle class="ripple" cx="${x}" cy="262" r="24"/>`);
    const el = ripG.lastElementChild;
    el.animate([{ r: 24, opacity: 0.7 }, { r: 90, opacity: 0 }], { duration: 1200, delay: i * 180, easing: "ease-out", fill: "forwards" }).finished.then(() => el.remove());
  }
}
async function play(end) {
  const me = ++token, e = ENDS[end], gone = () => me !== token;
  coin.getAnimations().forEach((a) => a.cancel()); trailOn = false; trailG.innerHTML = ""; ripG.innerHTML = "";
  coin.style.transform = "translateX(0)"; coin.classList.remove("back", "landed");
  $("#guardnode").classList.remove("pass", "fail", "shake"); $("#oldnode").classList.remove("cracked");
  $("#stamp").setAttribute("opacity", "0"); $("#scan").setAttribute("opacity", "0");
  ck.forEach((c, i) => { c.textContent = `○ ${i ? "free cash" : "rate"} ≥ your minimum`; c.classList.remove("ok", "bad"); });
  const scale = Math.max(e.rate, e.min) * 1.12, bar = $("#ratebar");
  bar.getAnimations().forEach((a) => a.cancel()); bar.setAttribute("width", "0"); bar.classList.remove("short");
  const mx = (326 + 248 * (e.min / scale)).toFixed(1);
  $("#minmark").setAttribute("x1", mx); $("#minmark").setAttribute("x2", mx);
  $("#minline").textContent = `rate ${e.rate.toFixed(2)}% · minimum ${e.min.toFixed(2)}%`;
  $("#flowcap").innerHTML = e.cap;

  await sleep(500); if (gone()) return;
  $("#oldnode").classList.add("cracked");                     // the frost breaks as the money leaves
  await sleep(450); if (gone()) return;
  await glide(310, 1000); if (gone()) return;
  // the guard scans, then fills the rate bar towards the minimum line
  $("#scan").setAttribute("opacity", "1");
  if (!still) $("#scan").animate([{ transform: "translateX(0)" }, { transform: "translateX(380px)" }], { duration: 1100, easing: "ease-in-out", iterations: 2 });
  const target = 248 * (e.rate / scale);
  if (!still) await bar.animate([{ width: "0px" }, { width: `${target}px` }], { duration: 1300, easing: "cubic-bezier(.3,.8,.3,1)", fill: "forwards" }).finished;
  bar.setAttribute("width", target.toFixed(1)); if (gone()) return;
  for (let i = 0; i < 2; i++) {
    ck[i].textContent = `${e.pass[i] ? "✓" : "✗"} ${i ? "free cash" : "rate"} ≥ your minimum`;
    ck[i].classList.add(e.pass[i] ? "ok" : "bad");
    if (!e.pass[i]) bar.classList.add("short");
    await sleep(380); if (gone()) return;
  }
  $("#scan").setAttribute("opacity", "0");
  if (e.pass.every(Boolean)) {
    $("#guardnode").classList.add("pass");
    await glide(620, 1000); if (gone()) return;
    coin.classList.add("landed"); ripple(760);
  } else {
    $("#guardnode").classList.add("fail", "shake");
    $("#stamp").setAttribute("opacity", "1");
    if (!still) $("#stamp").animate([{ opacity: 0, transform: "scale(1.8)" }, { opacity: 1, transform: "scale(1)" }], { duration: 380, easing: "cubic-bezier(.2,1.6,.4,1)" });
    await sleep(500); if (gone()) return;
    coin.classList.add("back");
    await glide(0, 1300); if (gone()) return;                 // rewinds along its own trail
    $("#oldnode").classList.remove("cracked");                // nothing left the old pool: it is as it was
  }
}
onView($("#replay"), () => play(current), 0.35);
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => { x.classList.toggle("on", x === t); x.setAttribute("aria-selected", x === t); });
  current = t.dataset.end; play(current);
}));
$("#replaybtn").addEventListener("click", () => play(current));
