#!/usr/bin/env node
/**
 * Prepares the gateway's host policy (gateway/README.md, "Adding a source without a deploy").
 *
 *   pnpm gateway:policy draft <recipe.json> [--channel nightly] [--image-host h]... [--image-path p]...
 *                       [--redirect "from-host https://to-host/path"]... [--referer | --no-referer]
 *   pnpm gateway:policy promote <provider-id>
 *   pnpm gateway:policy sign --key <file.pem> [--channel nightly] [--revision n]
 *
 * `draft` adds an unsigned entry to the policy file and asks for what a recipe cannot state.
 * `promote` copies a source that was checked on nightly to the stable policy. `sign` is for the
 * owner only: it signs the new entries and the whole bundle, checks the result with the
 * Worker's own code, and prints the command that publishes it. Nothing here uses the network.
 */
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
import { resolveTrustRoot } from "../gateway/src/policy-artifact.ts";
import { signPolicyBundle, verifyPolicyBundle } from "../gateway/src/policy-bundle.ts";
import { descriptorSigningBytes, gatewaySignedDescriptor } from "../gateway/src/signatures.ts";

const GATEWAY_DIR = fileURLToPath(new URL("../gateway", import.meta.url));
const WRANGLER = "npx wrangler@4.172.1";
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

function draftRequest({ method = "GET", url, headers, params = {} }) {
  const used = Object.entries(params).filter(([name]) => url.includes(`{${name}}`));
  return {
    method,
    url,
    ...(headers ? { headers } : {}),
    ...(used.length > 0
      ? { params: Object.fromEntries(used.map(([name, { type }]) => [name, { type }])) }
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

function describe({ document, ...entry }) {
  const paths = [
    ...new Set(Object.values(document.resources ?? {}).flatMap((r) => r.pathTemplates)),
  ];
  return [
    nameOf(entry),
    `  hosts:       ${hostsOf(document).join(", ")}`,
    `  operations:  ${Object.keys(document.operations).join(", ")}`,
    `  image paths: ${paths.join(", ") || "none"}`,
    `  Referer:     ${document.imageReferer === "origin" ? document.source : "not sent"}`,
  ].join("\n");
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

/** Loads the owner's key and finds its id, so the wrong key is refused before anything is signed. */
function loadSigner(keyFile, deployed) {
  const { mode } = statSync(keyFile);
  if ((mode & 0o077) !== 0) {
    throw new PolicyStop(`Other users can read ${keyFile}. Fix: chmod 600 "${keyFile}"`);
  }
  let key;
  try {
    key = createPrivateKey(readFileSync(keyFile, "utf8"));
  } catch {
    throw new PolicyStop(`${keyFile} is not a private key.`);
  }
  const publicKey = createPublicKey(key).export({ format: "jwk" }).x;
  const record = deployed.publisherKeys.find(
    (item) => item.publicKey === publicKey && deployed.bundleKeys.includes(item.keyId),
  );
  if (key.asymmetricKeyType !== "ed25519" || !record) {
    throw new PolicyStop(`${keyFile} is not one of: ${deployed.bundleKeys.join(", ")}`);
  }
  return {
    keyId: record.keyId,
    sign: (bytes) => signBytes(null, bytes, key).toString("base64url"),
  };
}

function signEntry(entry, { keyId, sign }) {
  const identity = { ...entry, publisherId: PUBLISHER_ID, keyId };
  const signature = sign(descriptorSigningBytes(gatewaySignedDescriptor(identity)));
  const { providerId, version, revision, digest, ...rest } = entry;
  const signed = { publisherId: PUBLISHER_ID, keyId, signature };
  return { providerId, version, revision, digest, ...signed, ...rest };
}

/** Digests are recomputed, so hand edits to a draft are signed as they are now. */
async function signEntries(entries, signer) {
  return Promise.all(
    entries.map(async (entry) =>
      entry.signature === undefined
        ? signEntry({ ...entry, digest: await documentDigest(entry.document) }, signer)
        : entry,
    ),
  );
}

export async function sign({
  keyFile,
  channel,
  revision,
  gatewayDir,
  ask,
  log,
  nowMs = Date.now(),
}) {
  const { files, deployed, policy } = readPolicies(gatewayDir, channel);
  const signer = loadSigner(keyFile, deployed);
  const lowest = Math.max(deployed.revision, policy.revision) + 1;
  const next = revision ?? lowest;
  if (!Number.isSafeInteger(next) || next < lowest) {
    throw new PolicyStop(`--revision must be ${lowest} or higher.`);
  }

  const drafts = policy.entries.filter((entry) => entry.signature === undefined);
  log(`Channel ${channel}, revision ${next}, ${policy.entries.length} entries.`);
  log(drafts.length > 0 ? `New:\n${drafts.map(describe).join("\n")}` : "No new entries.");
  const absent = deployed.entries.filter(
    ({ digest }) => !policy.entries.some((entry) => entry.digest === digest),
  );
  if (absent.length > 0) log(`Closed on this channel: ${absent.map(nameOf).join(", ")}`);
  if (!/^yes$/i.test((await ask('\nType "yes" to sign: ')).trim())) {
    throw new PolicyStop("Nothing was signed.");
  }

  const entries = await signEntries(policy.entries, signer);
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

  const root = await resolveTrustRoot(deployed, undefined);
  if (!root.ok) throw new PolicyStop(`policy.json has unusable keys: ${root.reason}`);
  const { bundleKeys } = deployed;
  const trust = { channel, trustRoot: root.value, bundleKeys, nowMs };
  const result = await verifyPolicyBundle(bundle, trust);
  if (!result.ok) throw new PolicyStop(`The gateway would refuse this bundle: ${result.reason}`);
  const summary = await result.registry.summary();
  if (summary.entries.length !== entries.length) {
    const kept = new Set(summary.entries.map((entry) => entry.digest));
    const bad = entries.filter((entry) => !kept.has(entry.digest)).map(nameOf);
    throw new PolicyStop(`The gateway would refuse these entries: ${bad.join(", ")}`);
  }

  mkdirSync(path.dirname(files.bundle), { recursive: true });
  writeFileSync(files.bundle, bundle);
  writeJson(files.working, { ...policy, revision: next, entries });
  const target = channel === "nightly" ? " --env nightly" : "";
  log(`
Signed and checked. What is left for you:

1. Publish it, from the gateway folder. --remote matters: without it wrangler writes a local copy.
     cd "${gatewayDir}"
     ${WRANGLER} kv key put policy:active --path "${files.bundle}" --binding GATEWAY_KV --remote${target}
2. After about two minutes, check that /health reports policy revision ${next} and "rejected": null.
3. Run pnpm format and commit ${path.basename(files.working)}.`);
}

// --- Command -------------------------------------------------------------------------------------

const USAGE = `Usage: pnpm gateway:policy draft <recipe.json> [options]
       pnpm gateway:policy promote <provider-id>
       pnpm gateway:policy sign --key <file.pem> [--channel nightly] [--revision n]`;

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
        revision: { type: "string" },
      },
    });
  } catch (error) {
    throw new PolicyStop(`${error.message}\n${USAGE}`);
  }
  const { values: flags, positionals } = parsed;
  const [command, target, ...rest] = positionals;
  const complete = {
    draft: target !== undefined,
    promote: target !== undefined,
    sign: target === undefined && flags.key !== undefined,
  }[command];
  if (!complete || rest.length > 0) throw new PolicyStop(USAGE);
  if (flags.channel !== "stable" && flags.channel !== "nightly") {
    throw new PolicyStop("--channel must be stable or nightly.");
  }
  return { command, target, flags };
}

async function main(argv) {
  const { command, target, flags } = parseCommand(argv);
  const interactive = !process.env.CI && process.stdin.isTTY && process.stdout.isTTY;
  if (command === "sign" && !interactive) {
    throw new PolicyStop("Run sign yourself in your own terminal, not in CI or an agent session.");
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
      const revision = flags.revision === undefined ? undefined : Number(flags.revision);
      await sign({ ...shared, keyFile: resolve(flags.key), revision });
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
