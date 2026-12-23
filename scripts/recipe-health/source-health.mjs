#!/usr/bin/env node
/**
 * The daily source check of a recipe repository, run by .github/workflows/source-health.yml.
 *
 *   node scripts/source-health.mjs check <results.json>
 *   node scripts/source-health.mjs report <results.json> <state.json>
 *
 * `check` runs scripts/recipe-test.mjs on every recipe and keeps only operation names, HTTP
 * statuses, error codes and field names. `report` keeps one GitHub issue per broken source.
 * They are separate so that the part that talks to the sites never has the GitHub token.
 *
 * Issues and logs are public: nothing a site sent, no address and no request URL may reach them.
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

/** One failed run is often a short outage. */
const RUNS_BEFORE_ISSUE = 2;
/** An open issue gets a comment when the failure changes, and otherwise this often. */
const COMMENT_EVERY_DAYS = 7;
/** GitHub stops the schedule at 60 days without a commit. */
const REMIND_AFTER_DAYS = 45;
const SOURCE_TIMEOUT_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

const BOT = "github-actions[bot]";
const OPTIONS_FILE = "source-health.json";
const RECIPE_FILE = /^[A-Za-z0-9_.-]+\.json$/;
const MARKER = /^<!-- source-health (\S+) (\S+) -->/;
const OPERATION = /^[A-Za-z]{1,32}$/;
const FIELD = /^[A-Za-z]{1,40}$/;
const CODE = /^[A-Za-z][A-Za-z0-9._-]{0,80}$/;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
/** Names reserved for examples (RFC 2606), as in the template's fixture recipe. */
const EXAMPLE_HOST = /(?:^|\.)(?:example(?:\.(?:com|net|org))?|test|invalid|localhost)$/;

const OUTCOMES = { 0: "pass", 1: "recipe-problem", 2: "site-unreachable" };

/** Safe to print: written here, with no outside text in it. */
class HealthError extends Error {}

const matching = (pattern, value) =>
  typeof value === "string" && pattern.test(value) ? value : undefined;

// --- check -------------------------------------------------------------------------------------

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

function summarize(report) {
  if (report.error !== undefined) {
    const code = matching(CODE, report.error?.code) ?? "invalid";
    return [`The recipe file is not valid: ${code}`];
  }
  const requests = Array.isArray(report.requests) ? report.requests : [];
  const lines = (Array.isArray(report.operations) ? report.operations : [])
    .flatMap((operation) => (Array.isArray(operation?.problems) ? operation.problems : []))
    .filter((problem) => problem?.severity === "error")
    .map((problem) => failureLine(problem, requests));
  return [...new Set(lines)].slice(0, 10);
}

function isExample(file) {
  try {
    return EXAMPLE_HOST.test(new URL(JSON.parse(readFileSync(file, "utf8")).source).hostname);
  } catch {
    return false; // The test itself says what is wrong with the file.
  }
}

/**
 * Optional search texts, by recipe file: `{ "demo.recipe.json": { "query": "a title" } }`. For a
 * source where the default search finds nothing, or finds a title with paid chapters.
 */
function readQueries() {
  if (!existsSync(OPTIONS_FILE)) return new Map();
  try {
    const entries = Object.entries(JSON.parse(readFileSync(OPTIONS_FILE, "utf8")));
    if (entries.every(([, options]) => typeof options.query === "string" && options.query !== "")) {
      return new Map(entries.map(([file, { query }]) => [file, query]));
    }
  } catch {
    // Not JSON: the same mistake to report.
  }
  throw new HealthError(`${OPTIONS_FILE} must map recipe files to { "query": "text" }.`);
}

function runRecipeTest(file, query) {
  const command = fileURLToPath(new URL("recipe-test.mjs", import.meta.url));
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      // GitHub's runners have no IPv6 route.
      [
        "--dns-result-order=ipv4first",
        command,
        file,
        "--json",
        ...(query === undefined ? [] : [`--query=${query}`]),
      ],
      { timeout: SOURCE_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 },
      (error, stdout) => {
        if (error?.killed && error.signal === "SIGKILL" && error.code == null) {
          resolve({ outcome: "site-unreachable", failures: ["The test took too long"] });
          return;
        }
        // Node also exits 1 when the command itself crashes, so the exit code needs its report.
        let report;
        try {
          report = JSON.parse(stdout);
        } catch {
          resolve({ outcome: "error", failures: [] });
          return;
        }
        const code = error === null ? 0 : error.code;
        const outcome = OUTCOMES[code];
        if (outcome === undefined || report?.exitCode !== code) {
          resolve({ outcome: "error", failures: [] });
          return;
        }
        const version = matching(VERSION, report.recipe?.version);
        resolve({
          outcome,
          ...(version !== undefined ? { version } : {}),
          failures: outcome === "pass" ? [] : summarize(report),
        });
      },
    );
  });
}

