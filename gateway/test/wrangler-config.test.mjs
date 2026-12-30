/** Wrangler does not pass `vars` and bindings down to an environment, so a missing one is silent. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createQuotaState, quotaAdmit } from "../src/limits.ts";
import { quotaConfigFromEnv } from "../src/quota-do.ts";

const text = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
const config = JSON.parse(text.replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));
const { nightly } = config.env;

test("nightly has every production var, its own channel and a share of the daily allowance", () => {
  assert.deepEqual(Object.keys(nightly.vars).sort(), Object.keys(config.vars).sort());
  assert.equal(config.vars.GATEWAY_CHANNEL, "stable");
  assert.equal(nightly.vars.GATEWAY_CHANNEL, "nightly");
  assert.ok(Number(config.vars.DAILY_BUDGET) + Number(nightly.vars.DAILY_BUDGET) <= 100_000);
});

test("nightly has its own Worker, KV namespace and Durable Object", () => {
  assert.notEqual(nightly.name, config.name);
  assert.equal(nightly.kv_namespaces[0].binding, "GATEWAY_KV");
  assert.notEqual(nightly.kv_namespaces[0].id, config.kv_namespaces[0].id);
  // No `script_name`: that would share the production object.
  assert.deepEqual(nightly.durable_objects, config.durable_objects);
  assert.deepEqual(nightly.migrations, config.migrations);
});

test("no Worker stores request URLs or traces; its own log lines stay on", () => {
  // Named environments inherit `observability`, but an override would replace it whole.
  for (const observability of [
    config.observability,
    nightly.observability ?? config.observability,
  ]) {
    assert.deepEqual(observability, {
      redact_query_string: true,
      logs: { enabled: true, invocation_logs: false },
      traces: { enabled: false },
    });
  }
  for (const worker of [config, nightly]) {
    assert.equal(worker.logpush, undefined);
    assert.equal(worker.tail_consumers, undefined);
  }
});

for (const [name, vars] of [
  ["production", config.vars],
  ["nightly", nightly.vars],
]) {
  test(`${name}: one heavy reader still leaves each of the four others a share of the day`, () => {
    const limits = quotaConfigFromEnv(vars);
    let now = Date.UTC(2026, 0, 1);
    const state = createQuotaState(now);
    const read = (userId, most) => {
      for (let served = 0; served < most; served += 1) {
        now += 260;
        const { invocation, user } = quotaAdmit(state, limits, { userId, now });
        if (invocation.budgetSpent || user?.ok !== true) return served;
      }
      return most;
    };
    assert.ok(read("heavy", Infinity) > 4 * limits.userDaily, "one reader is not held to a share");
    // Refused requests spend the day too; a client that asks again a few times takes little.
    for (let again = 0; again < limits.userDaily / 20; again += 1) read("heavy", 1);
    for (const other of ["b", "c", "d", "e"]) {
      assert.ok(read(other, limits.userDaily) >= limits.userDaily * 0.9, `${other} was cut short`);
    }
  });
}

test("without a number for the others, the share is a hard limit whatever the budget is", () => {
  for (const kept of [undefined, "", " ", "abc", "-1"]) {
    const { dailyKeptForOthers } = quotaConfigFromEnv({
      DAILY_BUDGET: "200000",
      DAILY_KEPT_FOR_OTHERS: kept,
    });
    assert.equal(dailyKeptForOthers, 200_000);
  }
});
