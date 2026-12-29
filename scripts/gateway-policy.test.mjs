import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import deployedPolicy from "../gateway/policy.json" with { type: "json" };
import { documentDigest } from "../gateway/src/canonical.ts";
import { resolveTrustRoot } from "../gateway/src/policy-artifact.ts";
import { verifyPolicyBundle } from "../gateway/src/policy-bundle.ts";
import {
  checkRevisions,
  draft,
  draftDocument,
  parseCommand,
  PolicyStop,
  promote,
  readKvRevision,
  sign,
} from "./gateway-policy.mjs";

const CLI_PATH = fileURLToPath(new URL("./gateway-policy.mjs", import.meta.url));

// A git hook sets these, and they would point git at this repository instead of the test's own.
for (const name of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) delete process.env[name];

const request = (url, params = {}) => ({
  method: "GET",
  url,
  params,
  headers: { accept: "text/html" },
  timeoutMs: 20_000,
});
const id = { type: "string", minLength: 1, maxLength: 99 };
const operation = (url, params, map) => ({
  response: "html",
  request: request(url, params),
  language: { mode: "none" },
  items: "body",
  map,
});
const RECIPE = {
  schemaVersion: 2,
  id: "kumo",
  name: "Kumo",
  version: "1.0.0",
  source: "https://kumo.example",
  domains: ["kumo.example", "*.kumo-cdn.example"],
  languages: ["es"],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ["search", "detail", "chapters", "pages"],
  operations: {
    search: {
      ...operation(
        "https://kumo.example/?s={query}&n={limit}&from={offset}",
        {
          query: { type: "string", required: true },
          page: { type: "integer", default: 1 },
          limit: { type: "integer", default: 20 },
          offset: { type: "integer", default: 0 },
        },
        { mangaId: { selector: "a", attr: "href" }, title: { selector: "a" } },
      ),
      pagination: { mode: "offset", pageParam: "page", limitParam: "limit", offsetParam: "offset" },
    },
    detail: operation(
      "https://kumo.example/m/{mangaId}",
      { mangaId: id },
      {
        mangaId: { selector: "a", attr: "href" },
        title: { selector: "h1" },
      },
    ),
    chapters: operation(
      "https://kumo.example/m/{mangaId}/list",
      { mangaId: id },
      {
        chapterId: { selector: "a", attr: "href" },
        title: { selector: "a" },
        index: { selector: "a", transform: "number" },
      },
    ),
    pages: operation(
      "https://kumo.example/m/{mangaId}/{chapterId}",
      { mangaId: id, chapterId: id },
      { imageUrl: { selector: "img", attr: "src" } },
    ),
  },
};
const FLAGS = { "image-host": ["*.kumo-cdn.example"], "image-path": ["/{*path}"], referer: false };

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "gateway-policy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const keyFile = join(dir, "test-key.pem");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  writeFileSync(keyFile, pem, { mode: 0o600 });
  const deployed = {
    policyVersion: 1,
    revision: 3,
    minimumClientVersion: 2,
    bundleKeys: ["test-key"],
    publisherKeys: [
      {
        keyId: "test-key",
        publisherId: "mangaverse",
        algorithm: "Ed25519",
        publicKey: publicKey.export({ format: "jwk" }).x,
        status: "active",
      },
    ],
    revokedKeys: [],
    revokedDigests: [],
    entries: [],
  };
  const recipeFile = join(dir, "kumo.recipe.json");
  writeFileSync(join(dir, "policy.json"), JSON.stringify(deployed));
  writeFileSync(recipeFile, JSON.stringify(RECIPE));
  const lines = [];
  const read = (name) => JSON.parse(readFileSync(join(dir, name), "utf8"));
  const git = (...args) => {
    const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    execFileSync("git", [...identity, "-c", "commit.gpgsign=false", ...args], { cwd: dir });
  };
  const base = { gatewayDir: dir, channel: "stable", log: (line) => lines.push(line) };
  return {
    dir,
    keyFile,
    pem,
    deployed,
    read,
    output: () => lines.join("\n"),
    /** What was logged since the last call. */
    fresh: () => lines.splice(0).join("\n"),
    /** Applies `change` to a policy file. */
    edit(change, name = "policy.json") {
      const policy = read(name);
      change(policy);
      writeFileSync(join(dir, name), JSON.stringify(policy));
    },
    /** Makes the policy files on disk the ones on origin/main. */
    commitToMain() {
      git("init", "--quiet");
      git("add", "--", "*.json");
      git("commit", "--quiet", "--no-verify", "--message", "policy");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
    },
    check: () => checkRevisions(base),
    draft: (options) => draft({ ...base, recipeFile, flags: FLAGS, ...options }),
    sign: (options) => sign({ ...base, keyFile, ask: async () => "yes", ...options }),
    signCi: (options) =>
      sign({
        ...base,
        keyEnv: "GATEWAY_SIGNING_KEY",
        env: { GATEWAY_SIGNING_KEY: pem },
        yes: true,
        writePolicy: false,
        ...options,
      }),
    promote: () => promote({ ...base, providerId: "kumo" }),
    async verify(channel = "stable", bundlePath = join(dir, ".policy", `${channel}.json`)) {
      const root = await resolveTrustRoot(deployed);
      const text = readFileSync(bundlePath, "utf8");
      const trust = { channel, trustRoot: root.value, bundleKeys: ["test-key"], nowMs: Date.now() };
      return verifyPolicyBundle(text, trust);
    },
  };
}

