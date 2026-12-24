// Shared by the landing page and the app: the rate dial and the light/dark switch.
// Motion: the needle springs to the new rate, the number rolls, sparks run along the warm arc,
// and the needle tip glows. All of it is skipped when the visitor asks for reduced motion.
import { pct } from "./b2e.js";

const $ = (s) => document.querySelector(s);
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const rate = (r, dp = 2) => `${pct(r).toFixed(dp)}%`;
const SCALES = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
const CX = 280, CY = 250, R = 240;
const state = { needle: 0, cold: 0, shown: 0, fill: 0, raf: 0 };

const at = (frac, r = R) => { const t = Math.PI * (1 - frac); return [CX + r * Math.cos(t), CY - r * Math.sin(t)]; };

function spring(el, from, to) {
  if (still()) { el.style.transform = `rotate(${to}deg)`; return; }
  const d = to - from;
  el.animate([
    { transform: `rotate(${from}deg)` },
    { transform: `rotate(${to + d * 0.12}deg)`, offset: 0.55 },
    { transform: `rotate(${to - d * 0.05}deg)`, offset: 0.78 },
    { transform: `rotate(${to + d * 0.015}deg)`, offset: 0.92 },
    { transform: `rotate(${to}deg)` },
  ], { duration: 1500, easing: "cubic-bezier(.3,.7,.3,1)", fill: "forwards" });
  el.style.transform = `rotate(${to}deg)`;
}

function roll(el, from, to, fmt) {
  if (still()) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => { const k = Math.min(1, (t - t0) / 1400), e = 1 - Math.pow(1 - k, 4); el.textContent = fmt(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

// sparks: small bright dots that run from the cold end to the needle along the arc, forever
function sparks() {
  const g = $("#sparks");
  if (!g || still()) return;
  if (!g.childElementCount) g.innerHTML = Array.from({ length: 7 }, () => `<circle r="3.2"/>`).join("");
  const dots = [...g.children];
  cancelAnimationFrame(state.raf);
  const t0 = performance.now();
  const tick = (t) => {
    const span = state.fill;
    dots.forEach((d, i) => {
      const k = (((t - t0) / 2600 + i / dots.length) % 1);
      const [x, y] = at(k * span, R + (i % 2 ? 6 : -6));
      d.setAttribute("cx", x.toFixed(1)); d.setAttribute("cy", y.toFixed(1));
      d.setAttribute("opacity", (Math.sin(k * Math.PI) * 0.9).toFixed(2));
    });
    const tip = $("#tip");
    if (tip) { const [x, y] = at(span, 180); tip.setAttribute("cx", x.toFixed(1)); tip.setAttribute("cy", y.toFixed(1)); tip.setAttribute("r", (10 + 4 * Math.sin(t / 400)).toFixed(1)); }
    state.raf = requestAnimationFrame(tick);
  };
  state.raf = requestAnimationFrame(tick);
}

/** Cold marker = rate now; needle and warm arc = rate after the move. Rates are 7-decimal BigInts. */
export function setDial(now, after, caption) {
  const a = pct(after), n = pct(now);
  const max = SCALES.find((x) => x >= a * 1.25) ?? 1000;
  const frac = (v) => Math.max(0, Math.min(1, v / max));
  state.fill = frac(a);
  $("#dialfill").setAttribute("stroke-dasharray", `${(frac(a) * 100).toFixed(2)} 100`);
  spring($("#needle"), state.needle, frac(a) * 180); state.needle = frac(a) * 180;
  spring($("#coldmark"), state.cold, frac(n) * 180); state.cold = frac(n) * 180;
  roll($("#dialnum"), state.shown, a, (v) => `${v.toFixed(2)}%`); state.shown = a;
  $("#readnow").textContent = `now ${rate(now, n < 0.01 ? 4 : 2)}`;
  $("#readafter").textContent = `after the move ${rate(after)}`;
  $("#ticks").innerHTML = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const [x1, y1] = at(f, 214), [x2, y2] = at(f, 202), [tx, ty] = at(f, 186);
    const label = f === 0 || f === 0.5 || f === 1 ? `<text x="${tx.toFixed(1)}" y="${(ty + (f === 0.5 ? 4 : -6)).toFixed(1)}" text-anchor="middle">${max * f}%</text>` : "";
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" style="animation-delay:${f * 0.6}s"/>${label}`;
  }).join("");
  if (caption) $("#dialcap").innerHTML = caption;
  sparks();
}

export function themeToggle() {
  $("#theme")?.addEventListener("click", () => {
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const now = document.documentElement.dataset.theme ?? (dark ? "dark" : "light");
    const next = now === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("b2e-theme", next); } catch {}
  });
}
