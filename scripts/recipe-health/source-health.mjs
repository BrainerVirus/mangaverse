#!/usr/bin/env node
/**
 * The daily source check of a recipe repository, run by .github/workflows/source-health.yml.
 *
 *   node scripts/source-health.mjs check <results.json> [--gateway <url|nightly|direct>] [--parity]
 *   node scripts/source-health.mjs report <results.json> <state.json> [--dry-run]
 *
 * `check` runs scripts/recipe-test.mjs on every recipe (through the web gateway by default in the
 * workflow, checking search, details, chapters, pages, one page image and one cover) and keeps only operation
 * names, HTTP statuses, error codes and field names. `report` keeps one GitHub issue per broken
 * source. They are separate so that the part that talks to the gateway and sites never has the
 * GitHub token, and the part that writes issues never has the gateway sign-in secret.
 *
 * Issues and logs are public: nothing a site sent, no address, no token and no request URL may
 * reach them.
 */
import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/** One failed run is often a short outage. */
const RUNS_BEFORE_ISSUE = 2;
/** An open issue gets a comment when the failure changes, and otherwise this often. */
const COMMENT_EVERY_DAYS = 7;
/** GitHub stops the schedule at 60 days without a commit. */
const REMIND_AFTER_DAYS = 45;
const SOURCE_TIMEOUT_MS = 15 * 60_000;
/** For all sources together. The job stops at 90 minutes and still has to update the issues. */
export const CHECK_TIMEOUT_MS = 70 * 60_000;
const DAY_MS = 86_400_000;

const BOT = "github-actions[bot]";
const OPTIONS_FILE = "source-health.json";
const NIGHTLY_GATEWAY = "https://gateway-nightly.mangaverse.moe";
const GATEWAY_TOKEN_ENV = "MANGAVERSE_GATEWAY_TOKEN";
const GATEWAY_SIGNIN_ENV = "MANGAVERSE_GATEWAY_SIGNIN";
const HEALTH_DEVICE_ID = "00000000-0000-4000-8000-000000000899";

const RECIPE_FILE = /^[A-Za-z0-9_.-]+\.json$/;
const MARKER = /^<!-- source-health (\S+) (\S+) -->/;
const OPERATION = /^[A-Za-z]{1,32}$/;
const FIELD = /^[A-Za-z]{1,40}$/;
const CODE = /^[A-Za-z][A-Za-z0-9._-]{0,80}$/;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const GATEWAY_VERSION = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const DIGEST_HEX = /^[a-f0-9]{64}$/i;
const HTTPS_ORIGIN = /^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i;
const ALLOWED_OPTION_KEYS = new Set(["query", "gateway", "gatewayVersion", "gatewayDigest"]);
/** Names reserved for examples (RFC 2606), as in the template's fixture recipe. */
const EXAMPLE_HOST = /(?:^|\.)(?:example(?:\.(?:com|net|org))?|test|invalid|localhost)$/;

/** Gateway auth/infra failures: fail the check run, never blame a source or open an issue. */
const GATEWAY_INFRA_ERRORS = new Set([
  "gateway.unauthenticated",
  "gateway.not_invited",
  "gateway.session_revoked",
  "gateway.auth_unavailable",
  "gateway.not_configured",
  "gateway.budget_reached",
  "gateway.limiter_unavailable",
  "gateway.gateway_unavailable",
  "gateway.gateway_disabled",
  "gateway.policy_unavailable",
  "gateway.plan_verification_failed",
  "gateway.method_not_allowed",
  "gateway.crypto_unsupported",
  "gateway.internal_error",
]);

const OUTCOMES = { 0: "pass", 1: "recipe-problem", 2: "site-unreachable" };

const NOT_TESTED = { outcome: "not-tested", failures: [] };

/** Safe to print: written here, with no outside text in it. */
export class HealthError extends Error {}

const matching = (pattern, value) =>
  typeof value === "string" && pattern.test(value) ? value : undefined;

// --- check -------------------------------------------------------------------------------------