test("a draft holds the recipe's requests and only the parameters its URLs use", () => {
  const document = draftDocument(RECIPE, {
    imageHosts: ["*.kumo-cdn.example"],
    imagePaths: ["/covers/{file}"],
    redirects: ["kumo.example https://img.kumo-cdn.example/covers/{file}"],
    referer: true,
  });
  assert.deepEqual(document.operations.search, {
    response: "html",
    contentTypes: ["text/html"],
    request: {
      method: "GET",
      url: "https://kumo.example/?s={query}&n={limit}&from={offset}",
      headers: { accept: "text/html" },
      params: {
        query: { type: "string" },
        limit: { type: "integer" },
        offset: { type: "integer" },
      },
    },
  });
  assert.deepEqual(document.resources.page, {
    origins: ["https://*.kumo-cdn.example"],
    pathTemplates: ["/covers/{file}"],
    contentTypes: ["image/*"],
    imageReferer: "origin",
  });
  assert.equal(document.redirects[0].to, "https://img.kumo-cdn.example");
  assert.equal(document.limits.timeoutMs, 20_000);
});

test("a draft refuses hosts the recipe does not declare, and private ones", () => {
  const answers = { imagePaths: ["/{*path}"], redirects: [], referer: false };
  for (const host of ["elsewhere.example", "127.0.0.1", "localhost", "*.example"]) {
    assert.throws(
      () => draftDocument(RECIPE, { ...answers, imageHosts: [host] }),
      PolicyStop,
      host,
    );
  }
  const put = structuredClone(RECIPE);
  put.operations.search.request.method = "PUT";
  assert.throws(
    () => draftDocument(put, { ...answers, imageHosts: ["kumo.example"] }),
    /only GET or POST is allowed/,
  );

  // Reviewed POST operations (Madara form POST + X-Requested-With + body param constraints) draft cleanly.
  const madara = structuredClone(RECIPE);
  madara.operations.chapters.request = {
    method: "POST",
    url: "https://kumo.example/m/{mangaId}/ajax/chapters/",
    headers: { "x-requested-with": "XMLHttpRequest" },
    params: {
      mangaId: id,
      page: { type: "integer", min: 1, max: 20, default: 1 },
    },
    body: {
      kind: "form",
      fields: { action: "manga_get_chapters", page: { param: "page" } },
    },
  };
  const drafted = draftDocument(madara, { ...answers, imageHosts: ["kumo.example"] });
  assert.deepEqual(drafted.operations.chapters.request, {
    method: "POST",
    url: "https://kumo.example/m/{mangaId}/ajax/chapters/",
    headers: { "x-requested-with": "XMLHttpRequest" },
    body: {
      kind: "form",
      fields: { action: "manga_get_chapters", page: { param: "page" } },
    },
    params: {
      mangaId: { type: "string" },
      page: { type: "integer", min: 1, max: 20 },
    },
  });
});

test("without a terminal, a missing answer stops the draft and names the flags", async (t) => {
  const w = workspace(t);
  await assert.rejects(w.draft({ flags: {} }), /--image-host, --image-path, --referer/);
  assert.deepEqual(w.read("policy.json"), w.deployed);
});

