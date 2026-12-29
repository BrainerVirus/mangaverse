#!/usr/bin/env node
/**
 * Prepares the gateway's host policy (gateway/README.md, "Adding a source without a deploy").
 *
 *   pnpm gateway:policy draft <recipe.json> [--channel nightly] [--image-host h]... [--image-path p]...
 *                       [--redirect "from-host https://to-host/path"]... [--referer | --no-referer]
 *   pnpm gateway:policy promote <provider-id>
 *   pnpm gateway:policy sign --key <file.pem> [--channel nightly] [--revision n] [--out <file>] [--no-write-policy]
 *   pnpm gateway:policy sign --key-env <VAR> --channel <nightly|stable> --yes [--revision n] [--current-kv-revision n] [--out <file>] [--no-write-policy]
 *   pnpm gateway:policy kv-revision [--channel <nightly|stable>]
 *   pnpm gateway:policy check
 *
 * `draft` adds an unsigned entry to the policy file and asks for what a recipe cannot state.
 * `promote` copies a source that was checked on nightly to the stable policy. `sign` shows what
 * changes, signs any unsigned entries and the whole bundle, checks the result with the Worker's
 * own code, and prints the command that publishes it (interactive `--key <file.pem>` for local
 * owner use, or non-interactive `--key-env <VAR> --yes [--no-write-policy]` for CI publishing).
 * `kv-revision` reads the active policy revision from Cloudflare KV (failing closed on errors).
 * `check` runs in `pnpm lint` and refuses an edited policy with the old revision.
 */
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, sign as signBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { documentDigest } from "../gateway/src/canonical.ts";
import { compileReviewedDocument } from "../gateway/src/plan.ts";
import { createPolicyRegistry, resolveTrustRoot } from "../gateway/src/policy-artifact.ts";
import {
  samePolicyContent,
  signPolicyBundle,
  verifyPolicyBundle,
} from "../gateway/src/policy-bundle.ts";
import { descriptorSigningBytes, gatewaySignedDescriptor } from "../gateway/src/signatures.ts";

const GATEWAY_DIR = fileURLToPath(new URL("../gateway", import.meta.url));
const WRANGLER_PACKAGE = "wrangler@4.172.1";
const WRANGLER = `npx ${WRANGLER_PACKAGE}`;
const PUBLISHER_ID = "mangaverse";
const CONTENT_TYPES = { html: ["text/html"], json: ["application/json"] };
const LIMITS = { maxBytes: 8 * 1024 * 1024, minTimeoutMs: 15_000, maxTimeoutMs: 30_000 };

/** A refusal whose message is written for the owner. */
export class PolicyStop extends Error {}

// --- Policy files --------------------------------------------------------------------------------

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function policyFiles(gatewayDir, channel) {
  const deployed = path.join(gatewayDir, "policy.json");
  return {
    deployed,
    working: channel === "stable" ? deployed : path.join(gatewayDir, "policy.nightly.json"),
    bundle: path.join(gatewayDir, ".policy", `${channel}.json`),
  };
}

/** The nightly file starts as a copy of the deployed policy. */
function readPolicies(gatewayDir, channel) {
  const files = policyFiles(gatewayDir, channel);
  const deployed = readJson(files.deployed);
  return {
    files,
    deployed,
    policy: existsSync(files.working) ? readJson(files.working) : deployed,
  };
}

function git(cwd, ...args) {
  // A git hook sets these, and `./` paths would then resolve against the wrong folder.
  const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, ...env } = process.env;
  const { status, stdout } = spawnSync("git", args, { cwd, env, encoding: "utf8" });
  return status === 0 ? stdout : null;
}

/** The file as it is in a commit, or null when the commit or the file is not there. */
function readCommitted(file, commit) {
  const text = git(path.dirname(file), "show", `${commit}:./${path.basename(file)}`);
  return text === null ? null : JSON.parse(text);
}

const nameOf = (entry) => `${entry.providerId} ${entry.version} (revision ${entry.revision})`;

/** Adds an entry under a revision its provider has not used, because /registry looks it up by that. */
async function addEntry(policy, document) {
  const digest = await documentDigest(document);
  const { id: providerId, version } = document;
  const isDraft = (entry) =>
    entry.providerId === providerId && entry.version === version && entry.signature === undefined;
  const entries = policy.entries.filter((entry) => !isDraft(entry));
  const same = entries.find((entry) => entry.providerId === providerId && entry.digest === digest);
  if (same) throw new PolicyStop(`${nameOf(same)} already has exactly this policy.`);
  const used = entries.filter((entry) => entry.providerId === providerId);
  const revision = Math.max(0, ...used.map((entry) => entry.revision)) + 1;
  const entry = { providerId, version, revision, digest, enabled: true, document };
  return { entry, policy: { ...policy, entries: [...entries, entry] } };
}

