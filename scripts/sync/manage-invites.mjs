#!/usr/bin/env node
// Owner CLI for invite administration (docs/invite-admin.md). Same core as the
// `accounts` Edge Function and the `POST /api/invite-admin` endpoint (scripts/sync/invite-admin-core.mjs).
//
// Usage:
//   node scripts/sync/manage-invites.mjs [--hosted] list
//   node scripts/sync/manage-invites.mjs [--hosted] invite  --email <address> [--no-send] [--show-link]
//   node scripts/sync/manage-invites.mjs [--hosted] resend  --email <address> | --user-id <id> [--show-link]
//   node scripts/sync/manage-invites.mjs [--hosted] disable --email <address> | --user-id <id> --confirm <address>
//   node scripts/sync/manage-invites.mjs [--hosted] enable  --email <address> | --user-id <id>
//   node scripts/sync/manage-invites.mjs [--hosted] remove  --email <address> | --user-id <id> --confirm <address>
//
// The owner credential is the service-role key. Default: the local stack, from
// `supabase status -o env`. `--hosted` (opt-in): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and
// SUPABASE_ANON_KEY from the environment or the gitignored repo-root `.env.local`; a missing
// URL or key refuses before any network call. The gateway's KV `disabled-users` list is
// updated when CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and GATEWAY_KV_NAMESPACE_ID are set.
// INVITE_ADMIN_OWNER_USER_ID (optional) stops the owner disabling or removing themself.
//
// With SITE_URL set, invite and resend make an invite link instead of asking for a code.
// RESEND_API_KEY and INVITE_EMAIL_FROM email it; `--show-link` prints it, because whoever has the
// link can sign in.
//
// Output: one JSON result line on stdout, one JSON audit line per operation on stderr.
// Apart from `--show-link`, no key, token, password or code is ever printed; errors carry a code and an HTTP status.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  InviteAdminError,
  cloudflareRevocationStore,
  createInviteAdmin,
} from "./invite-admin-core.mjs";
import { createInviteLinks, resendMailer } from "../../supabase/functions/_shared/invite-links.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const COMMANDS = new Set(["list", "invite", "resend", "disable", "enable", "remove"]);

