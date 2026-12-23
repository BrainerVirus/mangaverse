import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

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
  sign,
} from "./gateway-policy.mjs";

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
    promote: () => promote({ ...base, providerId: "kumo" }),
    async verify(channel = "stable") {
      const root = await resolveTrustRoot(deployed);
      const text = readFileSync(join(dir, ".policy", `${channel}.json`), "utf8");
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
  const post = structuredClone(RECIPE);
  post.operations.search.request.method = "POST";
  assert.throws(
    () => draftDocument(post, { ...answers, imageHosts: ["kumo.example"] }),
    /only GET is allowed/,
  );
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
  for (const argv of [[], ["draft"], ["sign"], ["promote"], ["draft", "a", "b"], ["sign", "--x"]]) {
    assert.throws(() => parseCommand(argv), PolicyStop, argv.join(" "));
  }
  assert.throws(() => parseCommand(["draft", "a", "--channel", "prod"]), /stable or nightly/);
});

test("the committed policy can be signed over: revision, key and unique revisions", () => {
  assert.ok(Number.isSafeInteger(deployedPolicy.revision) && deployedPolicy.revision >= 1);
  const ids = deployedPolicy.publisherKeys
    .filter((key) => key.status === "active")
    .map((key) => key.keyId);
  assert.ok(deployedPolicy.bundleKeys.every((key) => ids.includes(key)));
  assert.ok(!deployedPolicy.bundleKeys.includes("mangaverse-slice13-reference"));
});