// --- draft ---------------------------------------------------------------------------------------

function bodyParamNames(body) {
  if (!body || typeof body !== "object" || !body.fields || typeof body.fields !== "object") {
    return new Set();
  }
  const names = new Set();
  for (const value of Object.values(body.fields)) {
    if (value && typeof value === "object" && typeof value.param === "string") {
      names.add(value.param);
    }
  }
  return names;
}

function draftParam(name, spec, isBodyParam) {
  if (isBodyParam) {
    return {
      type: spec.type,
      ...(spec.min !== undefined ? { min: spec.min } : {}),
      ...(spec.max !== undefined ? { max: spec.max } : {}),
      ...(spec.minLength !== undefined ? { minLength: spec.minLength } : {}),
      ...(spec.maxLength !== undefined ? { maxLength: spec.maxLength } : {}),
      ...(spec.enum !== undefined ? { enum: spec.enum } : {}),
    };
  }
  if (name === "genre" && spec.type === "string") {
    return {
      type: spec.type,
      ...(spec.maxLength !== undefined ? { maxLength: spec.maxLength } : {}),
      ...(spec.enum !== undefined ? { enum: spec.enum } : {}),
    };
  }
  return { type: spec.type };
}

function draftRequest({ method = "GET", url, headers, body, params = {} }) {
  const inBody = bodyParamNames(body);
  const used = Object.entries(params).filter(
    ([name]) => url.includes(`{${name}}`) || inBody.has(name),
  );
  return {
    method,
    url,
    ...(headers ? { headers } : {}),
    ...(body ? { body } : {}),
    ...(used.length > 0
      ? {
          params: Object.fromEntries(
            used.map(([name, spec]) => [name, draftParam(name, spec, inBody.has(name))]),
          ),
        }
      : {}),
  };
}

function draftOperation({ response, language, request, steps }) {
  return {
    response,
    contentTypes: CONTENT_TYPES[response],
    ...(steps ? { steps: steps.map(draftRequest) } : { request: draftRequest(request) }),
    ...(language && language.mode !== "none" ? { language } : {}),
  };
}

function parseRedirect(text) {
  const [from, to, ...rest] = text.trim().split(/\s+/);
  const target = /^(https:\/\/[^/]+)(\/.*)$/.exec(to ?? "");
  if (!target || rest.length > 0) {
    throw new PolicyStop(
      `"${text}" is not a redirect. Write: from.example https://to.example/path`,
    );
  }
  return { from, to: target[1], pathTemplates: [target[2]], contentTypes: ["image/*"] };
}

/** The reviewed document: the recipe's requests plus the answers a recipe cannot give. */
export function draftDocument(recipe, { imageHosts, imagePaths, redirects, referer }) {
  const operations = Object.values(recipe.operations);
  const timeouts = operations
    .flatMap(({ request, steps }) => steps ?? [request])
    .map(({ timeoutMs }) => timeoutMs ?? 0);
  const imageReferer = referer ? { imageReferer: "origin" } : {};
  const images = {
    origins: imageHosts.map((host) => `https://${host}`),
    pathTemplates: imagePaths,
    contentTypes: ["image/*"],
    ...imageReferer,
  };
  const document = {
    schemaVersion: recipe.schemaVersion,
    id: recipe.id,
    name: `${recipe.name} web gateway descriptor`,
    version: recipe.version,
    source: new URL(recipe.source).origin,
    ...imageReferer,
    domains: recipe.domains,
    languages: recipe.languages,
    contentFlags: recipe.contentFlags,
    capabilities: recipe.capabilities,
    operations: Object.fromEntries(
      Object.entries(recipe.operations).map(([name, value]) => [name, draftOperation(value)]),
    ),
    resources: { cover: images, page: images },
    ...(redirects.length > 0 ? { redirects: redirects.map(parseRedirect) } : {}),
    limits: {
      maxBytes: LIMITS.maxBytes,
      timeoutMs: Math.min(LIMITS.maxTimeoutMs, Math.max(LIMITS.minTimeoutMs, ...timeouts)),
      maxRedirects: 5,
    },
  };
  const compiled = compileReviewedDocument(document);
  if (!compiled.ok) {
    const { path: where, message } = compiled.error;
    throw new PolicyStop(
      `The gateway would refuse this policy at ${where || "the document"}: ${message}. ` +
        `Every host must be one of the recipe's domains: ${recipe.domains.join(", ")}`,
    );
  }
  return document;
}

const splitList = (text) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