test("in a terminal, the draft asks for what is missing", async (t) => {
  const w = workspace(t);
  const answers = ["kumo.example, *.kumo-cdn.example", "/{*path}", "", "y"];
  await w.draft({ flags: {}, ask: async () => answers.shift() });
  const { document } = w.read("policy.json").entries[0];
  assert.deepEqual(document.resources.cover.origins, [
    "https://kumo.example",
    "https://*.kumo-cdn.example",
  ]);
  assert.equal(document.imageReferer, "origin");
  assert.equal(answers.length, 0);
});

test("draft, then sign, gives a bundle the Worker accepts", async (t) => {
  const w = workspace(t);
  await w.draft();
  await w.draft();
  assert.equal(w.read("policy.json").entries.length, 1, "a second draft replaces the first");
  await w.sign();
  const result = await w.verify();
  assert.equal(result.ok, true);
  assert.equal(result.revision, 4);
  const [entry] = (await result.registry.summary()).entries;
  assert.equal(entry.providerId, "kumo");
  assert.equal(entry.digest, await documentDigest(w.read("policy.json").entries[0].document));
  assert.equal(w.read("policy.json").revision, 4);
  assert.match(w.output(), /kv key put policy:active .*--remote$/m);
  await assert.rejects(w.draft(), /already has exactly this policy/);
});

