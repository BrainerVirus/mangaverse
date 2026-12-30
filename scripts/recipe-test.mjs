#!/usr/bin/env node
/**
 * Tests one recipe against its real site, or against responses recorded earlier.
 *
 *   pnpm recipe:test <file> [--query text] [--op search] [--record dir] [--replay dir] [--json]
 *                    [--parity] [--gateway nightly]
 *
 * It validates the recipe, then runs search, details, chapters and pages, each with a real
 * result of the step before. It uses the app's own engine, request checks, declared-domain
 * limits and private-address checks, and starts at most one request every 2 seconds.
 *
 * Exit codes: 0 pass, 1 recipe problem (also a wrong argument), 2 site unreachable.
 *
 * `--parity` also checks what makes a source work like the built-in one: latest and popular
 * lists, covers and pages that download, whole chapter lists and ids that stay the same.
 *
 * `--gateway` asks through the web gateway, as the website does, with the sign-in token in
 * MANGAVERSE_GATEWAY_TOKEN. The recipe must be in that gateway's signed policy first.
 *
 * A live run without it uses this computer's IP. A pass does not prove the site works through the web
 * gateway, which has its own IP and its own host policy.
 */
import { lookup } from "node:dns/promises";
import { existsSync, realpathSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import {
  RECIPE_LIMITS,
  RECIPE_OPERATIONS,
  isDeclaredRecipeHost,
  parseRecipeDocument,
} from "../packages/extensions-sdk/dist/index.js";
import { WEB_TRAFFIC_USER_AGENT } from "../packages/shared/dist/index.js";
import { fetchThroughGateway } from "../packages/platform/dist/gateway.js";
import {
  runRecipeImageCheck,
  runRecipeParity,
} from "../packages/extensions-sdk/dist/recipe-parity.js";
import {
  RECIPE_TEST_DEFAULT_QUERY,
  RECIPE_TEST_PACE_MS,
  runRecipeTest,
} from "../packages/extensions-sdk/dist/recipe-test.js";

export const EXIT = { pass: 0, "recipe-problem": 1, "site-unreachable": 2 };
export const GATEWAY_NOTE =
  "This ran from your computer's IP address. It does not prove the site works through the web gateway.";

export const RECORDING_NOTE =
  "Responses are saved as the site sent them. They may hold your IP address, a session token or a nonce. Check the files before you commit them.";

const NIGHTLY_GATEWAY = "https://gateway-nightly.mangaverse.moe";
const GATEWAY_TOKEN = "MANGAVERSE_GATEWAY_TOKEN";

const INDEX_FILE = "recording.json";
const BODY_FILE = /^\d{2,3}-[A-Za-z]+\.(?:json|html)$/;

const COMMAND =
  typeof BUNDLED_APP_VERSION === "string" ? "node scripts/recipe-test.mjs" : "pnpm recipe:test";

const USAGE = `Usage: ${COMMAND} <file> [options]

  --query <text>             What to search for (default: "${RECIPE_TEST_DEFAULT_QUERY}")
  --op <name>                Test one operation; the steps it needs run first
                             (${RECIPE_OPERATIONS.join(", ")})
  --record <dir>             Save the responses of a run that passes
  --replay <dir>             Use saved responses instead of the network
  --image                    Also download and check one page image and one cover
  --parity                   Also check that it works like the built-in source
  --gateway <url>            Ask through the web gateway; "nightly" is the nightly one.
                             Needs a sign-in token in ${GATEWAY_TOKEN}
  --gateway-version <ver>    Pin a gateway policy entry version (with --gateway)
  --gateway-digest <sha256>  Pin a gateway policy entry digest (with --gateway)
  --json                     Print one JSON report

Exit codes: 0 pass, 1 recipe problem, 2 site unreachable`;

/** A mistake in the command line or the files it names; shown without a stack. */
class CommandError extends Error {}

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

export function parseCommand(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        query: { type: "string" },
        op: { type: "string" },
        record: { type: "string" },
        replay: { type: "string" },
        json: { type: "boolean", default: false },
        image: { type: "boolean", default: false },
        parity: { type: "boolean", default: false },
        gateway: { type: "string" },
        "gateway-version": { type: "string" },
        "gateway-digest": { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new CommandError(error.message);
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  if (positionals.length !== 1) throw new CommandError("Name one recipe file.");
  if (values.record !== undefined && values.replay !== undefined) {
    throw new CommandError("Use --record or --replay, not both.");
  }
  if (values.parity && (values.op ?? values.record ?? values.replay) !== undefined) {
    throw new CommandError("--parity runs every step on the real site. Use it alone.");
  }
  if (values.image && values.parity) {
    throw new CommandError("--parity already checks page images. Use one or the other.");
  }
  if (values.image && (values.op ?? values.record ?? values.replay) !== undefined) {
    throw new CommandError("--image runs every step on the real site. Use it alone.");
  }
  if (values.gateway !== undefined && values.replay !== undefined) {
    throw new CommandError("Use --gateway or --replay, not both.");
  }
  const gateway = values.gateway === "nightly" ? NIGHTLY_GATEWAY : values.gateway;
  // The token goes there, so never over plain http and never to an address with more in it.
  if (gateway !== undefined && !/^https:\/\/[a-z0-9.-]+\/?$/i.test(gateway)) {
    throw new CommandError("--gateway takes an https address, or nightly.");
  }
  const gatewayVersion = values["gateway-version"];
  const gatewayDigest = values["gateway-digest"];
  if ((gatewayVersion !== undefined || gatewayDigest !== undefined) && gateway === undefined) {
    throw new CommandError("--gateway-version and --gateway-digest require --gateway.");
  }
  if (gatewayVersion !== undefined && !/^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/.test(gatewayVersion)) {
    throw new CommandError("--gateway-version must be a valid version string.");
  }
  if (gatewayDigest !== undefined && !/^[a-f0-9]{64}$/i.test(gatewayDigest)) {
    throw new CommandError("--gateway-digest must be a 64-character hex SHA-256 digest.");
  }
  if (values.op !== undefined && !RECIPE_OPERATIONS.includes(values.op)) {
    throw new CommandError(
      `Unknown operation "${values.op}". Use one of: ${RECIPE_OPERATIONS.join(", ")}.`,
    );
  }
  // pnpm runs scripts from the repository root; paths belong to the folder the user is in.
  const base =
    process.env.npm_lifecycle_event === "recipe:test"
      ? (process.env.INIT_CWD ?? process.cwd())
      : process.cwd();
  const resolve = (value) => (value === undefined ? undefined : path.resolve(base, value));
  return {
    ...values,
    gateway,
    gatewayVersion,
    gatewayDigest: gatewayDigest?.toLowerCase(),
    file: resolve(positionals[0]),
    record: resolve(values.record),
    replay: resolve(values.replay),
  };
}

/** Standard web-browser User-Agent the desktop app and gateway send for recipe requests. */
export function userAgent() {
  return WEB_TRAFFIC_USER_AGENT;
}

/**
 * The desktop main process's own transport: every hop re-checks the declared domains, resolves
 * the host, refuses private addresses and connects only to the address it checked.
 */
export async function createLiveSend(domains, overrides = {}) {
  const { fetchNetworkResponse, nodeRequestHop } =
    await import("../apps/desktop/src/main/main-process-fetch.ts");
  const requestHop = overrides.requestHop ?? nodeRequestHop;
  const resolveHostAddresses =
    overrides.resolveHostAddresses ??
    (async (hostname) => (await lookup(hostname, { all: true })).map(({ address }) => address));
  const allowed = async (url) => {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && isDeclaredRecipeHost(domains, hostname);
  };

  /** The answer as bytes, for a page of text and a picture alike. */
  const load = async (request, waitForTurn) => {
    const startedAt = Date.now();
    let hops = 0;
    let waitedMs = 0;
    const deps = {
      resolveHostAddresses,
      requestHop: async (hop) => {
        hops += 1;
        if (hops > 1) {
          const waitingSince = Date.now();
          await waitForTurn();
          waitedMs += Date.now() - waitingSince;
        }
        // The recipe's own timeout, as in the app: waiting for a turn is not the site being slow.
        return requestHop({ ...hop, deadline: startedAt + request.timeoutMs + waitedMs });
      },
    };
    const deadline = startedAt + request.timeoutMs + 5 * RECIPE_TEST_PACE_MS;
    try {
      const response = await fetchNetworkResponse(request.url, allowed, deps, deadline, {
        method: request.method ?? "GET",
        headers: request.headers,
        ...(request.body !== undefined ? { body: request.body } : {}),
      });
      return { ok: true, value: response };
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "network.transport-error";
      return failure(code, error instanceof Error ? error.message : "Network request failed.");
    }
  };
  const send = async (request, waitForTurn) => {
    const answer = await load(request, waitForTurn);
    return answer.ok ? toTextAnswer(answer.value) : answer;
  };
  /** Pictures go the same way, with the same address checks. */
  send.fetchImage = load;
  return send;
}

/** What the engine reads: the status, the headers and the body as text. */
function toTextAnswer({ status, headers, body, finalUrl }) {
  if (body.byteLength > RECIPE_LIMITS.responseBytes) {
    return failure("network.body-too-large", "The response is larger than the app allows.");
  }
  return {
    ok: true,
    value: {
      status,
      headers: Object.fromEntries(
        Object.entries(headers).map(([name, value]) => [name, [value].flat()[0]]),
      ),
      bodyText: new TextDecoder().decode(body),
      finalUrl,
    },
  };
}

/**
 * Asks the way the website does: the gateway checks each address against its signed policy.
 * `version` and `digest` are the gateway descriptor's (not the recipe's); when omitted, the
 * gateway resolves the highest-revision active reviewed plan for `recipe.id`.
 */
export async function createGatewaySend(recipe, { url, accessToken, version, digest, fetchImpl }) {
  const load = async (request, operation) => {
    try {
      const response = await fetchThroughGateway(
        { url },
        {
          providerId: recipe.id,
          ...(version !== undefined ? { version } : {}),
          ...(digest !== undefined ? { digest } : {}),
          operation,
          targetUrl: request.url,
          ...(request.method !== undefined && request.method !== "GET"
            ? { method: request.method }
            : {}),
          ...(request.body !== undefined ? { body: request.body } : {}),
          ...(request.headers?.["content-type"] !== undefined
            ? { contentType: request.headers["content-type"] }
            : {}),
          accessToken,
          signal: AbortSignal.timeout(request.timeoutMs),
          ...(fetchImpl !== undefined ? { fetchImpl } : {}),
        },
      );
      const body = new Uint8Array(await response.arrayBuffer());
      const refusal = gatewayRefusal(response, body);
      if (refusal !== undefined) {
        return failure(`gateway.${refusal}`, `The gateway answered "${refusal}".`);
      }
      return {
        ok: true,
        value: { status: response.status, headers: Object.fromEntries(response.headers), body },
      };
    } catch {
      return failure("network.transport-error", "The gateway did not answer.");
    }
  };
  const send = async (request) => {
    const answer = await load(request, request.operation);
    return answer.ok ? toTextAnswer(answer.value) : answer;
  };
  send.fetchImage = (request) => load(request, request.kind);
  return send;
}

const KNOWN_GATEWAY_ERRORS = new Set([
  "bad_url",
  "unauthenticated",
  "not_invited",
  "session_revoked",
  "auth_unavailable",
  "not_configured",
  "plan_required",
  "plan_not_found",
  "plan_mismatch",
  "plan_denied",
  "route_disabled",
  "blocked_address",
  "redirect_not_allowed",
  "invalid_redirect",
  "too_many_redirects",
  "not_available",
  "method_not_allowed",
  "rate_limited",
  "upstream_error",
  "upstream_timeout",
  "body_too_large",
  "content_type_not_allowed",
  "budget_reached",
  "limiter_unavailable",
  "gateway_unavailable",
  "gateway_disabled",
  "policy_unavailable",
  "plan_verification_failed",
  "crypto_unsupported",
  "internal_error",
]);

/** The gateway's own refusals are JSON with a known `error`; anything else came from the site. */
function gatewayRefusal(response, body) {
  if (response.ok || !response.headers.get("content-type")?.includes("json")) return undefined;
  try {
    const { error } = JSON.parse(new TextDecoder().decode(body));
    return typeof error === "string" && KNOWN_GATEWAY_ERRORS.has(error) ? error : undefined;
  } catch {
    return undefined;
  }
}

function requestKey({ operation, stepIndex, method, url, body }) {
  return JSON.stringify([operation, stepIndex, method, url, body ?? null]);
}

/** Wraps `send` and keeps each successful response. Headers are never saved. */
export function createRecorder(send) {
  const responses = [];
  return {
    responses,
    send: async (request, waitForTurn) => {
      const result = await send(request, waitForTurn);
      // A page that refuses the reader often shows their IP, and is no use in a replay.
      if (result.ok && result.value.status >= 200 && result.value.status < 300) {
        const { operation, stepIndex, method, url, body } = request;
        const { status, bodyText } = result.value;
        responses.push({ operation, stepIndex, method, url, body, status, bodyText });
      }
      return result;
    },
  };
}

/** A recording may come from someone else, so a link in it must not lead to another file. */
async function readRegularFile(file) {
  if (!(await lstat(file)).isFile()) throw new Error(`${file} is not a regular file.`);
  return readFile(file, "utf8");
}

async function readIndex(directory) {
  let text;
  try {
    text = await readRegularFile(path.join(directory, INDEX_FILE));
  } catch {
    throw new CommandError(`No recording found in ${directory}. Make one with --record.`);
  }
  let index;
  try {
    index = JSON.parse(text);
  } catch {
    throw new CommandError(`${path.join(directory, INDEX_FILE)} is not valid JSON.`);
  }
  const valid =
    index?.formatVersion === 1 &&
    Array.isArray(index.responses) &&
    // File names come from a file: they may not point outside the recording.
    index.responses.every((entry) => BODY_FILE.test(entry?.file));
  if (!valid) throw new CommandError(`${path.join(directory, INDEX_FILE)} is not a recording.`);
  return index;
}

/** Refuses a folder with other files in it, before any request is made. */
async function checkRecordDirectory(directory) {
  if (!existsSync(directory)) return;
  const entries = await readdir(directory);
  if (entries.length === 0) return;
  if (!entries.includes(INDEX_FILE)) {
    throw new CommandError(`${directory} has other files in it. Choose an empty folder.`);
  }
  await readIndex(directory);
}

async function writeRecording(directory, recipe, command, responses) {
  await mkdir(directory, { recursive: true });
  if (existsSync(path.join(directory, INDEX_FILE))) {
    const previous = await readIndex(directory);
    await Promise.all(
      previous.responses.map(({ file }) => rm(path.join(directory, file), { force: true })),
    );
  }
  const entries = responses.map(({ bodyText, ...entry }, position) => {
    const kind = recipe.operations[entry.operation]?.response === "html" ? "html" : "json";
    const file = `${String(position + 1).padStart(2, "0")}-${entry.operation}.${kind}`;
    return { bodyText, entry: { ...entry, file } };
  });
  await Promise.all(
    entries.map(({ bodyText, entry }) => writeFile(path.join(directory, entry.file), bodyText)),
  );
  const index = {
    formatVersion: 1,
    recipe: { id: recipe.id, version: recipe.version },
    query: command.query ?? RECIPE_TEST_DEFAULT_QUERY,
    ...(command.op !== undefined ? { op: command.op } : {}),
    responses: entries.map(({ entry }) => entry),
  };
  await writeFile(path.join(directory, INDEX_FILE), `${JSON.stringify(index, null, 2)}\n`);
}

function createReplaySend(directory, index) {
  const byRequest = new Map();
  for (const entry of index.responses) {
    const key = requestKey(entry);
    byRequest.set(key, [...(byRequest.get(key) ?? []), entry]);
  }
  return async (request) => {
    const matches = byRequest.get(requestKey(request)) ?? [];
    const entry = matches.length > 1 ? matches.shift() : matches[0];
    if (entry === undefined) {
      return failure(
        "recipe-test.not-recorded",
        "The recording has no answer for this request. Record it again.",
      );
    }
    try {
      const bodyText = await readRegularFile(path.join(directory, entry.file));
      return { ok: true, value: { status: entry.status, headers: {}, bodyText } };
    } catch {
      return failure(
        "recipe-test.not-recorded",
        `${entry.file} is missing or is not a regular file. Record it again.`,
      );
    }
  };
}

/** Site text goes to a terminal, so control characters must not reach it. */
function plain(text) {
  // oxlint-disable-next-line no-control-regex
  return String(text).replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ");
}

function formatBytes(bytes) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function resultLabel(result) {
  const label =
    result?.title ?? result?.titles?.[0]?.value ?? result?.imageUrl ?? result?.id ?? "(no title)";
  return plain(label).trim().slice(0, 80);
}

function requestLine(report) {
  const step = report.step > 0 ? ` step ${report.step + 1}` : "";
  const answer =
    report.error === undefined
      ? `HTTP ${report.status}, ${report.durationMs} ms, ${formatBytes(report.bytes)}`
      : `failed: ${report.error}`;
  return plain(`${report.operation}${step}: ${report.method} ${report.url} -> ${answer}`);
}

function operationLines(report) {
  const lines = [];
  if (report.count > 0) {
    const names = report.results.slice(0, 5).map(resultLabel).join(" | ");
    lines.push(`${report.operation}: ${report.count} found: ${names}`);
  }
  for (const { severity, message } of report.problems) {
    lines.push(plain(`${report.operation}: ${severity}: ${message}`));
  }
  return lines;
}

const CHECK_MARK = { ok: "ok", warning: "LOOK", failed: "FAIL" };
const checkLine = ({ name, status, message }) =>
  plain(`parity ${name}: ${CHECK_MARK[status]}: ${message}`);

/** The parity run keeps every result; a report needs a few. */
const withSamples = (report) => ({
  ...report,
  operations: report.operations.map((entry) => ({ ...entry, results: entry.results.slice(0, 5) })),
});

function gatewayToken() {
  const token = process.env[GATEWAY_TOKEN]?.trim();
  if (token) return token;
  throw new CommandError(`Set ${GATEWAY_TOKEN} to the sign-in token of an invited account.`);
}

const VERDICT = {
  pass: "PASS",
  "recipe-problem": "FAIL: the recipe has a problem",
  "site-unreachable": "FAIL: the site could not be reached",
};

async function loadRecipe(file) {
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new CommandError(`Cannot read ${file}.`);
  }
  return parseRecipeDocument(text);
}

/** Runs the command and returns its exit code. `transport` replaces the network in tests. */
export async function main(
  argv,
  { print = console.log, printError = console.error, transport } = {},
) {
  try {
    const command = parseCommand(argv);
    if (command.help) {
      print(USAGE);
      return 0;
    }
    const parsed = await loadRecipe(command.file);
    if (!parsed.ok) {
      const { code, message } = parsed.error;
      if (command.json) {
        print(JSON.stringify({ outcome: "recipe-problem", exitCode: 1, error: { code, message } }));
      } else print(`${plain(message)}\n${VERDICT["recipe-problem"]}`);
      return 1;
    }
    const recipe = parsed.value;
    const recording = command.replay !== undefined ? await readIndex(command.replay) : undefined;
    if (command.record !== undefined) await checkRecordDirectory(command.record);

    const source =
      recording !== undefined
        ? createReplaySend(command.replay, recording)
        : command.gateway !== undefined
          ? await createGatewaySend(recipe, {
              url: command.gateway,
              accessToken: gatewayToken(),
              version: command.gatewayVersion,
              digest: command.gatewayDigest,
              fetchImpl: transport?.fetchImpl,
            })
          : (transport?.send ?? (await createLiveSend(recipe.domains, transport)));
    const recorder = command.record !== undefined ? createRecorder(source) : undefined;
    const say = command.json ? () => undefined : print;
    say(
      `${plain(recipe.name)} ${recipe.version}, ${
        recording !== undefined
          ? "from recorded responses"
          : `live${command.gateway === undefined ? "" : ` through ${command.gateway}`}, one request every 2 seconds`
      }`,
    );
    const query = command.query ?? recording?.query;
    const operation = command.op ?? recording?.op;
    const options = {
      send: recorder?.send ?? source,
      userAgent: userAgent(),
      ...(query !== undefined ? { query } : {}),
      ...(operation !== undefined ? { operation } : {}),
      ...(recording !== undefined ? { paceMs: 0 } : {}),
      ...(transport?.paceMs !== undefined ? { paceMs: transport.paceMs } : {}),
      onRequest: (request) => say(requestLine(request)),
      onOperation: (result) => operationLines(result).forEach((line) => say(line)),
      ...(transport?.gate !== undefined ? { gate: transport.gate } : {}),
      ...(command.gateway !== undefined ? { surface: "web" } : {}),
    };
    const checked = command.parity
      ? await runRecipeParity(recipe, {
          ...options,
          fetchImage: source.fetchImage,
          onCheck: (check) => say(checkLine(check)),
        })
      : command.image
        ? await runRecipeImageCheck(recipe, {
            ...options,
            fetchImage: source.fetchImage,
            onCheck: (check) => say(checkLine(check)),
          })
        : undefined;
    const report =
      checked === undefined
        ? await runRecipeTest(recipe, options)
        : { ...withSamples(checked.test), outcome: checked.outcome, checks: checked.checks };

    let recorded = false;
    // Only a pass is saved: a block can look like any other failure, and its page may show the
    // user's IP.
    if (recorder !== undefined && report.outcome === "pass") {
      await writeRecording(command.record, recipe, command, recorder.responses);
      recorded = true;
    }

    const exitCode = EXIT[report.outcome];
    const live = recording === undefined;
    if (command.json) {
      print(
        JSON.stringify(
          {
            recipe: { id: recipe.id, name: recipe.name, version: recipe.version },
            mode: live ? "live" : "replay",
            ...(command.gateway !== undefined ? { via: "gateway" } : {}),
            exitCode,
            ...report,
            ...(live && command.gateway === undefined ? { note: GATEWAY_NOTE } : {}),
          },
          null,
          2,
        ),
      );
      if (recorded) printError(RECORDING_NOTE);
      return exitCode;
    }
    if (report.skipped.length > 0) say(`Not run: ${report.skipped.join(", ")}`);
    if (recorder !== undefined) {
      say(
        recorded
          ? `Responses saved in ${command.record}`
          : "Responses not saved: only a run that passes is saved.",
      );
      if (recorded) say(RECORDING_NOTE);
    }
    say(VERDICT[report.outcome]);
    if (live && command.gateway === undefined) say(GATEWAY_NOTE);
    return exitCode;
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    printError(`${error.message}\n\n${USAGE}`);
    return 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  process.exitCode = await main(process.argv.slice(2));
}