export function normalizeGateway(value) {
  if (value === undefined) return undefined;
  const trimmed = String(value).trim();
  if (trimmed === "" || trimmed === "direct" || trimmed === "none" || trimmed === "off") {
    return undefined;
  }
  if (trimmed === "nightly") return NIGHTLY_GATEWAY;
  if (/^https:\/\/[a-z0-9.-]+\/?$/i.test(trimmed)) return trimmed.replace(/\/$/, "");
  throw new HealthError('--gateway must be "nightly", "direct", or an https:// host.');
}

/**
 * Resolves a bearer token for the gateway check without ever printing or persisting credentials.
 * Accepts either a pre-minted token in MANGAVERSE_GATEWAY_TOKEN or an invited test account's
 * JSON sign-in credentials in MANGAVERSE_GATEWAY_SIGNIN (`{ url, anonKey, email, password }`).
 */
export async function resolveGatewaySession({
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const directToken = env[GATEWAY_TOKEN_ENV]?.trim();
  if (directToken) {
    return { token: directToken, close: async () => undefined };
  }
  const rawSignin = env[GATEWAY_SIGNIN_ENV]?.trim();
  if (!rawSignin) {
    throw new HealthError(
      `Set ${GATEWAY_TOKEN_ENV} (or ${GATEWAY_SIGNIN_ENV}) to check sources through the gateway.`,
    );
  }
  let credentials;
  try {
    credentials = JSON.parse(rawSignin);
  } catch {
    throw new HealthError(
      `${GATEWAY_SIGNIN_ENV} must be JSON with https url, anonKey, email and password.`,
    );
  }
  const url = typeof credentials?.url === "string" ? credentials.url.trim().replace(/\/$/, "") : "";
  const anonKey = typeof credentials?.anonKey === "string" ? credentials.anonKey.trim() : "";
  const email = typeof credentials?.email === "string" ? credentials.email.trim() : "";
  const password = typeof credentials?.password === "string" ? credentials.password : "";
  if (!HTTPS_ORIGIN.test(url) || !anonKey || !email || !password) {
    throw new HealthError(
      `${GATEWAY_SIGNIN_ENV} must be JSON with https url, anonKey, email and password.`,
    );
  }

  let response;
  try {
    response = await fetchImpl(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: anonKey, "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    throw new HealthError("Could not reach the sign-in server for the gateway check.");
  }
  if (!response.ok) {
    throw new HealthError(`Gateway test account sign-in failed (HTTP ${response.status}).`);
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new HealthError("Gateway test account sign-in returned an unreadable answer.");
  }
  const token = typeof body?.access_token === "string" ? body.access_token.trim() : "";
  if (!token) {
    throw new HealthError("Gateway test account sign-in returned no access token.");
  }

  // Register the session so gateways enforcing sync.session_cutover accept the token.
  try {
    const reg = await fetchImpl(`${url}/rest/v1/rpc/register_session`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "accept-profile": "sync",
        "content-profile": "sync",
      },
      body: JSON.stringify({
        p_device_id: HEALTH_DEVICE_ID,
        p_label: "source-health",
        p_platform: "linux",
      }),
    });
    if (!reg.ok && reg.status !== 404) {
      throw new HealthError(`Could not register gateway health session (HTTP ${reg.status}).`);
    }
  } catch (error) {
    if (error instanceof HealthError) throw error;
    throw new HealthError("Could not reach the session server for the gateway check.");
  }

  return {
    token,
    close: async () => {
      try {
        await fetchImpl(`${url}/auth/v1/logout`, {
          method: "POST",
          headers: { apikey: anonKey, authorization: `Bearer ${token}` },
        });
      } catch {
        // Best-effort cleanup; never hide the check outcome or quote secrets.
      }
    },
  };
}