test("sign changes nothing without a yes, the right key or a private key file", async (t) => {
  const w = workspace(t);
  await w.draft();
  const before = w.read("policy.json");
  const stranger = join(w.dir, "other.pem");
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(stranger, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  await assert.rejects(w.sign({ ask: async () => "" }), /Nothing was signed/);
  await assert.rejects(w.sign({ keyFile: stranger }), /is not one of: test-key/);
  await assert.rejects(w.sign({ revision: 3 }), /4 or higher/);
  chmodSync(w.keyFile, 0o644);
  await assert.rejects(w.sign(), /chmod 600/);
  assert.deepEqual(w.read("policy.json"), before);
  assert.equal(existsSync(join(w.dir, ".policy")), false);
});

test("sign refuses an entry the Worker would drop", async (t) => {
  const w = workspace(t);
  await w.draft();
  const policy = w.read("policy.json");
  policy.entries[0].document.domains = ["127.0.0.1"];
  writeFileSync(join(w.dir, "policy.json"), JSON.stringify(policy));
  await assert.rejects(w.sign(), /would refuse these entries: kumo/);
});

test("a source goes to nightly first and is promoted with the same digest", async (t) => {
  const w = workspace(t);
  await w.draft({ channel: "nightly" });
  await assert.rejects(w.promote(), /nothing new and signed/);
  await w.sign({ channel: "nightly" });
  assert.deepEqual(w.read("policy.json"), w.deployed, "stable is untouched");
  assert.equal((await w.verify("nightly")).ok, true);
  assert.match(w.output(), /--remote --env nightly$/m);
  await w.promote();
  await w.sign();
  const digests = async (channel) =>
    (await (await w.verify(channel)).registry.summary()).entries.map((entry) => entry.digest);
  assert.deepEqual(await digests("stable"), await digests("nightly"));
});

test("after a promote, sign shows the hosts it is about to open", async (t) => {
  const w = workspace(t);
  await w.sign();
  await w.draft({ channel: "nightly" });
  await w.sign({ channel: "nightly" });
  await w.promote();
  w.fresh();
  await w.sign();
  const output = w.fresh();
  assert.doesNotMatch(output, /No changes|No new entries/);
  assert.match(output, /Compared with the last signed bundle \(revision 4\)/);
  assert.match(output, /Opened:\nkumo 1\.0\.0 \(revision 1\)\n {2}hosts: +kumo\.example/);
  assert.match(output, /Hosts opened: kumo\.example, \*\.kumo-cdn\.example/);
  await w.sign();
  assert.match(w.fresh(), /No changes/);
});

test("sign lists every entry when there is nothing to compare with", async (t) => {
  const w = workspace(t);
  await w.draft();
  await w.sign();
  rmSync(join(w.dir, ".policy"), { recursive: true });
  w.fresh();
  await w.sign();
  assert.match(w.fresh(), /Nothing signed on this computer yet.*\nOpened:\nkumo 1\.0\.0/s);
});

const OPENED = /Opened:\nkumo 1\.0\.0 \(revision 1\)[^]*Hosts opened: kumo\.example/;
const raiseRevision = (policy) => (policy.revision += 1);

for (const signedBefore of [true, false]) {
  const having = signedBefore ? "with" : "without";

  test(`an unsigned draft merged to origin/main is still shown, ${having} a signed bundle`, async (t) => {
    const w = workspace(t);
    if (signedBefore) await w.sign();
    await w.draft();
    w.edit(raiseRevision);
    w.commitToMain();
    w.fresh();
    await w.sign();
    const output = w.fresh();
    assert.doesNotMatch(output, /No changes/);
    assert.match(output, OPENED);
    assert.match(output.split("on origin/main")[1], OPENED, "main does not count it as open");
  });

  test(`a promoted entry merged to origin/main is still shown, ${having} a signed bundle`, async (t) => {
    const w = workspace(t);
    if (signedBefore) await w.sign();
    await w.draft({ channel: "nightly" });
    await w.sign({ channel: "nightly" });
    await w.promote();
    w.edit(raiseRevision);
    w.commitToMain();
    w.fresh();
    await w.sign();
    const output = w.fresh();
    assert.doesNotMatch(output, /No changes/);
    assert.match(output, OPENED);
  });
}

test("sign shows a source that origin/main closed after the last signed bundle", async (t) => {
  const w = workspace(t);
  await w.draft();
  await w.sign();
  const { entries } = w.read("policy.json");
  w.edit((policy) => Object.assign(policy, { entries: [], revision: 5 }));
  w.commitToMain();
  w.edit((policy) => (policy.entries = entries));
  w.fresh();
  await w.sign();
  const output = w.fresh();
  assert.match(output, /Compared with policy\.json on origin\/main \(revision 5\):\nOpened:\nkumo/);
  assert.match(output, OPENED);
  assert.match(output, /revision 6, 1 entries/);
});

test("an altered signed bundle is not trusted for the comparison", async (t) => {
  const w = workspace(t);
  await w.draft();
  await w.sign();
  w.edit((bundle) => (bundle.revision = 9), ".policy/stable.json");
  w.fresh();
  await w.sign();
  assert.match(w.fresh(), /Ignored .*signature_invalid.*Nothing signed on this computer yet/s);
});

test("sign shows closed sources, changed switches and removed revocations", async (t) => {
  const w = workspace(t);
  await w.draft();
  w.edit((policy) => {
    policy.revokedDigests = ["a".repeat(64)];
    policy.revokedKeys = ["old-key"];
  });
  await w.sign();
  w.fresh();

  w.edit((policy) => {
    policy.revokedDigests = [];
    policy.revokedKeys = [];
    Object.assign(policy.entries[0], {
      enabled: false,
      validUntil: "2099-01-01T00:00:00Z",
      disabledOperations: ["pages"],
    });
  });
  await w.sign();
  const changed = w.fresh();
  assert.match(changed, /Changed:\nkumo 1\.0\.0 \(revision 1\)/);
  assert.match(changed, /enabled: yes -> no/);
  assert.match(changed, /valid: always -> until 2099-01-01T00:00:00Z/);
  assert.match(changed, /disabled operations: none -> pages/);
  assert.match(changed, /Hosts closed: kumo\.example/);
  assert.match(changed, /Revocations removed: old-key, a{64}/);

  w.edit((policy) => (policy.entries = []));
  await w.sign();
  assert.match(w.fresh(), /Closed:\nkumo 1\.0\.0/);
});

test("an entry is shown with its redirects, switches and validity", async (t) => {
  const w = workspace(t);
  const redirect = ["kumo.example https://img.kumo-cdn.example/covers/{file}"];
  await w.draft({ flags: { ...FLAGS, redirect } });
  assert.match(
    w.fresh(),
    /redirects: +kumo\.example -> https:\/\/img\.kumo-cdn\.example\/covers\/\{file\}/,
  );
  w.edit((policy) => {
    const validFrom = "2026-01-01T00:00:00Z";
    Object.assign(policy.entries[0], { enabled: false, validFrom, disabledOperations: ["search"] });
  });
  await w.sign();
  const output = w.fresh();
  assert.match(output, /enabled: +no/);
  assert.match(output, /valid: +from 2026-01-01T00:00:00Z/);
  assert.match(output, /disabled operations: +search/);
});

test("a policy edit without a higher revision fails the check", async (t) => {
  const w = workspace(t);
  w.commitToMain();
  w.check();
  w.edit((policy) => policy.publisherKeys.push({ ...policy.publisherKeys[0], keyId: "next-key" }));
  w.check();
  w.edit((policy) => (policy.minimumClientVersion = 3));
  assert.throws(w.check, /policy\.json changed but its revision is still 3.*4 or higher/s);
  w.edit((policy) => (policy.revision = 2));
  assert.throws(w.check, PolicyStop);
  w.edit((policy) => (policy.revision = 4));
  w.check();
});

test("the command line is checked", () => {
  assert.equal(parseCommand(["draft", "a.json", "--no-referer"]).flags.referer, false);
  assert.equal(parseCommand(["check"]).command, "check");
  assert.deepEqual(parseCommand(["kv-revision", "--channel", "nightly"]).command, "kv-revision");
  assert.equal(parseCommand(["kv-revision", "--channel", "nightly"]).flags.channel, "nightly");
  assert.equal(parseCommand(["kv-revision"]).flags.channel, "stable");
  const ci = parseCommand([
    "sign",
    "--key-env",
    "GATEWAY_SIGNING_KEY",
    "--channel",
    "nightly",
    "--yes",
    "--no-write-policy",
    "--out",
    "bundle.json",
    "--current-kv-revision",
    "4",
  ]);
  assert.equal(ci.command, "sign");
  assert.equal(ci.flags["key-env"], "GATEWAY_SIGNING_KEY");
  assert.equal(ci.flags.channel, "nightly");
  assert.equal(ci.flags.yes, true);
  assert.equal(ci.flags["write-policy"], false);
  assert.equal(ci.flags.out, "bundle.json");
  assert.equal(ci.flags["current-kv-revision"], "4");
  for (const argv of [
    [],
    ["draft"],
    ["sign"],
    ["promote"],
    ["draft", "a", "b"],
    ["sign", "--x"],
    ["sign", "--key", "a.pem", "--key-env", "K"],
    ["sign", "--key-env", ""],
    ["sign", "--key-env", "K", "--out", ""],
  ]) {
    assert.throws(() => parseCommand(argv), PolicyStop, argv.join(" "));
  }
  assert.throws(() => parseCommand(["draft", "a", "--channel", "prod"]), /stable or nightly/);
});

test("CI mode (--key-env + --yes + --no-write-policy) signs drafts, verifies with Worker code, binds channel, and leaves policy files untouched", async (t) => {
  const w = workspace(t);
  await w.draft({ channel: "nightly" });
  // Simulate a hand-edited draft with a stale digest and a PR-bumped revision.
  w.edit((policy) => {
    policy.revision = 5;
    policy.entries[0].digest = "0".repeat(64);
  }, "policy.nightly.json");
  const beforeNightly = readFileSync(join(w.dir, "policy.nightly.json"), "utf8");
  const beforeStable = readFileSync(join(w.dir, "policy.json"), "utf8");
  const customOut = join(w.dir, "out", "nightly-bundle.json");

  const summary = await w.signCi({
    channel: "nightly",
    outFile: customOut,
    // Also verify single-line escaped-\n PEM secrets work cleanly.
    env: { GATEWAY_SIGNING_KEY: w.pem.replace(/\n/g, "\\n") },
  });

  assert.equal(summary.channel, "nightly");
  assert.equal(summary.revision, 5);
  assert.equal(summary.bundleFile, customOut);
  assert.equal(summary.entryCount, 1);
  // Policy files on disk must remain untouched when --no-write-policy is set.
  assert.equal(readFileSync(join(w.dir, "policy.nightly.json"), "utf8"), beforeNightly);
  assert.equal(readFileSync(join(w.dir, "policy.json"), "utf8"), beforeStable);
  // Private key must never appear in logs.
  assert.doesNotMatch(w.output(), /PRIVATE KEY/);

  const nightlyResult = await w.verify("nightly", customOut);
  assert.equal(nightlyResult.ok, true);
  assert.equal(nightlyResult.revision, 5);
  const [entry] = (await nightlyResult.registry.summary()).entries;
  assert.equal(entry.providerId, "kumo");
  assert.equal(
    entry.digest,
    await documentDigest(w.read("policy.nightly.json").entries[0].document),
  );

  // Channel binding: a nightly bundle must be refused by stable trust.
  const stableResult = await w.verify("stable", customOut);
  assert.equal(stableResult.ok, false);
  assert.equal(stableResult.reason, "channel");
});

test("CI mode refuses missing env var, invalid PEM, wrong key, and missing --yes without leaking the key", async (t) => {
  const w = workspace(t);
  await w.draft({ channel: "nightly" });
  const { privateKey: wrongKey } = generateKeyPairSync("ed25519");
  const wrongPem = wrongKey.export({ type: "pkcs8", format: "pem" });
  const bogusSecret = "SUPER-SECRET-NOT-A-KEY-12345";

  await assert.rejects(
    w.signCi({ channel: "nightly", env: {} }),
    /Environment variable GATEWAY_SIGNING_KEY is missing or empty/,
  );
  await assert.rejects(
    w.signCi({ channel: "nightly", env: { GATEWAY_SIGNING_KEY: "   " } }),
    /Environment variable GATEWAY_SIGNING_KEY is missing or empty/,
  );
  await assert.rejects(
    w.signCi({ channel: "nightly", env: { GATEWAY_SIGNING_KEY: bogusSecret } }),
    (error) => {
      assert.match(error.message, /Environment variable GATEWAY_SIGNING_KEY is not a private key/);
      assert.doesNotMatch(error.message, /SUPER-SECRET/);
      return true;
    },
  );
  await assert.rejects(
    w.signCi({ channel: "nightly", env: { GATEWAY_SIGNING_KEY: wrongPem } }),
    (error) => {
      assert.match(
        error.message,
        /Environment variable GATEWAY_SIGNING_KEY is not one of: test-key/,
      );
      assert.doesNotMatch(error.message, /PRIVATE KEY/);
      return true;
    },
  );
  await assert.rejects(
    w.signCi({ channel: "nightly", yes: false, ask: undefined }),
    /Pass --yes to sign without a confirmation prompt/,
  );
  assert.equal(existsSync(join(w.dir, ".policy")), false);
});

test("CI mode computes revisions above current KV and deployed policy without mutating policy files", async (t) => {
  const w = workspace(t);
  await w.draft({ channel: "nightly" });
  w.edit((policy) => (policy.revision = 5), "policy.nightly.json");

  // With KV at revision 4, nightly policy revision 5 wins.
  const first = await w.signCi({ channel: "nightly", currentKvRevision: 4 });
  assert.equal(first.revision, 5);
  assert.equal((await w.verify("nightly")).revision, 5);

  // Remove local .policy so we test pure CI behavior where KV is already at 5.
  rmSync(join(w.dir, ".policy"), { recursive: true, force: true });
  const bumped = await w.signCi({ channel: "nightly", currentKvRevision: 5 });
  assert.equal(bumped.revision, 6);
  assert.equal((await w.verify("nightly")).revision, 6);

  // Explicit --revision below the floor is refused; above is honored.
  rmSync(join(w.dir, ".policy"), { recursive: true, force: true });
  await assert.rejects(
    w.signCi({ channel: "nightly", currentKvRevision: 5, revision: 5 }),
    /6 or higher/,
  );
  const explicit = await w.signCi({ channel: "nightly", currentKvRevision: 5, revision: 9 });
  assert.equal(explicit.revision, 9);
  assert.equal((await w.verify("nightly")).revision, 9);

  // Stable policy with an unsigned draft strictly exceeds deployed.revision so KV wins over deploy.
  await w.draft({ channel: "stable" });
  const stableSummary = await w.signCi({ channel: "stable" });
  assert.equal(stableSummary.revision, 4);
  assert.equal(w.read("policy.json").revision, 3);
  assert.equal((await w.verify("stable")).ok, true);
});

test("CLI refuses interactive --key mode and unconfirmed --key-env in CI", () => {
  const run = (args, extraEnv = {}) => {
    try {
      execFileSync(process.execPath, [CLI_PATH, ...args], {
        env: { ...process.env, CI: "true", ...extraEnv },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { ok: true, stderr: "" };
    } catch (error) {
      return { ok: false, stderr: String(error.stderr ?? "") };
    }
  };
  const fileInCi = run(["sign", "--key", "fake.pem", "--yes"]);
  assert.equal(fileInCi.ok, false);
  assert.match(fileInCi.stderr, /Run sign yourself in your own terminal/);

  const envWithoutYes = run(["sign", "--key-env", "GATEWAY_SIGNING_KEY"]);
  assert.equal(envWithoutYes.ok, false);
  assert.match(envWithoutYes.stderr, /Pass --yes to run sign non-interactively/);

  const envMissing = run(["sign", "--key-env", "MISSING_TEST_KEY", "--yes", "--no-write-policy"]);
  assert.equal(envMissing.ok, false);
  assert.match(envMissing.stderr, /Environment variable MISSING_TEST_KEY is missing or empty/);
});

test("readKvRevision returns 0 on first-time publish without calling kv key get", () => {
  for (const listStdout of ["[]", JSON.stringify([{ name: "policy:active2" }])]) {
    const calls = [];
    const rev = readKvRevision({
      channel: "nightly",
      run: (args) => {
        calls.push(args);
        return { status: 0, stdout: listStdout, stderr: "" };
      },
    });
    assert.equal(rev, 0);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], [
      "kv",
      "key",
      "list",
      "--prefix",
      "policy:active",
      "--binding",
      "GATEWAY_KV",
      "--remote",
      "--env",
      "nightly",
    ]);
  }
});

test("readKvRevision reads existing active policy revision for stable and nightly", () => {
  for (const channel of ["stable", "nightly"]) {
    const calls = [];
    const rev = readKvRevision({
      channel,
      run: (args) => {
        calls.push(args);
        if (args[2] === "list") {
          return {
            status: 0,
            stdout: JSON.stringify([{ name: "policy:active2" }, { name: "policy:active" }]),
            stderr: "",
          };
        }
        return { status: 0, stdout: JSON.stringify({ revision: 7, entries: [] }), stderr: "" };
      },
    });
    assert.equal(rev, 7);
    assert.equal(calls.length, 2);
    const suffix = channel === "nightly" ? ["--env", "nightly"] : [];
    assert.deepEqual(calls[0], [
      "kv",
      "key",
      "list",
      "--prefix",
      "policy:active",
      "--binding",
      "GATEWAY_KV",
      "--remote",
      ...suffix,
    ]);
    assert.deepEqual(calls[1], [
      "kv",
      "key",
      "get",
      "policy:active",
      "--binding",
      "GATEWAY_KV",
      "--remote",
      ...suffix,
    ]);
  }
});

test("readKvRevision fails closed on kv key list errors without leaking secrets", () => {
  const secretToken = "cf-secret-token-99999";
  const accountId = "0123456789abcdef0123456789abcdef";
  const signingKey = "PRIVATE-SIGNING-KEY-SECRET";
  const env = {
    CLOUDFLARE_API_TOKEN: secretToken,
    CLOUDFLARE_ACCOUNT_ID: accountId,
    GATEWAY_SIGNING_KEY: signingKey,
  };

  assert.throws(
    () =>
      readKvRevision({
        channel: "nightly",
        env,
        run: () => ({
          status: 1,
          stdout: `account ${accountId}`,
          stderr: `401 Unauthorized token=${secretToken} account=${accountId} key=${signingKey}`,
        }),
      }),
    (error) => {
      assert.ok(error instanceof PolicyStop);
      assert.match(error.message, /KV key list \(nightly\) failed with exit code 1/);
      assert.doesNotMatch(error.message, new RegExp(secretToken));
      assert.doesNotMatch(error.message, new RegExp(accountId));
      assert.doesNotMatch(error.message, new RegExp(signingKey));
      return true;
    },
  );

  assert.throws(
    () =>
      readKvRevision({
        channel: "stable",
        env,
        run: () => ({ status: null, stdout: "", stderr: "", error: { code: "ENOENT" } }),
      }),
    /could not run wrangler \(ENOENT\)/,
  );

  for (const badList of ["not-json", "{}", "null", "42"]) {
    assert.throws(
      () =>
        readKvRevision({
          channel: "stable",
          env,
          run: () => ({ status: 0, stdout: badList, stderr: "" }),
        }),
      PolicyStop,
      badList,
    );
  }
});

test("readKvRevision fails closed on kv key get errors and corrupt or invalid revisions", () => {
  const secretToken = "cf-secret-token-88888";
  const accountId = "fedcba9876543210fedcba9876543210";
  const listOk = { status: 0, stdout: JSON.stringify([{ name: "policy:active" }]), stderr: "" };

  assert.throws(
    () =>
      readKvRevision({
        channel: "stable",
        run: (args) =>
          args[2] === "list"
            ? listOk
            : {
                status: 1,
                stdout: "",
                stderr: `500 Internal Server Error token=${secretToken} account=${accountId}`,
              },
      }),
    (error) => {
      assert.ok(error instanceof PolicyStop);
      assert.match(error.message, /KV key get \(stable\) failed with exit code 1/);
      assert.doesNotMatch(error.message, new RegExp(secretToken));
      assert.doesNotMatch(error.message, new RegExp(accountId));
      return true;
    },
  );

  for (const badPayload of [
    "not-json",
    "null",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ revision: 0 }),
    JSON.stringify({ revision: -1 }),
    JSON.stringify({ revision: "5" }),
    JSON.stringify({ revision: 1.5 }),
  ]) {
    assert.throws(
      () =>
        readKvRevision({
          channel: "nightly",
          run: (args) =>
            args[2] === "list" ? listOk : { status: 0, stdout: badPayload, stderr: "" },
        }),
      PolicyStop,
      badPayload,
    );
  }
});

