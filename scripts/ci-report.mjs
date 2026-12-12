#!/usr/bin/env node
/**
 * Per-job CI timing report from a `gh run view --json jobs` payload.
 *
 * The audit measured a run's cost as sum(completedAt - startedAt) per job, minus the
 * wall time from the first job start to the last job completion. This script does the
 * same arithmetic and prints it, so before/after shard changes are compared the same
 * way instead of by eyeballing job durations in the web UI.
 *
 * Usage:
 *   gh run view <run-id> --json jobs | node scripts/ci-report.mjs
 *   node scripts/ci-report.mjs <jobs.json>
 *   node scripts/ci-report.mjs --file jobs.json --json
 *
 * Input is either {"jobs":[...]} (the gh shape) or a bare array of jobs. Only fields
 * name, conclusion, startedAt and completedAt are read.
 *
 * No dependency: plain Node ESM.
 */
import { readFileSync } from "node:fs";

const USAGE = `Per-job CI timing report from a gh run jobs payload.

Usage:
  gh run view <run-id> --json jobs | node scripts/ci-report.mjs [options]
  node scripts/ci-report.mjs <path|-> [options]

Options:
  --file <path>  Read the payload from a file ("-" for stdin); same as the positional path.
  --json         Print the computed report as JSON instead of a table.
  --help         Print this help.

Each job's minutes are (completedAt - startedAt). Unmeasured jobs (queued, cancelled
before start, still running) are listed but excluded from the sums. "wall" is the
first startedAt to the last completedAt, which is the number a shard change moves.`;