/** Rebuilt from checked parts. The report's own messages and URLs are never copied. */
function failureLine(problem, requests) {
  const operation = matching(OPERATION, problem?.operation) ?? "recipe";
  const code = matching(CODE, problem?.code);
  const field = matching(FIELD, problem?.field);
  if (code === "extensions.sdk.request.http_error") {
    const status = requests.findLast((request) => request?.operation === operation)?.status;
    if (Number.isInteger(status)) return `${operation}: the site answered HTTP ${status}`;
  }
  if (code !== undefined) return `${operation}: ${code}${field ? ` (field ${field})` : ""}`;
  if (field === "items") return `${operation}: no results found`;
  if (field !== undefined) return `${operation}: ${field} is missing in every result`;
  return `${operation}: failed`;
}

function checkFailureLine(check) {
  const name = matching(OPERATION, check?.name);
  const label =
    name === "pages" ? "page image" : name === "covers" ? "cover image" : (name ?? "parity");
  const code = matching(CODE, check?.code);
  if (code === "extensions.sdk.request.http_error" && Number.isInteger(check?.httpStatus)) {
    return `${label}: the site answered HTTP ${check.httpStatus}`;
  }
  if (code !== undefined) return `${label}: ${code}`;
  return `${label}: failed`;
}

function gatewayInfraError(report) {
  const opCodes = (Array.isArray(report.operations) ? report.operations : [])
    .flatMap((operation) => (Array.isArray(operation?.problems) ? operation.problems : []))
    .map((problem) => matching(CODE, problem?.code));
  const checkCodes = (Array.isArray(report.checks) ? report.checks : [])
    .filter((check) => check?.status === "failed")
    .map((check) => matching(CODE, check?.code));
  return [...opCodes, ...checkCodes].find(
    (code) => code !== undefined && GATEWAY_INFRA_ERRORS.has(code),
  );
}

function summarize(report) {
  if (report.error !== undefined) {
    const code = matching(CODE, report.error?.code) ?? "invalid";
    return [`The recipe file is not valid: ${code}`];
  }
  const requests = Array.isArray(report.requests) ? report.requests : [];
  const opLines = (Array.isArray(report.operations) ? report.operations : [])
    .flatMap((operation) => (Array.isArray(operation?.problems) ? operation.problems : []))
    .filter((problem) => problem?.severity === "error")
    .map((problem) => failureLine(problem, requests));
  const checkLines = (Array.isArray(report.checks) ? report.checks : [])
    .filter((check) => check?.status === "failed")
    .map((check) => checkFailureLine(check));
  return [...new Set([...opLines, ...checkLines])].slice(0, 10);
}

function isExample(file) {
  try {
    return EXAMPLE_HOST.test(new URL(JSON.parse(readFileSync(file, "utf8")).source).hostname);
  } catch {
    return false; // The test itself says what is wrong with the file.
  }
}

/**
 * Per-recipe options in `source-health.json`:
 * `{ "demo.recipe.json": { "query": "a title", "gateway": false, "gatewayVersion": "1.0.0", "gatewayDigest": "..." } }`.
 */
function readOptions() {
  if (!existsSync(OPTIONS_FILE)) return new Map();
  try {
    const parsed = JSON.parse(readFileSync(OPTIONS_FILE, "utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not object");
    }
    const entries = Object.entries(parsed);
    const valid = entries.every(([, options]) => {
      if (options === null || typeof options !== "object" || Array.isArray(options)) return false;
      const keys = Object.keys(options);
      if (keys.length === 0 || keys.some((key) => !ALLOWED_OPTION_KEYS.has(key))) return false;
      if (
        options.query !== undefined &&
        (typeof options.query !== "string" || options.query === "")
      ) {
        return false;
      }
      if (options.gateway !== undefined && typeof options.gateway !== "boolean") return false;
      if (
        options.gatewayVersion !== undefined &&
        (typeof options.gatewayVersion !== "string" ||
          !GATEWAY_VERSION.test(options.gatewayVersion))
      ) {
        return false;
      }
      if (
        options.gatewayDigest !== undefined &&
        (typeof options.gatewayDigest !== "string" || !DIGEST_HEX.test(options.gatewayDigest))
      ) {
        return false;
      }
      return true;
    });
    if (valid) return new Map(entries);
  } catch {
    // Not JSON or bad shape: the same mistake to report.
  }
  throw new HealthError(
    `${OPTIONS_FILE} must map recipe files to { "query"?, "gateway"?, "gatewayVersion"?, "gatewayDigest"? }.`,
  );
}