test("the committed policy can be signed over: revision, key and unique revisions", () => {
  assert.ok(Number.isSafeInteger(deployedPolicy.revision) && deployedPolicy.revision >= 1);
  const ids = deployedPolicy.publisherKeys
    .filter((key) => key.status === "active")
    .map((key) => key.keyId);
  assert.ok(deployedPolicy.bundleKeys.every((key) => ids.includes(key)));
  assert.ok(!deployedPolicy.bundleKeys.includes("mangaverse-slice13-reference"));
});

test("draftDocument supports extended browse operations and preserves browseGenre enum/maxLength", () => {
  const extended = {
    ...RECIPE,
    capabilities: [
      ...RECIPE.capabilities,
      "browseTrending",
      "browseRecent",
      "browseTopRated",
      "browseFinished",
      "browseGenre",
    ],
    sections: {
      trending: { operation: "browseTrending" },
      recent: { operation: "browseRecent" },
      topRated: { operation: "browseTopRated" },
      finished: { operation: "browseFinished" },
      genres: {
        operation: "browseGenre",
        items: [{ id: "genre-action", title: "Action", genre: "accion" }],
      },
    },
    operations: {
      ...RECIPE.operations,
      browseTrending: operation(
        "https://kumo.example/trending?page={page}",
        { page: { type: "integer", default: 1 } },
        { mangaId: { selector: "a", attr: "href" }, title: { selector: "a" } },
      ),
      browseRecent: operation(
        "https://kumo.example/recent?page={page}",
        { page: { type: "integer", default: 1 } },
        { mangaId: { selector: "a", attr: "href" }, title: { selector: "a" } },
      ),
      browseTopRated: operation(
        "https://kumo.example/top?page={page}",
        { page: { type: "integer", default: 1 } },
        { mangaId: { selector: "a", attr: "href" }, title: { selector: "a" } },
      ),
      browseFinished: operation(
        "https://kumo.example/finished?page={page}",
        { page: { type: "integer", default: 1 } },
        { mangaId: { selector: "a", attr: "href" }, title: { selector: "a" } },
      ),
      browseGenre: operation(
        "https://kumo.example/genre/{genre}?page={page}",
        {
          genre: { type: "string", required: true, maxLength: 32, enum: ["accion", "romance"] },
          page: { type: "integer", default: 1 },
        },
        { mangaId: { selector: "a", attr: "href" }, title: { selector: "a" } },
      ),
    },
  };
  const drafted = draftDocument(extended, {
    imageHosts: ["*.kumo-cdn.example"],
    imagePaths: ["/{*path}"],
    redirects: [],
    referer: false,
  });
  assert.ok(drafted.operations.browseTrending);
  assert.ok(drafted.operations.browseRecent);
  assert.ok(drafted.operations.browseTopRated);
  assert.ok(drafted.operations.browseFinished);
  assert.deepEqual(drafted.operations.browseGenre.request.params, {
    genre: { type: "string", maxLength: 32, enum: ["accion", "romance"] },
    page: { type: "integer" },
  });
});

test("draftDocument drafts a static-index clientFilter search recipe cleanly without {query}", () => {
  const staticIndex = structuredClone(RECIPE);
  staticIndex.operations.search = {
    response: "json",
    request: {
      method: "GET",
      url: "https://kumo.example/api/series",
      headers: { accept: "application/json" },
      params: {},
    },
    clientFilter: {
      fields: ["title", "altTitles"],
      match: "tokens",
      cacheTtlMs: 300_000,
    },
    items: "json.data[]",
    map: { mangaId: "slug", title: "name", altTitles: "alts[]" },
  };
  const drafted = draftDocument(staticIndex, {
    imageHosts: ["*.kumo-cdn.example"],
    imagePaths: ["/{*path}"],
    redirects: [],
    referer: false,
  });
  assert.deepEqual(drafted.operations.search, {
    response: "json",
    contentTypes: ["application/json"],
    request: {
      method: "GET",
      url: "https://kumo.example/api/series",
      headers: { accept: "application/json" },
    },
  });
});