async function check(resultsFile) {
  const files = readdirSync("recipes")
    .filter((name) => name.endsWith(".json"))
    .sort();
  if (files.length === 0) throw new HealthError("There are no recipes to test.");
  if (!files.every((name) => RECIPE_FILE.test(name))) {
    throw new HealthError("A recipe file name has characters other than letters, digits, . _ -");
  }
  const queries = readQueries();
  const unknown = [...queries.keys()].some((name) => !files.includes(name));
  if (unknown) throw new HealthError(`${OPTIONS_FILE} names a recipe that does not exist.`);
  const results = [];
  // One source at a time; the command itself starts at most one request every 2 seconds.
  for (const file of files) {
    const target = path.join("recipes", file);
    const result = isExample(target)
      ? { outcome: "skipped", failures: [] }
      : await runRecipeTest(target, queries.get(file));
    results.push({ file, ...result });
    console.log(
      [`${file}: ${result.outcome}`, ...result.failures.map((line) => `  ${line}`)].join("\n"),
    );
  }
  mkdirSync(path.dirname(resultsFile), { recursive: true });
  writeFileSync(resultsFile, `${JSON.stringify(results, null, 2)}\n`);
}

// --- issue text --------------------------------------------------------------------------------

const sourceName = (file) => file.replace(/(?:\.recipe)?\.json$/, "");

const TITLE = {
  "recipe-problem": (name) => `${name}: the recipe needs a fix`,
  "site-unreachable": (name) => `${name}: the site cannot be reached from GitHub`,
};

const EXPLANATION = {
  "recipe-problem":
    "**Recipe problem.** The site answered, but the recipe could not read it. The site has probably changed. A block page can also look like this, so open the source in the app before you change the recipe.",
  "site-unreachable":
    "**Site unreachable or blocked.** The site did not answer, or it refused the request. This check runs from GitHub's servers, which some sites block, so the source may still work for readers. Open it in the app before you change anything.",
};

function details({ file, version, failures }, context) {
  return [
    `Recipe: \`recipes/${file}\`${version === undefined ? "" : ` (${version})`}`,
    "",
    ...failures.map((line) => `- ${line}`),
    "",
    `[This run](${context.runUrl})`,
  ].join("\n");
}

function issueBody(result, since, context) {
  return `<!-- source-health ${result.file} ${result.outcome} -->
${EXPLANATION[result.outcome]}

Failing since ${since}.

${details(result, context)}

To see the whole run on your computer: \`node scripts/recipe-test.mjs recipes/${result.file}\`

This issue closes by itself when the source passes again. To stop hearing about this kind of failure for this source, close it as **not planned**; reopen it to undo that.
`;
}

function reminderBody(lastCommit) {
  const stops = new Date(lastCommit + 60 * DAY_MS).toISOString().slice(0, 10);
  return `<!-- source-health schedule inactive -->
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

/** Brings the issue of one failing source up to date and returns what to log. */
function reportFailure(result, entry, issue, github, context) {
  const { file, outcome } = result;
  const title = TITLE[outcome](sourceName(file));
  const body = () => issueBody(result, entry.since, context);
  const noted = () => {
    entry.reported = entry.signature;
    entry.notedAt = context.now;
  };

  if (issue?.state === "open") {
    // A lost state file must not cause a second comment about the same failure.
    if (entry.reported === undefined && issue.kind === outcome) noted();
    // One odd run (a timeout in the middle of a real break) is not news either.
    const changed = entry.reported !== entry.signature && entry.sameRuns >= RUNS_BEFORE_ISSUE;
    const due = context.now - (entry.notedAt ?? 0) >= COMMENT_EVERY_DAYS * DAY_MS;
    const steady = entry.reported === entry.signature;
    if (!changed && !(due && steady)) return `issue #${issue.number} is already open`;
    if (issue.kind !== outcome) github.edit(issue.number, { title, body: body() });
    github.comment(
      issue.number,
      changed
        ? `The failure changed.\n\n${EXPLANATION[outcome]}\n\n${details(result, context)}`
        : `Still failing.\n\n${details(result, context)}`,
    );
    noted();
    return `commented on issue #${issue.number}`;
  }

  if (entry.failures < RUNS_BEFORE_ISSUE) return "first failed run, no issue yet";
  if (issue?.state_reason === "not_planned") {
    if (issue.kind === outcome) return `muted: issue #${issue.number} was closed as not planned`;
    // One odd run must not get around the mute.
    if (entry.sameRuns < RUNS_BEFORE_ISSUE) return "a new kind of failure, no issue yet";
  }
  const created = github.create({ title, body: body(), assignees: [context.assignee] });
  noted();
  return `opened issue #${created.number}`;
}

