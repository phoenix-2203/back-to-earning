#!/usr/bin/env node
// An example built only on B2E's public functions: one message for each address
// whose savings stopped earning. Run it on a schedule and send the lines
// wherever your users are (email, chat, a push message).
//
//   node examples/savings-alert.js G... C...
import { pathToFileURL } from "node:url";
import { check, pct, units } from "b2e";

/** The messages for one result of check(). No network, so it is easy to test. */
export function alertsFor(report) {
  const out = report.unread.map((pool) => ({ level: "unknown", text: `${pool} could not be read, so nothing is known about savings there` }));
  for (const p of report.positions) {
    if (!p.stopped) continue;
    const now = `${units(p.amount).toFixed(2)} in ${p.pool.name} (${p.pool.status}) earns ${pct(p.rateNow).toFixed(4)}% a year`;
    const next = p.hasLoan ? "there is a loan against it, so B2E can't move it"
      : p.move && p.move.rateAfter > p.rateNow ? `${p.move.to.name} would pay ${pct(p.move.rateAfter).toFixed(2)}% at today's rates, which change`
      : "no watched pool would pay more now";
    out.push({ level: "stopped", text: `${now}; ${next}` });
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const addresses = process.argv.slice(2);
  if (!addresses.length) { console.error("usage: node examples/savings-alert.js <address> [more addresses]"); process.exit(1); }
  for (const a of addresses) {
    try {
      const alerts = alertsFor(await check("mainnet", a));
      if (!alerts.length) console.log(`${a}: nothing to report`);
      for (const x of alerts) console.log(`${a}: ${x.level}: ${x.text}`);
    } catch (e) { console.log(`${a}: unknown: ${e.message ?? e}`); process.exitCode = 1; }
  }
}
