/** Wrangler does not pass `vars` and bindings down to an environment, so a missing one is silent. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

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