/** Flags win; the rest is asked. Without a terminal, a missing answer stops the command. */
async function collectAnswers(recipe, flags, ask) {
  const recipeAsksReferer = Object.values(recipe.operations).some(
    (operation) => operation.imageReferer === "origin",
  );
  const known = {
    imageHosts: flags["image-host"],
    imagePaths: flags["image-path"],
    redirects: flags.redirect,
    referer: flags.referer ?? (recipeAsksReferer ? true : undefined),
  };
  if (!ask) {
    const missing = [
      known.imageHosts ? null : "--image-host",
      known.imagePaths ? null : "--image-path",
      known.referer === undefined ? "--referer or --no-referer" : null,
    ].filter(Boolean);
    if (missing.length > 0) {
      throw new PolicyStop(`A recipe does not say this, so add: ${missing.join(", ")}`);
    }
    return { ...known, redirects: known.redirects ?? [] };
  }
  const list = async (question) => {
    const answer = splitList(await ask(question));
    if (answer.length === 0) throw new PolicyStop("At least one is needed. Nothing was changed.");
    return answer;
  };
  return {
    imageHosts:
      known.imageHosts ??
      (await list(`Image hosts, separated by commas (recipe: ${recipe.domains.join(", ")}): `)),
    imagePaths:
      known.imagePaths ??
      (await list("Image paths, such as /covers/{id}/{file}; /{*path} allows any path: ")),
    redirects:
      known.redirects ??
      splitList(
        await ask('Redirects, as "from.example https://to.example/path" (Enter for none): '),
      ),
    referer:
      known.referer ??
      /^y(es)?$/i.test((await ask("Do images need the site as Referer? [y/N] ")).trim()),
  };
}

function hostsOf(document) {
  const urls = Object.values(document.operations).flatMap(({ request, steps }) =>
    (steps ?? [request]).map(({ url }) => new URL(url.replace(/\{[^}]*\}/g, "x")).host),
  );
  const images = Object.values(document.resources ?? {}).flatMap(({ origins }) =>
    origins.map((origin) => origin.replace("https://", "")),
  );
  const redirects = (document.redirects ?? []).map(({ to }) => to.replace("https://", ""));
  return [...new Set([...urls, ...images, ...redirects])];
}

function validity({ validFrom, validUntil }) {
  const parts = [validFrom && `from ${validFrom}`, validUntil && `until ${validUntil}`];
  return parts.filter(Boolean).join(" ") || "always";
}

/** What the owner can set on an entry outside its document, as shown on screen. */
const switchesOf = (entry) => ({
  enabled: entry.enabled ? "yes" : "no",
  valid: validity(entry),
  "disabled operations": [...(entry.disabledOperations ?? [])].sort().join(", ") || "none",
});

function describe({ document, ...entry }) {
  const paths = [
    ...new Set(Object.values(document.resources ?? {}).flatMap((r) => r.pathTemplates)),
  ];
  const redirects = (document.redirects ?? []).flatMap(({ from, to, pathTemplates }) =>
    pathTemplates.map((template) => `${from} -> ${to}${template}`),
  );
  const postOps = Object.entries(document.operations)
    .filter(([, op]) => (op.steps ?? [op.request]).some((step) => step?.method === "POST"))
    .map(([name]) => name);
  const rows = {
    hosts: hostsOf(document).join(", "),
    operations: Object.keys(document.operations).join(", "),
    ...(postOps.length > 0 ? { "POST operations": postOps.join(", ") } : {}),
    "image paths": paths.join(", ") || "none",
    redirects: redirects.join(", ") || "none",
    Referer: document.imageReferer === "origin" ? document.source : "not sent",
    ...switchesOf(entry),
  };
  const lines = Object.entries(rows).map(([name, value]) => `  ${`${name}:`.padEnd(21)}${value}`);
  return [nameOf(entry), ...lines].join("\n");
}

async function loadRecipe(file) {
  let sdk;
  try {
    sdk = await import("../packages/extensions-sdk/dist/index.js");
  } catch (error) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
    throw new PolicyStop("Build first: pnpm exec turbo run build --filter=@app/extensions-sdk");
  }
  const parsed = sdk.parseRecipeDocument(readFileSync(file, "utf8"));
  if (!parsed.ok) throw new PolicyStop(`${file} is not a valid recipe: ${parsed.error.message}`);
  return parsed.value;
}

export async function draft({ recipeFile, channel, flags, gatewayDir, ask, log }) {
  const recipe = await loadRecipe(recipeFile);
  const { files, policy } = readPolicies(gatewayDir, channel);
  const document = draftDocument(recipe, await collectAnswers(recipe, flags, ask));
  const added = await addEntry(policy, document);
  writeJson(files.working, added.policy);
  log(`Drafted, not signed yet:\n${describe(added.entry)}`);
  log(`\nReview the diff of ${files.working}, then run sign.`);
}