export function readLocalStatus() {
  const output = execFileSync("supabase", ["status", "-o", "env"], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return parseEnvLines(output);
}

export function readDotEnv(path) {
  if (!existsSync(path)) return {};
  return parseEnvLines(readFileSync(path, "utf8"));
}

/** KEY=value lines (dotenv or `supabase status -o env`), quotes stripped, nothing printed. */
export function parseEnvLines(text) {
  const values = {};
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (match === null) continue;
    values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return values;
}

/** Parses argv into a command and options; unknown flags are refused. */
export function parseArgs(argv) {
  const options = { hosted: false, sendCode: true, showLink: false };
  let command;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--"))
        throw new InviteAdminError("invalid_request", `${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === "--hosted") options.hosted = true;
    else if (arg === "--no-send") options.sendCode = false;
    else if (arg === "--show-link") options.showLink = true;
    else if (arg === "--email") options.email = value();
    else if (arg === "--user-id") options.userId = value();
    else if (arg === "--confirm") options.confirm = value();
    else if (command === undefined && COMMANDS.has(arg)) command = arg;
    else throw new InviteAdminError("invalid_request", `unknown argument ${JSON.stringify(arg)}`);
  }
  if (command === undefined) throw new InviteAdminError("invalid_request", "a command is required");
  return { command, options };
}

/**
 * Resolves the owner's credentials. Refuses (`not_configured`) without a service-role key;
 * that refusal happens before any network call.
 */
export function resolveConfig({ hosted, env, readLocalStatus: readStatus, readDotEnv: readFile }) {
  const pick = (source, name) => {
    const value = source[name];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  };
  const fileValues = hosted ? readFile(join(repoRoot, ".env.local")) : {};
  const get = (name) => pick(env, name) ?? pick(fileValues, name);
  let apiUrl;
  let serviceKey;
  let anonKey;
  if (hosted) {
    apiUrl = get("SUPABASE_URL");
    serviceKey = get("SUPABASE_SERVICE_ROLE_KEY");
    anonKey = get("SUPABASE_ANON_KEY");
    const missing = [];
    if (apiUrl === undefined) missing.push("SUPABASE_URL");
    if (serviceKey === undefined) missing.push("SUPABASE_SERVICE_ROLE_KEY");
    if (missing.length > 0) {
      throw new InviteAdminError(
        "not_configured",
        `hosted mode needs ${missing.join(" + ")} (nothing was read or written)`,
      );
    }
  } else {
    let status;
    try {
      status = readStatus();
    } catch {
      throw new InviteAdminError(
        "not_configured",
        "`supabase status` failed; is the local stack running?",
      );
    }
    apiUrl = pick(status, "API_URL") ?? pick(status, "SUPABASE_URL") ?? "http://127.0.0.1:54321";
    serviceKey = pick(status, "SERVICE_ROLE_KEY") ?? pick(status, "SECRET_KEY");
    anonKey = pick(status, "ANON_KEY") ?? pick(status, "PUBLISHABLE_KEY");
    if (serviceKey === undefined) {
      throw new InviteAdminError(
        "not_configured",
        "no service-role key from `supabase status`; is the stack running?",
      );
    }
  }
  const accountId = pick(env, "CLOUDFLARE_ACCOUNT_ID");
  const apiToken = pick(env, "CLOUDFLARE_API_TOKEN");
  const namespaceId = pick(env, "GATEWAY_KV_NAMESPACE_ID");
  return {
    apiUrl: apiUrl.replace(/\/+$/, ""),
    serviceKey,
    anonKey,
    ownerUserId: pick(env, "INVITE_ADMIN_OWNER_USER_ID"),
    siteUrl: get("SITE_URL"),
    resend: { apiKey: get("RESEND_API_KEY"), from: get("INVITE_EMAIL_FROM") },
    kv: accountId && apiToken && namespaceId ? { accountId, apiToken, namespaceId } : undefined,
  };
}

function linksFor(config, fetchImpl) {
  if (config.siteUrl === undefined) return undefined;
  if (!URL.canParse(config.siteUrl))
    throw new InviteAdminError("not_configured", "SITE_URL is not a URL");
  const { apiKey, from } = config.resend;
  return createInviteLinks({
    apiUrl: config.apiUrl,
    serviceKey: config.serviceKey,
    siteUrl: config.siteUrl,
    fetchImpl,
    mailer: apiKey && from ? resendMailer({ apiKey, from, fetchImpl }) : undefined,
  });
}

function target(options) {
  if (options.userId !== undefined) return { userId: options.userId };
  if (options.email !== undefined) return { email: options.email };
  throw new InviteAdminError("invalid_request", "--email or --user-id is required");
}

/** Runs one command. Returns the exit code; never throws. */
export async function runCli(argv, io) {
  const writeOut = (value) => io.stdout(`${JSON.stringify(value)}\n`);
  const writeErr = (value) => io.stderr(`${JSON.stringify(value)}\n`);
  try {
    const { command, options } = parseArgs(argv);
    const config = resolveConfig({
      hosted: options.hosted,
      env: io.env,
      readLocalStatus: io.readLocalStatus,
      readDotEnv: io.readDotEnv,
    });
    const admin = createInviteAdmin({
      apiUrl: config.apiUrl,
      serviceKey: config.serviceKey,
      anonKey: config.anonKey,
      fetchImpl: io.fetchImpl,
      revocations:
        config.kv === undefined
          ? undefined
          : cloudflareRevocationStore({ ...config.kv, fetchImpl: io.fetchImpl }),
      ownerUserId: config.ownerUserId,
      links: linksFor(config, io.fetchImpl),
      actor: options.hosted ? "cli:hosted" : "cli:local",
      audit: (event) => writeErr({ event: "invite_admin", ...event }),
      randomSecret: io.randomSecret,
    });
    let result;
    if (command === "list") result = { invitees: await admin.list() };
    else if (command === "invite")
      result = await admin.invite(options.email, { sendCode: options.sendCode });
    else if (command === "resend") result = await admin.resend(target(options));
    else if (command === "disable") result = await admin.disable(target(options), options.confirm);
    else if (command === "enable") result = await admin.enable(target(options));
    else result = await admin.remove(target(options), options.confirm);
    if (result.link !== undefined && !options.showLink) {
      const { url: _url, ...link } = result.link;
      result = { ...result, link };
    }
    writeOut(result);
    return 0;
  } catch (error) {
    // InviteAdminError messages are built from operation names and statuses only.
    const code = error instanceof InviteAdminError ? error.code : "upstream";
    const message = error instanceof InviteAdminError ? error.message : "unexpected failure";
    writeErr({ error: code, message });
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
    randomSecret: () => randomBytes(24).toString("hex"),
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
