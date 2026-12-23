#!/usr/bin/env node
// Uploads a signed source catalogue (#788, docs/source-catalog.md) through
// `sync.publish_catalog`. It never signs: the input is the envelope `sealSourceCatalog` made.
//
// Usage: node scripts/sync/publish-catalog.mjs [--hosted] --channel stable|nightly --file <envelope.json>
//
// The envelope is verified first with the app's own code and public keys, and refused when
// the app would refuse it or hide one of its sources. Until the owner adds the keys to
// packages/extensions/src/core/catalog/public-keys.ts, that refuses every catalogue.
// Needs built packages: pnpm exec turbo run build --filter=@app/extensions
//
// Default: the local stack, from `supabase status -o env`. `--hosted` (opt-in): SUPABASE_URL
// and SUPABASE_SERVICE_ROLE_KEY from the environment or the gitignored repo-root `.env.local`.
// Prints one JSON line. No key or token is ever printed.

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { InviteAdminError } from "./invite-admin-core.mjs";
import { readDotEnv, readLocalStatus, resolveConfig } from "./manage-invites.mjs";

const CHANNELS = new Set(["stable", "nightly"]);
const REQUEST_TIMEOUT_MS = 30_000;

/** A refusal whose message is safe to print. */
class PublishError extends Error {}

function parseArgs(argv) {
  const options = { hosted: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--hosted") {
      options.hosted = true;
    } else if (arg === "--channel" || arg === "--file") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new PublishError(`${arg} needs a value`);
      }
      options[arg.slice(2)] = value;
      index += 1;
    } else {
      throw new PublishError(`unknown argument ${JSON.stringify(arg)}`);
    }
  }
  if (!CHANNELS.has(options.channel)) {
    throw new PublishError("--channel must be stable or nightly");
  }
  if (options.file === undefined) throw new PublishError("--file is required");
  return options;
}

async function loadVerifier() {
  try {
    const module = await import("../../packages/extensions/dist/core/catalog/index.js");
    return module.verifySourceCatalog;
  } catch (error) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
    throw new PublishError(
      "the catalogue verifier is not built; run `pnpm exec turbo run build --filter=@app/extensions`",
    );
  }
}

async function verify(envelope, { channel, keys }) {
  const verifySourceCatalog = await loadVerifier();
  // No saved floor here: the server refuses a revision that is not higher.
  const result = await verifySourceCatalog(envelope, { channel, keys, floor: null });
  if (!result.ok) throw new PublishError(`${result.error.code}: ${result.error.message}`);
  const { rejected } = result.value;
  if (rejected.length > 0) {
    const list = rejected.map((item) => `${item.id ?? `#${item.index}`} (${item.code})`);
    throw new PublishError(`the app would hide these sources: ${list.join(", ")}`);
  }
  return result.value;
}

async function upload(envelope, { apiUrl, serviceKey, channel, revision, fetchImpl }) {
  let response;
  try {
    response = await fetchImpl(`${apiUrl}/rest/v1/rpc/publish_catalog`, {
      method: "POST",
      // The service key rides in `apikey`, which fetch would carry to another origin.
      redirect: "error",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Profile": "sync",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_channel: channel, p_revision: revision, p_envelope: envelope }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new PublishError(
      `no answer from Supabase, so revision ${revision} may or may not be published; run this again to find out`,
    );
  }
  if (response.ok) return;
  const body = await response.json().catch(() => null);
  if (body?.code === "SG003") {
    throw new PublishError(
      `revision ${revision} is not higher than the published ${channel} revision ${body.details}`,
    );
  }
  throw new PublishError(
    `publish_catalog failed (HTTP ${response.status}${body?.code ? `, ${body.code}` : ""})`,
  );
}

/** Runs the command. Returns the exit code; never throws. `io.keys` replaces the app's keys in tests. */
export async function runCli(argv, io) {
  try {
    const { hosted, channel, file } = parseArgs(argv);
    let envelope;
    try {
      envelope = io.readFile(file);
    } catch {
      throw new PublishError(`cannot read ${file}`);
    }
    const catalog = await verify(envelope, { channel, keys: io.keys });
    const { apiUrl, serviceKey } = resolveConfig({ hosted, ...io });
    // Hosted writes send the service key over the network.
    const target = new URL(apiUrl);
    if (hosted && target.protocol !== "https:") {
      throw new PublishError("--hosted needs an https SUPABASE_URL");
    }
    const { revision } = catalog;
    await upload(envelope, { apiUrl, serviceKey, channel, revision, fetchImpl: io.fetchImpl });
    io.stdout(
      `${JSON.stringify({ channel, revision, sources: catalog.sources.length, host: target.host })}\n`,
    );
    return 0;
  } catch (error) {
    const known = error instanceof PublishError || error instanceof InviteAdminError;
    io.stderr(`FAIL: ${known ? error.message : "unexpected failure"}\n`);
    return 1;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  process.exitCode = await runCli(process.argv.slice(2), {
    env: process.env,
    fetchImpl: fetch,
    readLocalStatus,
    readDotEnv,
    readFile: (path) => readFileSync(path, "utf8"),
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