function childEnvFor(env, gatewayToken) {
  const {
    GH_TOKEN: _ghToken,
    GITHUB_TOKEN: _githubToken,
    [GATEWAY_SIGNIN_ENV]: _signin,
    [GATEWAY_TOKEN_ENV]: _oldToken,
    ...rest
  } = env;
  return gatewayToken === undefined ? rest : { ...rest, [GATEWAY_TOKEN_ENV]: gatewayToken };
}

function runRecipeTest(
  file,
  { query, gateway, gatewayToken, gatewayVersion, gatewayDigest, parity, timeout, env },
) {
  const command = fileURLToPath(new URL("recipe-test.mjs", import.meta.url));
  const args = [
    "--dns-result-order=ipv4first",
    command,
    file,
    "--json",
    ...(query === undefined ? [] : [`--query=${query}`]),
    ...(gateway === undefined
      ? []
      : [
          `--gateway=${gateway}`,
          parity ? "--parity" : "--image",
          ...(gatewayVersion === undefined ? [] : [`--gateway-version=${gatewayVersion}`]),
          ...(gatewayDigest === undefined ? [] : [`--gateway-digest=${gatewayDigest}`]),
        ]),
  ];
  const via = gateway === undefined ? {} : { via: "gateway" };
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      // GitHub's runners have no IPv6 route.
      args,
      {
        timeout,
        killSignal: "SIGKILL",
        maxBuffer: 64 * 1024 * 1024,
        env: childEnvFor(env, gateway === undefined ? undefined : gatewayToken),
      },
      (error, stdout) => {
        if (error?.killed && error.signal === "SIGKILL" && error.code == null) {
          resolve({
            outcome: "site-unreachable",
            ...via,
            failures: ["The test took too long"],
            timedOut: true,
          });
          return;
        }
        // Node also exits 1 when the command itself crashes, so the exit code needs its report.
        let report;
        try {
          report = JSON.parse(stdout);
        } catch {
          resolve({ outcome: "error", ...via, failures: [] });
          return;
        }
        const code = error === null ? 0 : error.code;
        const outcome = OUTCOMES[code];
        if (outcome === undefined || report?.exitCode !== code) {
          resolve({ outcome: "error", ...via, failures: [] });
          return;
        }
        const infra = gatewayInfraError(report);
        if (infra !== undefined) {
          resolve({ outcome: "error", ...via, failures: [infra] });
          return;
        }
        const version = matching(VERSION, report.recipe?.version);
        resolve({
          outcome,
          ...via,
          ...(version !== undefined ? { version } : {}),
          failures: outcome === "pass" ? [] : summarize(report),
        });
      },
    );
  });
}