export async function promote({ providerId, gatewayDir, log }) {
  const { files, policy: stable } = readPolicies(gatewayDir, "stable");
  const { policy: nightly } = readPolicies(gatewayDir, "nightly");
  const known = new Set(stable.entries.map((entry) => entry.digest));
  const found = nightly.entries.filter(
    (entry) => entry.providerId === providerId && entry.signature && !known.has(entry.digest),
  );
  if (found.length === 0) {
    throw new PolicyStop(`The nightly policy has nothing new and signed for "${providerId}".`);
  }
  const clash = found.find((entry) =>
    stable.entries.some(
      (other) => other.providerId === providerId && other.revision === entry.revision,
    ),
  );
  if (clash) throw new PolicyStop(`The stable policy already has another ${nameOf(clash)}.`);
  writeJson(files.working, { ...stable, entries: [...stable.entries, ...found] });
  log(`Copied to the stable policy:\n${found.map(describe).join("\n")}`);
}

// --- sign ----------------------------------------------------------------------------------------

/** Parses a PEM Ed25519 private key and matches it against the deployed bundle keys without printing it. */
function loadSignerFromPem(pem, label, deployed) {
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new PolicyStop(`${label} is not a private key.`);
  }
  const publicKey = createPublicKey(key).export({ format: "jwk" }).x;
  const record = deployed.publisherKeys.find(
    (item) => item.publicKey === publicKey && deployed.bundleKeys.includes(item.keyId),
  );
  if (key.asymmetricKeyType !== "ed25519" || !record) {
    throw new PolicyStop(`${label} is not one of: ${deployed.bundleKeys.join(", ")}`);
  }
  return {
    keyId: record.keyId,
    sign: (bytes) => signBytes(null, bytes, key).toString("base64url"),
  };
}

/** Loads the owner's key file and checks its permissions before signing. */
function loadSigner(keyFile, deployed) {
  const { mode } = statSync(keyFile);
  if ((mode & 0o077) !== 0) {
    throw new PolicyStop(`Other users can read ${keyFile}. Fix: chmod 600 "${keyFile}"`);
  }
  return loadSignerFromPem(readFileSync(keyFile, "utf8"), keyFile, deployed);
}

/** Loads the signing key from an environment variable for CI publishing, never printing its value. */
function loadSignerFromEnv(keyEnv, env, deployed) {
  const raw = env?.[keyEnv];
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new PolicyStop(`Environment variable ${keyEnv} is missing or empty.`);
  }
  const pem = !raw.includes("\n") && raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw;
  return loadSignerFromPem(pem, `Environment variable ${keyEnv}`, deployed);
}

function signEntry(entry, { keyId, sign }) {
  const identity = { ...entry, publisherId: PUBLISHER_ID, keyId };
  const signature = sign(descriptorSigningBytes(gatewaySignedDescriptor(identity)));
  const { providerId, version, revision, digest, ...rest } = entry;
  const signed = { publisherId: PUBLISHER_ID, keyId, signature };
  return { providerId, version, revision, digest, ...signed, ...rest };
}

/** Digests are recomputed, so hand edits to a draft are shown and signed as they are now. */
async function refreshDrafts(entries) {
  return Promise.all(
    entries.map(async (entry) =>
      entry.signature === undefined
        ? { ...entry, digest: await documentDigest(entry.document) }
        : entry,
    ),
  );
}

const idOf = ({ providerId, revision, digest }) => `${providerId}/${revision}/${digest}`;
const revisionOf = (policy) => policy?.revision ?? 0;

/** The last bundle signed on this computer, or null: the only record of what the owner agreed to. */
async function readSigned(files, trust, log) {
  if (!existsSync(files.bundle)) return null;
  const result = await verifyPolicyBundle(readFileSync(files.bundle, "utf8"), trust);
  if (result.ok) return result.content;
  log(`Ignored ${files.bundle}: ${result.reason}`);
  return null;
}

/** The newest policy on origin/main, with only the entries the Worker would accept: a draft is not open. */
async function readMain(files, nowMs) {
  const [newest] = [...new Set([files.working, files.deployed])]
    .map((file) => ({ name: path.basename(file), policy: readCommitted(file, "origin/main") }))
    .filter(({ policy }) => policy !== null)
    .sort((left, right) => revisionOf(right.policy) - revisionOf(left.policy));
  if (!newest) return null;
  const { name, policy } = newest;
  const summary = await createPolicyRegistry(policy, { nowMs }).summary();
  const accepted = new Set(summary.entries.map(idOf));
  return {
    name,
    policy: { ...policy, entries: policy.entries.filter((e) => accepted.has(idOf(e))) },
  };
}

