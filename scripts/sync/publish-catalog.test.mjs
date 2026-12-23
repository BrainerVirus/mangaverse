import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { runCli } from "./publish-catalog.mjs";

// The signed example from the catalogue tests, checked by the real verifier (built packages).
const golden = JSON.parse(
  readFileSync(
    new URL(
      "../../packages/extensions/src/core/__tests__/golden-source-catalog.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const ENVELOPE = JSON.stringify(golden.envelope);
const KEYS = {
  stable: [{ keyId: golden.envelope.keyId, role: "active", publicKey: golden.catalogPublicKey }],
  nightly: [],
};
const SECRET = "service-role-secret";

async function run(argv, overrides = {}) {
  const requests = [];
  let out = "";
  let err = "";
  const code = await runCli(argv, {
    env: { SUPABASE_URL: "https://project.example.test/", SUPABASE_SERVICE_ROLE_KEY: SECRET },
    keys: KEYS,
    readFile: () => ENVELOPE,
    readLocalStatus: () => ({ API_URL: "http://127.0.0.1:54321", SERVICE_ROLE_KEY: SECRET }),
    readDotEnv: () => ({}),
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return Response.json({});
    },
    stdout: (text) => (out += text),
    stderr: (text) => (err += text),
    ...overrides,
  });
  assert.ok(!`${out}${err}`.includes(SECRET), "the service key is never printed");
  return { code, out, err, requests };
}

const STABLE = ["--channel", "stable", "--file", "catalog.json"];

test("a verified envelope is uploaded with its exact text", async () => {
  const { code, out, requests } = await run(["--hosted", ...STABLE]);
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out), {
    channel: "stable",
    revision: 42,
    sources: 1,
    host: "project.example.test",
  });
  assert.equal(requests.length, 1);
  const [{ url, init }] = requests;
  assert.equal(url, "https://project.example.test/rest/v1/rpc/publish_catalog");
  assert.equal(init.headers["Content-Profile"], "sync");
  assert.equal(init.headers.Authorization, `Bearer ${SECRET}`);
  assert.deepEqual(JSON.parse(init.body), {
    p_channel: "stable",
    p_revision: 42,
    p_envelope: ENVELOPE,
  });
});

test("the upload never follows a redirect", async () => {
  const { requests } = await run(["--hosted", ...STABLE]);
  assert.equal(requests[0].init.redirect, "error");
});

test("--hosted refuses plain http before sending the key", async () => {
  const env = { SUPABASE_URL: "http://project.example.test", SUPABASE_SERVICE_ROLE_KEY: SECRET };
  const { code, err, requests } = await run(["--hosted", ...STABLE], { env });
  assert.equal(code, 1);
  assert.match(err, /https/);
  assert.equal(requests.length, 0);
});

test("without --hosted only the local stack is used", async () => {
  const { requests } = await run(STABLE);
  assert.equal(new URL(requests[0].url).host, "127.0.0.1:54321");
});

test("a catalogue the app would refuse is never uploaded", async () => {
  const altered = JSON.stringify({ ...golden.envelope, revision: 43 });
  const cases = [
    [STABLE, { readFile: () => altered }, /signature_invalid/],
    [STABLE, { readFile: () => "nope" }, /source_catalog\.invalid/],
    [["--channel", "nightly", "--file", "x"], {}, /key_unknown/],
    [["--channel", "nightly", "--file", "x"], { keys: { nightly: KEYS.stable } }, /wrong_channel/],
  ];
  for (const [argv, overrides, message] of cases) {
    const { code, err, requests } = await run(argv, overrides);
    assert.equal(code, 1);
    assert.match(err, message);
    assert.equal(requests.length, 0);
  }
});

test("a catalogue with a source the app would hide is never uploaded", async () => {
  const { generateKeyPairSync, sign } = await import("node:crypto");
  const { sealSourceCatalog } =
    await import("../../packages/extensions/dist/core/catalog/index.js");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const [source] = golden.envelope.sources;
  const envelope = await sealSourceCatalog(
    { ...golden.envelope, sources: [{ ...source, name: "" }] },
    async (bytes) => sign(null, bytes, privateKey),
  );
  const { x } = publicKey.export({ format: "jwk" });
  const { code, err, requests } = await run(STABLE, {
    readFile: () => envelope,
    keys: { stable: [{ keyId: golden.envelope.keyId, role: "active", publicKey: x }], nightly: [] },
  });
  assert.equal(code, 1);
  assert.match(err, /would hide these sources: kumo-scans \(.*source_invalid\)/);
  assert.equal(requests.length, 0);
});

test("server refusals and lost answers are reported", async () => {
  const stale = await run(STABLE, {
    fetchImpl: async () => Response.json({ code: "SG003", details: "50" }, { status: 400 }),
  });
  assert.equal(stale.code, 1);
  assert.match(stale.err, /revision 42 is not higher than the published stable revision 50/);

  const denied = await run(STABLE, {
    fetchImpl: async () => Response.json({ code: "42501" }, { status: 403 }),
  });
  assert.equal(denied.code, 1);
  assert.match(denied.err, /HTTP 403, 42501/);

  const lost = await run(STABLE, {
    fetchImpl: async () => {
      throw new Error("socket closed");
    },
  });
  assert.equal(lost.code, 1);
  assert.match(lost.err, /may or may not be published/);
});

test("bad arguments and missing hosted credentials stop before any request", async () => {
  const cases = [
    [[], {}, /--channel must be/],
    [["--channel", "beta", "--file", "x"], {}, /--channel must be/],
    [["--channel", "stable"], {}, /--file is required/],
    [["--channel", "stable", "--file"], {}, /--file needs a value/],
    [[...STABLE, "--force"], {}, /unknown argument "--force"/],
    [["--hosted", ...STABLE], { env: {} }, /SUPABASE_URL \+ SUPABASE_SERVICE_ROLE_KEY/],
  ];
  for (const [argv, overrides, message] of cases) {
    const { code, err, requests } = await run(argv, overrides);
    assert.equal(code, 1);
    assert.match(err, message);
    assert.equal(requests.length, 0);
  }
});