export async function check(
  resultsFile,
  {
    totalMs = CHECK_TIMEOUT_MS,
    sourceMs = SOURCE_TIMEOUT_MS,
    day = Math.floor(Date.now() / DAY_MS),
    gateway,
    parity = false,
    env = process.env,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  const gatewayUrl = normalizeGateway(gateway);
  const files = readdirSync("recipes")
    .filter((name) => name.endsWith(".json"))
    .sort();
  if (files.length === 0) throw new HealthError("There are no recipes to test.");
  if (!files.every((name) => RECIPE_FILE.test(name))) {
    throw new HealthError("A recipe file name has characters other than letters, digits, . _ -");
  }
  const optionsByFile = readOptions();
  const unknown = [...optionsByFile.keys()].some((name) => !files.includes(name));
  if (unknown) throw new HealthError(`${OPTIONS_FILE} names a recipe that does not exist.`);

  const needsGateway =
    gatewayUrl !== undefined &&
    files.some(
      (file) =>
        !isExample(path.join("recipes", file)) && optionsByFile.get(file)?.gateway !== false,
    );
  const session = needsGateway ? await resolveGatewaySession({ env, fetchImpl }) : undefined;

  const results = [];
  const end = performance.now() + totalMs;
  // Another source is first every day, so slow ones cannot keep the same source untested.
  const first = day % files.length;
  try {
    // One source at a time; the command itself starts at most one request every 2 seconds.
    for (const file of [...files.slice(first), ...files.slice(0, first)]) {
      const target = path.join("recipes", file);
      const left = Math.floor(end - performance.now());
      const fileOptions = optionsByFile.get(file);
      const useGateway = gatewayUrl !== undefined && fileOptions?.gateway !== false;
      let result;
      if (isExample(target)) result = { outcome: "skipped", failures: [] };
      else if (left <= 0) result = NOT_TESTED;
      else {
        result = await runRecipeTest(target, {
          query: fileOptions?.query,
          gateway: useGateway ? gatewayUrl : undefined,
          gatewayToken: useGateway ? session?.token : undefined,
          gatewayVersion: fileOptions?.gatewayVersion,
          gatewayDigest: fileOptions?.gatewayDigest,
          parity,
          timeout: Math.min(sourceMs, left),
          env,
        });
        // Stopped for the sake of the job, which says nothing about this source.
        if (result.timedOut && left < sourceMs) result = NOT_TESTED;
      }
      results.push({ file, ...result });
      console.log(
        [`${file}: ${result.outcome}`, ...result.failures.map((line) => `  ${line}`)].join("\n"),
      );
    }
  } finally {
    await session?.close();
  }
  mkdirSync(path.dirname(resultsFile), { recursive: true });
  writeFileSync(resultsFile, `${JSON.stringify(results, null, 2)}\n`);
}

// --- issue text --------------------------------------------------------------------------------

const sourceName = (file) => file.replace(/(?:\.recipe)?\.json$/, "");

const isGatewayRefusal = (result) =>
  result.via === "gateway" &&
  Array.isArray(result.failures) &&
  result.failures.some((line) => line.includes("gateway."));

function issueTitle(result) {
  const name = sourceName(result.file);
  if (result.via === "gateway") {
    if (result.outcome === "site-unreachable") {
      return `${name}: the site cannot be reached through the web gateway`;
    }
    if (isGatewayRefusal(result)) {
      return `${name}: refused by the web gateway`;
    }
    return `${name}: the recipe needs a fix`;
  }
  return result.outcome === "site-unreachable"
    ? `${name}: the site cannot be reached from GitHub`
    : `${name}: the recipe needs a fix`;
}

function issueExplanation(result) {
  if (result.via === "gateway") {
    if (result.outcome === "site-unreachable") {
      return "**Site unreachable or blocked through the web gateway.** The site did not answer, or it refused requests from the web gateway's network, so web readers are affected. Open the source on web before you change anything.";
    }
    if (isGatewayRefusal(result)) {
      return "**Gateway refusal.** Tested through the web gateway (the path the web app uses). The gateway refused a request for this source, so web readers cannot use it until the recipe or gateway policy is updated.";
    }
    return "**Recipe problem.** Tested through the web gateway (the path the web app uses). The site answered, but the recipe could not read it or a page image failed to load. Open the source on web before you change the recipe.";
  }
  return result.outcome === "site-unreachable"
    ? "**Site unreachable or blocked.** The site did not answer, or it refused the request. This check runs from GitHub's servers, which some sites block, so the source may still work for readers. Open it in the app before you change anything."
    : "**Recipe problem.** The site answered, but the recipe could not read it. The site has probably changed. A block page can also look like this, so open the source in the app before you change the recipe.";
}

function details({ file, version, via, failures }, context) {
  return [
    `Recipe: \`recipes/${file}\`${version === undefined ? "" : ` (${version})`}${via === "gateway" ? " via web gateway" : ""}`,
    "",
    ...failures.map((line) => `- ${line}`),
    "",
    `[This run](${context.runUrl})`,
  ].join("\n");
}

function issueBody(result, since, context) {
  const repro =
    result.via === "gateway"
      ? `MANGAVERSE_GATEWAY_TOKEN=<token> node scripts/recipe-test.mjs recipes/${result.file} --image --gateway nightly`
      : `node scripts/recipe-test.mjs recipes/${result.file}`;
  return `<!-- source-health ${result.file} ${result.outcome} -->
${issueExplanation(result)}

Failing since ${since}.

${details(result, context)}

To see the whole run on your computer: \`${repro}\`

This issue closes by itself when the source passes again. To stop hearing about this kind of failure for this source, close it as **not planned**; reopen it to undo that.
`;
}

function reminderBody(commit, lastCommit) {
  const stops = new Date(lastCommit + 60 * DAY_MS).toISOString().slice(0, 10);
  return `<!-- source-health schedule ${commit} -->
The last commit on main was on ${new Date(lastCommit).toISOString().slice(0, 10)}. GitHub turns off scheduled workflows after 60 days without repository activity, so the daily source check stops around ${stops}.

Push any commit to main to keep it running. If it has already stopped, open **Actions → Source health** and choose **Enable workflow**.

This issue closes by itself after a new commit.
`;
}

// --- report ------------------------------------------------------------------------------------

/** Every GitHub call. A failure names the HTTP status only. */
function createGitHub(repository) {
  const api = (args, input) => {
    let output;
    try {
      output = execFileSync(
        "gh",
        ["api", ...args, ...(input === undefined ? [] : ["--input", "-"])],
        {
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
          stdio: ["pipe", "pipe", "pipe"],
          ...(input === undefined ? {} : { input: JSON.stringify(input) }),
        },
      );
    } catch (error) {
      const status = /HTTP \d{3}/.exec(String(error?.stderr ?? ""))?.[0] ?? "no HTTP status";
      throw new HealthError(`GitHub refused a request (${status}).`);
    }
    return JSON.parse(output);
  };
  const issues = `repos/${repository}/issues`;
  return {
    /** Newest first. Anyone can open an issue in a public repository, so only the bot's count. */
    list: () =>
      api([
        "--paginate",
        "--slurp",
        `${issues}?creator=${encodeURIComponent(BOT)}&state=all&per_page=100`,
      ])
        .flat()
        .filter((issue) => issue.user?.login === BOT && issue.pull_request === undefined)
        .flatMap((issue) => {
          const marker = MARKER.exec(issue.body ?? "");
          return marker === null ? [] : [{ ...issue, source: marker[1], kind: marker[2] }];
        })
        .sort((left, right) => right.number - left.number),
    create: (input) => api(["--method", "POST", issues], input),
    edit: (number, input) => api(["--method", "PATCH", `${issues}/${number}`], input),
    comment: (number, body) => api(["--method", "POST", `${issues}/${number}/comments`], { body }),
  };
}

function readState(file) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    if (state?.formatVersion === 1 && typeof state.sources === "object") return state.sources ?? {};
  } catch {
    // The first run, or a cache that GitHub dropped.
  }
  return {};
}