function fail(message) {
  process.stderr.write(`ci-report: ${message}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const options = { file: null, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case "--file": {
        index += 1;
        if (index >= argv.length) fail("--file needs a value");
        options.file = argv[index];
        break;
      }
      case "--json":
        options.json = true;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        if (arg.startsWith("-") && arg !== "-") fail(`unknown argument: ${arg} (see --help)`);
        if (options.file !== null) fail(`unexpected extra argument: ${arg}`);
        options.file = arg;
    }
  }
  return options;
}

const parseTime = (value) => {
  if (typeof value !== "string" || value.length === 0) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

const round = (value) => Math.round(value * 100) / 100;
const minutes = (ms) => round(ms / 60_000);
const clock = (time) => (time === null ? "—" : new Date(time).toISOString().slice(11, 19));

function buildReport(payload) {
  const jobs = Array.isArray(payload) ? payload : payload?.jobs;
  if (!Array.isArray(jobs) || jobs.length === 0) {
    fail('payload has no jobs (expected {"jobs":[...]} from `gh run view --json jobs`)');
  }
  const measured = [];
  const unmeasured = [];
  for (const job of jobs) {
    const startedAt = parseTime(job.startedAt);
    const completedAt = parseTime(job.completedAt);
    const conclusion = job.conclusion ?? job.status ?? "unknown";
    const entry = {
      name: job.name ?? job.databaseId ?? "(unnamed)",
      conclusion,
      startedAt,
      completedAt,
      // A skipped job can carry completedAt < startedAt in the API; it did no work and
      // would otherwise subtract from the run's sum.
      minutes:
        conclusion === "skipped" || startedAt === null || completedAt === null
          ? null
          : minutes(Math.max(0, completedAt - startedAt)),
    };
    if (entry.minutes === null) unmeasured.push(entry);
    else measured.push(entry);
  }
  measured.sort((a, b) => a.startedAt - b.startedAt || b.minutes - a.minutes);
  const starts = measured.map((entry) => entry.startedAt);
  const ends = measured.map((entry) => entry.completedAt);
  const wallStart = starts.length > 0 ? Math.min(...starts) : null;
  const wallEnd = ends.length > 0 ? Math.max(...ends) : null;
  const sum = measured.reduce((total, entry) => total + entry.minutes, 0);
  const slowest = measured.reduce(
    (worst, entry) => (worst === null || entry.minutes > worst.minutes ? entry : worst),
    null,
  );
  // E2E shards are the wall-clock bound; report their balance when the run has them.
  const shards = measured.filter((entry) => /^E2E \d+\/\d+$/.test(entry.name));
  const shardSpread =
    shards.length > 0
      ? round(
          Math.max(...shards.map((entry) => entry.minutes)) -
            Math.min(...shards.map((entry) => entry.minutes)),
        )
      : null;
  return {
    jobs: measured,
    unmeasured,
    totals: {
      measuredJobs: measured.length,
      unmeasuredJobs: unmeasured.length,
      minutes: round(sum),
      wallMinutes: wallStart !== null && wallEnd !== null ? minutes(wallEnd - wallStart) : null,
      wallStart: wallStart === null ? null : new Date(wallStart).toISOString(),
      wallEnd: wallEnd === null ? null : new Date(wallEnd).toISOString(),
      slowest: slowest ? { name: slowest.name, minutes: slowest.minutes } : null,
      e2e: shards.length
        ? {
            shards: shards.length,
            minutes: round(shards.reduce((total, entry) => total + entry.minutes, 0)),
            maxMinutes: round(Math.max(...shards.map((entry) => entry.minutes))),
            minMinutes: round(Math.min(...shards.map((entry) => entry.minutes))),
            spreadMinutes: shardSpread,
            idealMinutes: round(
              shards.reduce((total, entry) => total + entry.minutes, 0) / shards.length,
            ),
            potentialWallSavingMinutes: round(
              Math.max(...shards.map((entry) => entry.minutes)) -
                shards.reduce((total, entry) => total + entry.minutes, 0) / shards.length,
            ),
          }
        : null,
    },
  };
}

function printTable(report) {
  const width = Math.max(4, ...report.jobs.map((entry) => entry.name.length));
  const lines = [
    `${"job".padEnd(width)}  conclusion  minutes  window`,
    `${"-".repeat(width)}  ----------  -------  ------`,
  ];
  for (const entry of report.jobs) {
    lines.push(
      `${entry.name.padEnd(width)}  ${entry.conclusion.padEnd(10)}  ` +
        `${String(entry.minutes.toFixed(2)).padStart(7)}  ` +
        `${clock(entry.startedAt)}→${clock(entry.completedAt)}`,
    );
  }
  if (report.unmeasured.length > 0) {
    lines.push("", "unmeasured (excluded from totals):");
    for (const entry of report.unmeasured) {
      lines.push(`  ${entry.name}: ${entry.conclusion}`);
    }
  }
  const totals = report.totals;
  lines.push(
    "",
    `jobs: ${totals.measuredJobs} measured, ${totals.unmeasuredJobs} unmeasured`,
    `sum: ${totals.minutes.toFixed(2)}min   wall: ` +
      `${totals.wallMinutes?.toFixed(2) ?? "—"}min   ` +
      `window: ${totals.wallStart ?? "—"}→${totals.wallEnd ?? "—"}`,
  );
  if (totals.slowest) {
    lines.push(`slowest: ${totals.slowest.name} ${totals.slowest.minutes.toFixed(2)}min`);
  }
  if (totals.e2e) {
    const e2e = totals.e2e;
    lines.push(
      `e2e: ${e2e.shards} ${e2e.shards === 1 ? "shard" : "shards"}, ` +
        `sum ${e2e.minutes.toFixed(2)}min, ` +
        `max ${e2e.maxMinutes.toFixed(2)}min, min ${e2e.minMinutes.toFixed(2)}min, ` +
        `spread ${e2e.spreadMinutes.toFixed(2)}min, ideal ${e2e.idealMinutes.toFixed(2)}min, ` +
        `potential wall saving ${e2e.potentialWallSavingMinutes.toFixed(2)}min`,
    );
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

const options = parseArgs(process.argv.slice(2));
if (options.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}
let text;
const source = options.file === null || options.file === "-" ? 0 : options.file;
try {
  text = readFileSync(source, "utf8");
} catch (error) {
  fail(`cannot read ${options.file ?? "stdin"}: ${error.message}`);
}
let payload;
try {
  payload = JSON.parse(text);
} catch (error) {
  fail(`input is not valid JSON: ${error.message}`);
}
const report = buildReport(payload);
if (options.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
else printTable(report);