function updateSource(result, state, issue, github, context) {
  const { file, outcome, failures } = result;
  if (outcome === "skipped") return "skipped: an example source";
  if (outcome === "error") throw new HealthError("the test command itself failed");
  if (outcome === "pass") {
    delete state[file];
    if (issue?.state !== "open") return "passes";
    github.edit(issue.number, { state: "closed", state_reason: "completed" });
    github.comment(issue.number, `The source passes again. [This run](${context.runUrl})`);
    return `passes, closed issue #${issue.number}`;
  }
  const previous = state[file];
  const signature = [outcome, ...failures].join("\n");
  state[file] = {
    ...previous,
    failures: (previous?.failures ?? 0) + 1,
    since: previous?.since ?? new Date(context.now).toISOString().slice(0, 10),
    signature,
    sameRuns: previous?.signature === signature ? previous.sameRuns + 1 : 1,
  };
  return reportFailure(result, state[file], issue, github, context);
}

function updateReminder(issue, github, context) {
  const lastCommit =
    Number(execFileSync("git", ["log", "-1", "--format=%ct"], { encoding: "utf8" })) * 1000;
  const quiet = context.now - lastCommit >= REMIND_AFTER_DAYS * DAY_MS;
  if (issue?.state === "open") {
    if (quiet) return `issue #${issue.number} is already open`;
    github.edit(issue.number, { state: "closed", state_reason: "completed" });
    return `closed issue #${issue.number}`;
  }
  if (!quiet) return "active";
  // Closed by hand without a commit since: they know.
  if (issue !== undefined && Date.parse(issue.created_at) > lastCommit) return "already reminded";
  const created = github.create({
    title: "The daily source check will stop soon",
    body: reminderBody(lastCommit),
    assignees: [context.assignee],
  });
  return `opened issue #${created.number}`;
}

/** Returns the exit code: 1 when the check itself did not work. A broken source is not that. */
function report(resultsFile, stateFile) {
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
  };
  const results = JSON.parse(readFileSync(resultsFile, "utf8"));
  const state = readState(stateFile);
  const github = createGitHub(repository);
  const issues = github.list();
  const issueFor = (source) => {
    const own = issues.filter((issue) => issue.source === source);
    return own.find((issue) => issue.state === "open") ?? own[0];
  };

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
    attempt(result.file, () => updateSource(result, state, issueFor(result.file), github, context));
  }
  const present = new Set(["schedule", ...results.map(({ file }) => file)]);
  for (const file of Object.keys(state)) if (!present.has(file)) delete state[file];
  for (const issue of issues) {
    if (issue.state !== "open" || present.has(issue.source)) continue;
    attempt(`issue #${issue.number}`, () => {
      github.edit(issue.number, { state: "closed", state_reason: "completed" });
      return "closed, its recipe is gone";
    });
  }
  attempt("schedule", () => updateReminder(issueFor("schedule"), github, context));

  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, `${JSON.stringify({ formatVersion: 1, sources: state }, null, 2)}\n`);
  return failed ? 1 : 0;
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const [action, resultsFile, stateFile] = process.argv.slice(2);
  try {
    if (action === "check" && resultsFile !== undefined) await check(resultsFile);
    else if (action === "report" && stateFile !== undefined) {
      process.exitCode = report(resultsFile, stateFile);
    } else
      throw new HealthError("Usage: source-health.mjs check <results> | report <results> <state>");
  } catch (error) {
    // Logs are public too, so an unexpected error is named and not quoted.
    console.error(error instanceof HealthError ? error.message : `Unexpected ${error?.name}`);
    process.exitCode = 1;
  }
}