/** The newest issue of each kind decides: closing it as not planned mutes that kind. */
function mutesOf(own) {
  const newest = new Map();
  for (const issue of own) if (!newest.has(issue.kind)) newest.set(issue.kind, issue);
  return [...newest.values()].filter(
    (issue) => issue.state === "closed" && issue.state_reason === "not_planned",
  );
}

/** Brings the issue of one failing source up to date and returns what to log. */
function reportFailure(result, entry, own, github, context) {
  const { outcome } = result;
  const title = issueTitle(result);
  const body = () => issueBody(result, entry.since, context);
  const noted = () => {
    entry.reported = entry.signature;
    entry.notedAt = context.now;
  };

  // First, so that a muted failure cannot take over an open issue about the other kind.
  const mutes = mutesOf(own);
  const mute = mutes.find((issue) => issue.kind === outcome);
  if (mute !== undefined) return `muted: issue #${mute.number} was closed as not planned`;

  const open = own.filter((issue) => issue.state === "open");
  const issue = open.find(({ kind }) => kind === outcome) ?? open[0];
  if (issue !== undefined) {
    // A lost state file must not cause a second comment about the same failure.
    if (entry.reported === undefined && issue.kind === outcome) noted();
    // One odd run (a timeout in the middle of a real break) is not news either.
    const changed = entry.reported !== entry.signature && entry.sameRuns >= RUNS_BEFORE_ISSUE;
    const due = context.now - (entry.notedAt ?? 0) >= COMMENT_EVERY_DAYS * DAY_MS;
    const steady = entry.reported === entry.signature;
    if (!changed && !(due && steady)) return `issue #${issue.number} is already open`;
    if (context.dryRun) return `[dry-run] would comment on issue #${issue.number}`;
    if (issue.kind !== outcome || issue.title !== title) {
      github.edit(issue.number, { title, body: body() });
    }
    github.comment(
      issue.number,
      changed
        ? `The failure changed.\n\n${issueExplanation(result)}\n\n${details(result, context)}`
        : `Still failing.\n\n${details(result, context)}`,
    );
    noted();
    return `commented on issue #${issue.number}`;
  }

  if (entry.failures < RUNS_BEFORE_ISSUE) return "first failed run, no issue yet";
  // One odd run must not get around a mute.
  if (mutes.length > 0 && entry.sameRuns < RUNS_BEFORE_ISSUE) {
    return "a new kind of failure, no issue yet";
  }
  if (context.dryRun) return `[dry-run] would open issue "${title}"`;
  const created = github.create({ title, body: body(), assignees: [context.assignee] });
  noted();
  return `opened issue #${created.number}`;
}