/**
 * What to compare with. An entry on origin/main can be signed (`promote` copies signed entries) and
 * still not be published, so main never replaces the last signed bundle. It is a second comparison,
 * for a source that main closed after that bundle.
 */
function comparisonsFor(signed, main) {
  const list = [
    signed
      ? {
          title: `Compared with the last signed bundle (revision ${signed.revision}):`,
          policy: signed,
        }
      : {
          title: "Nothing signed on this computer yet, so this is everything the bundle will hold:",
          policy: { entries: [] },
        },
  ];
  if (main && (!signed || revisionOf(main.policy) > signed.revision)) {
    const title = `Compared with ${main.name} on origin/main (revision ${main.policy.revision ?? "none"}):`;
    list.push({ title, policy: main.policy });
  }
  return list;
}

/** Hosts of the entries that can answer requests. */
function openHosts({ entries, revokedKeys = [], revokedDigests = [] }, nowMs) {
  const open = entries.filter(
    ({ enabled, validUntil, digest, keyId }) =>
      enabled &&
      !(validUntil && Date.parse(validUntil) <= nowMs) &&
      !revokedDigests.includes(digest) &&
      !revokedKeys.includes(keyId),
  );
  return new Set(open.flatMap(({ document }) => hostsOf(document)));
}

/** Everything a signature would change, as text; empty when nothing does. */
function describeChanges(before, after, nowMs) {
  const old = new Map(before.entries.map((entry) => [idOf(entry), entry]));
  const kept = new Set(after.entries.map(idOf));
  const missing = (from, to) => [...from].filter((item) => !new Set(to).has(item));
  const revocations = ({ revokedKeys = [], revokedDigests = [] }) => [
    ...revokedKeys,
    ...revokedDigests,
  ];
  const changed = after.entries.flatMap((entry) => {
    const previous = old.get(idOf(entry));
    if (!previous) return [];
    const was = switchesOf(previous);
    const lines = Object.entries(switchesOf(entry))
      .filter(([name, value]) => value !== was[name])
      .map(([name, value]) => `  ${name}: ${was[name]} -> ${value}`);
    return lines.length > 0 ? [[nameOf(entry), ...lines].join("\n")] : [];
  });
  const blocks = [
    ["Opened", after.entries.filter((entry) => !old.has(idOf(entry))).map(describe)],
    ["Closed", before.entries.filter((entry) => !kept.has(idOf(entry))).map(describe)],
    ["Changed", changed],
  ];
  const [hostsBefore, hostsAfter] = [openHosts(before, nowMs), openHosts(after, nowMs)];
  const lists = [
    ["Hosts opened", missing(hostsAfter, hostsBefore)],
    ["Hosts closed", missing(hostsBefore, hostsAfter)],
    ["Revocations removed", missing(revocations(before), revocations(after))],
    ["Revocations added", missing(revocations(after), revocations(before))],
  ];
  const clients = [before.minimumClientVersion, after.minimumClientVersion];
  if (clients[0] !== undefined && clients[0] !== clients[1]) {
    lists.push(["Minimum client version", [clients.join(" -> ")]]);
  }
  const text = [
    ...blocks.map(([title, items]) => items.length > 0 && `${title}:\n${items.join("\n")}`),
    ...lists.map(([title, items]) => items.length > 0 && `${title}: ${items.join(", ")}`),
  ].filter(Boolean);
  return text.join("\n");
}

