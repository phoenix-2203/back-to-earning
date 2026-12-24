// Shared by the landing page and the app: the rate dial and the light/dark switch.
import { pct } from "./b2e.js";

const $ = (s) => document.querySelector(s);
const rate = (r, dp = 2) => `${pct(r).toFixed(dp)}%`;
const SCALES = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];

/** Cold marker = rate now; needle and warm arc = rate after the move. Rates are 7-decimal BigInts. */
export function setDial(now, after, caption) {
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

export function themeToggle() {
  $("#theme")?.addEventListener("click", () => {
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const now = document.documentElement.dataset.theme ?? (dark ? "dark" : "light");
    const next = now === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("b2e-theme", next); } catch {}
  });
}