function updateSource(result, state, own, github, context) {
  const { file, outcome, failures } = result;
  if (outcome === "skipped") return "skipped: an example source";
  if (outcome === "error") {
    const code = matching(CODE, failures?.[0]);
    throw new HealthError(
      code === undefined ? "the test command itself failed" : `the check itself failed (${code})`,
    );
  }
  if (outcome === "not-tested") throw new HealthError("not tested, the run was out of time");
  if (outcome === "pass") {
    delete state[file];
    const issue = own.find((candidate) => candidate.state === "open");
    if (issue === undefined) return "passes";
    if (context.dryRun) return `[dry-run] passes, would close issue #${issue.number}`;
    github.edit(issue.number, { state: "closed", state_reason: "completed" });
    github.comment(issue.number, `The source passes again. [This run](${context.runUrl})`);
    return `passes, closed issue #${issue.number}`;
  }
  const previous = state[file];
  const signature = [result.via ?? "direct", outcome, ...failures].join("\n");
  state[file] = {
    ...previous,
    failures: (previous?.failures ?? 0) + 1,
    since: previous?.since ?? new Date(context.now).toISOString().slice(0, 10),
    signature,
    sameRuns: previous?.signature === signature ? previous.sameRuns + 1 : 1,
  };
  return reportFailure(result, state[file], own, github, context);
}

function updateReminder(own, github, context) {
  const issue = own.find(({ state }) => state === "open") ?? own[0];
  const [commit, seconds] = execFileSync("git", ["log", "-1", "--format=%H %ct"], {
    encoding: "utf8",
  }).split(" ");
  const lastCommit = Number(seconds) * 1000;
  const quiet = context.now - lastCommit >= REMIND_AFTER_DAYS * DAY_MS;
  if (issue?.state === "open") {
    if (quiet) return `issue #${issue.number} is already open`;
    if (context.dryRun) return `[dry-run] would close reminder issue #${issue.number}`;
    github.edit(issue.number, { state: "closed", state_reason: "completed" });
    return `closed issue #${issue.number}`;
  }
  if (!quiet) return "active";
  // Closed by hand without a commit since: they know. The commit itself is compared, because its
  // date can be older than the push. The check only closes a reminder after another commit.
  if (issue?.kind === commit) return "already reminded";
  if (context.dryRun) return "[dry-run] would open schedule reminder issue";
  const created = github.create({
    title: "The daily source check will stop soon",
    body: reminderBody(commit, lastCommit),
    assignees: [context.assignee],
  });
  return `opened issue #${created.number}`;
}