export async function sign({
  keyFile,
  keyEnv,
  env = process.env,
  yes = false,
  outFile,
  writePolicy = true,
  channel,
  revision,
  currentKvRevision = 0,
  gatewayDir,
  ask,
  log,
  nowMs = Date.now(),
}) {
  if (keyFile !== undefined && keyEnv !== undefined) {
    throw new PolicyStop("Pass either --key or --key-env, not both.");
  }
  if (!Number.isSafeInteger(currentKvRevision) || currentKvRevision < 0) {
    throw new PolicyStop("--current-kv-revision must be a non-negative integer.");
  }
  const { files, deployed, policy } = readPolicies(gatewayDir, channel);
  const signer =
    keyEnv !== undefined ? loadSignerFromEnv(keyEnv, env, deployed) : loadSigner(keyFile, deployed);
  const root = await resolveTrustRoot(deployed, undefined);
  if (!root.ok) throw new PolicyStop(`policy.json has unusable keys: ${root.reason}`);
  const trust = { channel, trustRoot: root.value, bundleKeys: deployed.bundleKeys, nowMs };

  const signed = await readSigned(files, trust, log);
  const main = await readMain(files, nowMs);
  const hasUnsigned = policy.entries.some((entry) => entry.signature === undefined);
  // In local mode (`writePolicy: true`), `sign` bumps the revision and writes it back into
  // `gateway/policy*.json`. In CI mode (`--no-write-policy`), the PR already bumped `policy.revision`,
  // while the bundle must still strictly exceed the deployed policy (when nightly or when unsigned
  // entries exist) and any existing KV revision so the Worker never refuses it as older.
  const deployedFloor =
    hasUnsigned || channel === "nightly" ? revisionOf(deployed) + 1 : revisionOf(deployed);
  const lowest = writePolicy
    ? Math.max(...[deployed, policy, signed, main?.policy].map(revisionOf)) + 1
    : Math.max(
        1,
        revisionOf(policy),
        revisionOf(main?.policy),
        deployedFloor,
        revisionOf(signed) > 0 ? revisionOf(signed) + 1 : 0,
        currentKvRevision > 0 ? currentKvRevision + 1 : 0,
      );
  const next = revision ?? lowest;
  if (!Number.isSafeInteger(next) || next < lowest) {
    throw new PolicyStop(`--revision must be ${lowest} or higher.`);
  }

  const current = { ...policy, entries: await refreshDrafts(policy.entries) };
  log(`Channel ${channel}, revision ${next}, ${current.entries.length} entries.`);
  const changes = comparisonsFor(signed, main)
    .map(({ title, policy: before }) => ({ title, text: describeChanges(before, current, nowMs) }))
    .filter(({ text }) => text !== "")
    .map(({ title, text }) => `${title}\n${text}`);
  log(changes.length > 0 ? changes.join("\n\n") : "No changes.");
  if (!yes) {
    if (!ask) throw new PolicyStop("Pass --yes to sign without a confirmation prompt.");
    if (!/^yes$/i.test((await ask('\nType "yes" to sign: ')).trim())) {
      throw new PolicyStop("Nothing was signed.");
    }
  }

  const entries = current.entries.map((entry) =>
    entry.signature === undefined ? signEntry(entry, signer) : entry,
  );
  const ids = entries.map((entry) => `${entry.providerId}/${entry.revision}`);
  if (new Set(ids).size !== ids.length) {
    throw new PolicyStop("Two entries of one source have the same revision.");
  }
  const bundle = JSON.stringify(
    await signPolicyBundle(
      {
        policyVersion: policy.policyVersion,
        minimumClientVersion: policy.minimumClientVersion,
        channel,
        revision: next,
        keyId: signer.keyId,
        revokedKeys: policy.revokedKeys ?? [],
        revokedDigests: policy.revokedDigests ?? [],
        entries,
      },
      signer.sign,
    ),
  );

  const result = await verifyPolicyBundle(bundle, trust);
  if (!result.ok) throw new PolicyStop(`The gateway would refuse this bundle: ${result.reason}`);
  const summary = await result.registry.summary();
  if (summary.entries.length !== entries.length) {
    const kept = new Set(summary.entries.map((entry) => entry.digest));
    const bad = entries.filter((entry) => !kept.has(entry.digest)).map(nameOf);
    throw new PolicyStop(`The gateway would refuse these entries: ${bad.join(", ")}`);
  }

  const bundleFile = outFile ?? files.bundle;
  mkdirSync(path.dirname(bundleFile), { recursive: true });
  writeFileSync(bundleFile, bundle);
  if (writePolicy) {
    writeJson(files.working, { ...policy, revision: next, entries });
  }
  const target = channel === "nightly" ? " --env nightly" : "";
  if (writePolicy) {
    log(`
Signed and checked. What is left for you:

1. Publish it, from the gateway folder. --remote matters: without it wrangler writes a local copy.
     cd "${gatewayDir}"
     ${WRANGLER} kv key put policy:active --path "${bundleFile}" --binding GATEWAY_KV --remote${target}
2. After about two minutes, check that /health reports policy revision ${next} and "rejected": null.
3. Run pnpm format and commit ${path.basename(files.working)}.`);
  } else {
    log(
      `Signed and checked (${channel} revision ${next}, ${entries.length} entries -> ${bundleFile}; ${path.basename(files.working)} left unchanged).`,
    );
  }
  return {
    channel,
    revision: next,
    bundleFile,
    keyId: signer.keyId,
    entryCount: entries.length,
  };
}

// --- kv-revision ---------------------------------------------------------------------------------

