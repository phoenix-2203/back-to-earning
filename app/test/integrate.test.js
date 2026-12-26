// What other projects rely on: the package's entry point, the example, and the guide's code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as b2e from "b2e";
import { unreadPools } from "../b2e.js";
import { alertsFor } from "../examples/savings-alert.js";

const guide = readFileSync(new URL("../../INTEGRATE.md", import.meta.url), "utf8");

test("every public function is in the guide, and the guide's code imports only public functions", () => {
  for (const name of Object.keys(b2e)) assert.ok(guide.includes(`\`${name}`), `${name} is not in INTEGRATE.md`);
  const imports = [...guide.matchAll(/import \{([^}]+)\} from "b2e"/g)];
  assert.ok(imports.length >= 3);
  for (const [, list] of imports) for (const n of list.split(",")) assert.ok(n.trim() in b2e, `${n.trim()} is not exported`);
});

test("moves on mainnet are refused before anything is built", async () => {
  await assert.rejects(b2e.buildMove("mainnet", {}), /moves are off on mainnet/);
});

const position = (over) => ({
  pool: { name: "Old pool", status: "on ice" }, amount: 76_014_000_000n, rateNow: 57n, stopped: true, hasLoan: false,
  move: { to: { name: "New pool" }, rateAfter: 577_000n }, ...over,
});

test("the alert example speaks up for savings that stopped earning, and only for those", () => {
  const texts = (positions, unread = []) => alertsFor({ positions, unread }).map((x) => `${x.level}: ${x.text}`);
  assert.deepEqual(texts([position()]), ["stopped: 7601.40 in Old pool (on ice) earns 0.0006% a year; New pool would pay 5.77% at today's rates, which change"]);
  assert.match(texts([position({ hasLoan: true, move: null })])[0], /loan against it/);
  assert.match(texts([position({ move: null })])[0], /no watched pool would pay more/);
  assert.deepEqual(texts([position({ stopped: false })]), []);
});

test("a pool that could not be read is reported as unknown, not as empty", () => {
  assert.deepEqual(unreadPools([{ name: "A" }, { name: "B", error: "timeout" }]), ["B"]);
  assert.equal(alertsFor({ positions: [], unread: ["B"] })[0].level, "unknown");
});