/** Returns the exit code: 1 when the check itself did not work. A broken source is not that. */
export function report(resultsFile, stateFile, { dryRun = false } = {}) {
  const { env } = process;
  const repository = matching(/^[\w.-]+\/[\w.-]+$/, env.GITHUB_REPOSITORY);
  const runId = matching(/^\d+$/, env.GITHUB_RUN_ID);
  const assignee = matching(/^[A-Za-z0-9-]+$/, env.HEALTH_ASSIGNEE);
  if (repository === undefined || runId === undefined || assignee === undefined) {
    throw new HealthError("Set GITHUB_REPOSITORY, GITHUB_RUN_ID and HEALTH_ASSIGNEE.");
  }
  const context = {
    now: Date.now(),
    assignee,
    runUrl: `https://github.com/${repository}/actions/runs/${runId}`,
    dryRun,
  };
  const results = JSON.parse(readFileSync(resultsFile, "utf8"));
  const state = readState(stateFile);
  const github = createGitHub(repository);
  const issues = github.list();
  const issuesOf = (source) => issues.filter((issue) => issue.source === source);

  let failed = false;
  // One refused call must not hide the other sources.
  const attempt = (name, update) => {
    try {
      console.log(`${name}: ${update()}`);
    } catch (error) {
      failed = true;
      console.log(`${name}: ${error instanceof HealthError ? error.message : "unexpected error"}`);
    }
  };

  for (const result of results) {
    attempt(result.file, () => updateSource(result, state, issuesOf(result.file), github, context));
  }
  const present = new Set(["schedule", ...results.map(({ file }) => file)]);
  for (const file of Object.keys(state)) if (!present.has(file)) delete state[file];
  for (const issue of issues) {
    if (issue.state !== "open" || present.has(issue.source)) continue;
    attempt(`issue #${issue.number}`, () => {
      if (dryRun) return "[dry-run] would close, its recipe is gone";
      github.edit(issue.number, { state: "closed", state_reason: "completed" });
      return "closed, its recipe is gone";
    });
  }
  attempt("schedule", () => updateReminder(issuesOf("schedule"), github, context));

  if (!dryRun) {
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, `${JSON.stringify({ formatVersion: 1, sources: state }, null, 2)}\n`);
  }
  return failed ? 1 : 0;
}

function parseCli(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        gateway: { type: "string" },
        parity: { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
      },
    });
  } catch {
    throw new HealthError(
      "Usage: source-health.mjs check <results> [--gateway <url|nightly|direct>] [--parity] | report <results> <state> [--dry-run]",
    );
  }
  return { values: parsed.values, positionals: parsed.positionals };
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  try {
    const { values, positionals } = parseCli(process.argv.slice(2));
    const [action, resultsFile, stateFile] = positionals;
    if (action === "check" && resultsFile !== undefined && stateFile === undefined) {
      await check(resultsFile, { gateway: values.gateway, parity: values.parity });
    } else if (action === "report" && resultsFile !== undefined && stateFile !== undefined) {
      process.exitCode = report(resultsFile, stateFile, { dryRun: values["dry-run"] });
    } else {
      throw new HealthError(
        "Usage: source-health.mjs check <results> [--gateway <url|nightly|direct>] [--parity] | report <results> <state> [--dry-run]",
      );
    }
  } catch (error) {
    // Logs are public too, so an unexpected error is named and not quoted.
    console.error(error instanceof HealthError ? error.message : `Unexpected ${error?.name}`);
    process.exitCode = 1;
  }
}