function runWrangler(args, { cwd, env }) {
  const { GATEWAY_SIGNING_KEY: _signingKey, ...childEnv } = env ?? {};
  const result = spawnSync("npx", ["--yes", WRANGLER_PACKAGE, ...args], {
    cwd,
    env: childEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

/**
 * Reads the active `policy:active` revision from Cloudflare KV, failing closed on any wrangler,
 * network, auth, JSON, or schema error without echoing secrets or account identifiers.
 * Returns 0 only when `kv key list` succeeds with a valid JSON array containing no `policy:active`.
 */
export function readKvRevision({
  channel,
  gatewayDir = GATEWAY_DIR,
  env = process.env,
  run = runWrangler,
}) {
  if (channel !== "stable" && channel !== "nightly") {
    throw new PolicyStop("--channel must be stable or nightly.");
  }
  const targetArgs = channel === "nightly" ? ["--env", "nightly"] : [];
  const listArgs = [
    "kv",
    "key",
    "list",
    "--prefix",
    "policy:active",
    "--binding",
    "GATEWAY_KV",
    "--remote",
    ...targetArgs,
  ];
  const listResult = run(listArgs, { cwd: gatewayDir, env });
  if (listResult.error) {
    throw new PolicyStop(
      `Cloudflare KV key list (${channel}) could not run wrangler (${listResult.error.code ?? "exec_error"}).`,
    );
  }
  if (listResult.status !== 0) {
    throw new PolicyStop(
      `Cloudflare KV key list (${channel}) failed with exit code ${listResult.status ?? "unknown"}.`,
    );
  }

  let keys;
  try {
    keys = JSON.parse(listResult.stdout);
  } catch {
    throw new PolicyStop(`Cloudflare KV key list (${channel}) returned invalid JSON.`);
  }
  if (!Array.isArray(keys)) {
    throw new PolicyStop(`Cloudflare KV key list (${channel}) did not return a JSON array.`);
  }

  const hasActiveKey = keys.some(
    (entry) => entry !== null && typeof entry === "object" && entry.name === "policy:active",
  );
  if (!hasActiveKey) {
    return 0;
  }

  const getArgs = [
    "kv",
    "key",
    "get",
    "policy:active",
    "--binding",
    "GATEWAY_KV",
    "--remote",
    ...targetArgs,
  ];
  const getResult = run(getArgs, { cwd: gatewayDir, env });
  if (getResult.error) {
    throw new PolicyStop(
      `Cloudflare KV key get (${channel}) could not run wrangler (${getResult.error.code ?? "exec_error"}).`,
    );
  }
  if (getResult.status !== 0) {
    throw new PolicyStop(
      `Cloudflare KV key get (${channel}) failed with exit code ${getResult.status ?? "unknown"}.`,
    );
  }

  let payload;
  try {
    payload = JSON.parse(getResult.stdout);
  } catch {
    throw new PolicyStop(`Cloudflare KV policy:active (${channel}) returned invalid JSON.`);
  }
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new PolicyStop(`Cloudflare KV policy:active (${channel}) must be a JSON object.`);
  }
  const { revision } = payload;
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new PolicyStop(
      `Cloudflare KV policy:active (${channel}) has an invalid or missing revision.`,
    );
  }
  return revision;
}

// --- check ---------------------------------------------------------------------------------------

/**
 * A policy is chosen by its revision alone, so an edit that keeps the old one can lose to a bundle
 * that is already published. Keys need no new revision: they always come from the deployed file.
 */
export function checkRevisions({ gatewayDir, log }) {
  const base = git(gatewayDir, "merge-base", "origin/main", "HEAD")?.trim();
  if (!base) {
    if (process.env.CI) throw new PolicyStop("The policy check needs origin/main and its history.");
    log("Policy revisions not checked: there is no origin/main here.");
    return;
  }
  for (const channel of ["stable", "nightly"]) {
    const { working } = policyFiles(gatewayDir, channel);
    const before = existsSync(working) ? readCommitted(working, base) : null;
    if (!before) continue;
    const after = readJson(working);
    const [was, is] = [before.revision ?? 0, after.revision ?? 0];
    if (is > was || (is === was && samePolicyContent(before, after))) continue;
    throw new PolicyStop(
      `gateway/${path.basename(working)} changed but its revision is ${is === was ? "still " : ""}${is}. ` +
        `The gateway may ignore the change. Set "revision" to ${was + 1} or higher, or run sign.`,
    );
  }
}

// --- Command -------------------------------------------------------------------------------------

const USAGE = `Usage: pnpm gateway:policy draft <recipe.json> [options]
       pnpm gateway:policy promote <provider-id>
       pnpm gateway:policy sign --key <file.pem> [--channel nightly] [--revision n] [--out <file>] [--no-write-policy]
       pnpm gateway:policy sign --key-env <VAR> --channel <nightly|stable> --yes [--revision n] [--current-kv-revision n] [--out <file>] [--no-write-policy]
       pnpm gateway:policy kv-revision [--channel <nightly|stable>]
       pnpm gateway:policy check`;

function parseOptionalIntFlag(raw, flagName) {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new PolicyStop(`${flagName} must be a non-negative integer.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new PolicyStop(`${flagName} must be a safe integer.`);
  }
  return value;
}

export function parseCommand(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv.filter((arg) => arg !== "--"),
      allowPositionals: true,
      allowNegative: true,
      options: {
        channel: { type: "string", default: "stable" },
        "image-host": { type: "string", multiple: true },
        "image-path": { type: "string", multiple: true },
        redirect: { type: "string", multiple: true },
        referer: { type: "boolean" },
        key: { type: "string" },
        "key-env": { type: "string" },
        yes: { type: "boolean", default: false },
        out: { type: "string" },
        "write-policy": { type: "boolean", default: true },
        revision: { type: "string" },
        "current-kv-revision": { type: "string" },
      },
    });
  } catch (error) {
    throw new PolicyStop(`${error.message}\n${USAGE}`);
  }
  const { values: flags, positionals } = parsed;
  const [command, target, ...rest] = positionals;
  const hasKey = flags.key !== undefined;
  const hasKeyEnv = flags["key-env"] !== undefined;
  if (command === "sign" && hasKey && hasKeyEnv) {
    throw new PolicyStop("Pass either --key or --key-env, not both.");
  }
  if (hasKeyEnv && flags["key-env"].trim() === "") {
    throw new PolicyStop("--key-env must name an environment variable.");
  }
  if (flags.out !== undefined && flags.out.trim() === "") {
    throw new PolicyStop("--out must name a file path.");
  }
  const complete = {
    draft: target !== undefined,
    promote: target !== undefined,
    sign: target === undefined && (hasKey || hasKeyEnv),
    "kv-revision": target === undefined,
    check: target === undefined,
  }[command];
  if (!complete || rest.length > 0) throw new PolicyStop(USAGE);
  if (flags.channel !== "stable" && flags.channel !== "nightly") {
    throw new PolicyStop("--channel must be stable or nightly.");
  }
  return { command, target, flags };
}

async function main(argv) {
  const { command, target, flags } = parseCommand(argv);
  if (command === "check") {
    checkRevisions({ gatewayDir: GATEWAY_DIR, log: console.log });
    return;
  }
  if (command === "kv-revision") {
    console.log(readKvRevision({ channel: flags.channel, gatewayDir: GATEWAY_DIR }));
    return;
  }
  const interactive = !process.env.CI && process.stdin.isTTY && process.stdout.isTTY;
  if (command === "sign") {
    const ciMode = flags["key-env"] !== undefined && flags.yes === true;
    if (!interactive && !ciMode) {
      throw new PolicyStop(
        flags["key-env"] !== undefined
          ? "Pass --yes to run sign non-interactively with --key-env."
          : "Run sign yourself in your own terminal, not in CI or an agent session.",
      );
    }
  }
  // pnpm runs scripts from the repository root; paths belong to the folder the user is in.
  const resolve = (file) => path.resolve(process.env.INIT_CWD ?? process.cwd(), file);
  const terminal = interactive
    ? createInterface({ input: process.stdin, output: process.stdout })
    : null;
  const ask = terminal ? (question) => terminal.question(question) : undefined;
  const shared = { channel: flags.channel, gatewayDir: GATEWAY_DIR, ask, log: console.log };
  try {
    if (command === "draft") await draft({ ...shared, recipeFile: resolve(target), flags });
    else if (command === "promote") await promote({ ...shared, providerId: target });
    else {
      const revision = parseOptionalIntFlag(flags.revision, "--revision");
      const currentKvRevision =
        parseOptionalIntFlag(flags["current-kv-revision"], "--current-kv-revision") ?? 0;
      const outFile = flags.out === undefined ? undefined : resolve(flags.out);
      await sign({
        ...shared,
        keyFile: flags.key === undefined ? undefined : resolve(flags.key),
        keyEnv: flags["key-env"],
        yes: flags.yes,
        outFile,
        writePolicy: flags["write-policy"],
        revision,
        currentKvRevision,
      });
    }
  } finally {
    terminal?.close();
  }
}

const started = process.argv[1];
if (started && existsSync(started) && realpathSync(started) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    const known = error instanceof PolicyStop || error?.code === "ENOENT";
    if (!known) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
