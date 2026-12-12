#!/usr/bin/env node
/**
 * Duration-based E2E shard partition generator.
 *
 * Why: `--shard=k/8` splits the Playwright list into eight near-equal *test counts*,
 * not equal *durations*, so the slowest shard sets the E2E wall time. The CI audit
 * measured shard 8 at 14.4 min against shard 6 at 6.1 min on the same run (below).
 * This script reads real per-spec durations (the JSON reporter output added to
 * `playwright.production.config.ts` for CI), packs files into shards by duration
 * with the greedy LPT (longest-processing-time) rule, and writes a map the workflow
 * uses instead of `--shard`.
 *
 * The unit is a file, not a test: specs share helpers and fixtures per file, and the
 * same file can carry tests for several projects. A file's duration is the sum of
 * its tests' final attempt durations across every project in the report.
 *
 * Audit baseline (run 48975809524 at fa9563d0, 2026-12-12; per-job minutes measured
 * as sum(completedAt - startedAt), the same method as `scripts/ci-report.mjs`):
 *
 *   shard 1/8  12.93m    shard 5/8  7.97m
 *   shard 2/8   8.73m    shard 6/8  6.08m
 *   shard 3/8   6.98m    shard 7/8  6.22m
 *   shard 4/8   8.57m    shard 8/8 14.40m   (wall 14.40m)
 *
 *   job sum 71.88m / 8 = 8.99m ideal floor, so a true duration partition can save
 *   at least 5.4 min of wall time on that run; the audit's estimate is ~5.8 min.
 *   The floor assumes zero chunking waste, which a 92-file suite cannot hit, so the
 *   first real map should be measured with `scripts/ci-report.mjs` before trusting it.
 *
 * Stage 2 (not part of this change): run CI once with the JSON reporter, download the
 * `e2e-<shard>-telemetry` artifacts, then generate and commit `scripts/e2e-shard-map.json`:
 *
 *   pnpm --filter @app/web exec playwright test --config playwright.production.config.ts \
 *     --list --reporter=json > /tmp/e2e-list.json
 *   gh run download <run-id> -p 'e2e-*-telemetry' -D /tmp/e2e-telemetry
 *   node scripts/e2e-shards.mjs \
 *     --report /tmp/e2e-telemetry/e2e-1-telemetry/e2e-results.json \
 *     --report /tmp/e2e-telemetry/e2e-2-telemetry/e2e-results.json \
 *     ... \
 *     --list /tmp/e2e-list.json \
 *     --out scripts/e2e-shard-map.json
 *
 * (If the artifact layout nests `apps/web/test-results/e2e-results.json`, use that path.
 * `--list` makes a partial or cancelled run fail instead of silently dropping its files.)
 * The first map is a hypothesis: compare the next run's `scripts/ci-report.mjs` e2e line
 * with the baseline above, and re-generate if any shard is still the wall-clock bound.
 * The workflow only uses the map when it exists; with no map it keeps `--shard=k/N`, so
 * this generator cannot change production sharding on its own. A committed map is a
 * snapshot: regenerate it when spec files are added or removed, because a spec that is
 * not in the map runs on no shard.
 *
 * Seed mode (`--seed`) exists for simulating a partition before the first telemetry
 * run. It distributes each current shard's measured total across that shard's files by
 * test count, which is weaker than real durations (a heavy challenge-smoke test costs
 * far more than a unit-style spec). Use it for evidence only, never for the committed map.
 *
 * No dependency: plain Node ESM.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_MAP = join(REPO_ROOT, "scripts/e2e-shard-map.json");
// Playwright reports file paths relative to the project testDir (basenames in this
// repo), while the CLI resolves arguments from apps/web. The map stores the CLI form.
const TEST_DIR = "e2e-production";
const MAP_VERSION = 1;

const USAGE = `Duration-based E2E shard partition generator.

Usage:
  node scripts/e2e-shards.mjs --report <playwright-json> [options]
  node scripts/e2e-shards.mjs --seed <seed-json> [options]
  node scripts/e2e-shards.mjs --shard <k> --total <n> [options]
  node scripts/e2e-shards.mjs --verify <map> --list <playwright-list-json>
  node scripts/e2e-shards.mjs --help

Generate a map:
  --report <path|->  Playwright JSON reporter output (per-spec durations). Repeat the
                     flag to merge reports; one per shard from the telemetry artifacts.
  --seed <path>      Fallback seed instead of real durations. Shape:
                     {"shards":[{"totalSeconds":776,"files":{"e2e-production/a.spec.ts":3}}]}
                     Each shard total is split across its files by test count.
                     Weaker than real durations; use only for simulation.
  --shards <n>       Bucket count (default 8, or the seed's shard count).
  --list <path>      With --report: fail if the report omits a spec file present in this
                     Playwright --list JSON, so a partial or cancelled run cannot produce
                     a map that drops tests.
  --out <path>       Write the map here instead of stdout.

Read a map (the workflow path):
  --verify <path>    Fail if the map omits or duplicates any spec file present in --list
                     (CI guard: a stale committed map must go red, never silently skip specs).
  --shard <k>        Print the file arguments for shard k.
  --total <n>        Expected shard count (default: the map's own count; mismatch errors).
  --map <path>       Map to read (default scripts/e2e-shard-map.json).
  --format <args>    Space-separated file arguments for a shell command line (default),
                     or "lines" for one file per line.

General:
  --help             Print this help.

The map is {"version":1,"shards":n,"assignments":[{shard,files,estimatedSeconds}]}.
A committed map is opt-in: the CI workflow falls back to --shard=k/n when the file
is absent.`;

function fail(message) {
  process.stderr.write(`e2e-shards: ${message}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const options = {
    report: [],
    seed: null,
    list: null,
    shards: null,
    out: null,
    shard: null,
    total: null,
    verify: null,
    map: DEFAULT_MAP,
    format: "args",
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) fail(`${arg} needs a value`);
      return argv[index];
    };
    switch (arg) {
      case "--report":
        options.report.push(next());
        break;
      case "--seed":
        options.seed = next();
        break;
      case "--list":
        options.list = next();
        break;
      case "--shards":
        options.shards = Number(next());
        break;
      case "--out":
        options.out = next();
        break;
      case "--shard":
        options.shard = Number(next());
        break;
      case "--total":
        options.total = Number(next());
        break;
      case "--map":
        options.map = resolve(next());
        break;
      case "--verify":
        options.verify = resolve(next());
        break;
      case "--format":
        options.format = next();
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        fail(`unknown argument: ${arg} (see --help)`);
    }
  }
  return options;
}

function readJson(path, label) {
  let text;
  try {
    text = path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8");
  } catch (error) {
    fail(`cannot read ${label} ${path}: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} ${path} is not valid JSON: ${error.message}`);
  }
}

/** Playwright emits basenames (or testDir-relative paths); the CLI needs testDir-prefixed paths. */
function normalizeFile(rawFile) {
  if (typeof rawFile !== "string" || rawFile.length === 0) return null;
  const posix = rawFile.replaceAll("\\", "/").replace(/^\.\//, "");
  if (posix.startsWith(`${TEST_DIR}/`)) return posix;
  const marker = `/${TEST_DIR}/`;
  const markerAt = posix.indexOf(marker);
  if (markerAt !== -1) return posix.slice(markerAt + 1);
  if (posix.startsWith("/")) return null;
  return `${TEST_DIR}/${posix}`;
}

/**
 * Per-file seconds from a Playwright JSON report. Each test contributes its final
 * attempt only: counting retries would charge a flaky file for work the shard skips
 * when the retry passes.
 */
function durationsFromReport(report) {
  const durations = new Map();
  const add = (file, seconds) => {
    durations.set(file, (durations.get(file) ?? 0) + seconds);
  };
  const visit = (suites) => {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        const file = normalizeFile(spec.file ?? suite.file);
        if (!file) continue;
        let seconds = 0;
        for (const test of spec.tests ?? []) {
          const results = test.results ?? [];
          const finalAttempt = results.at(-1);
          seconds += (finalAttempt?.duration ?? 0) / 1000;
        }
        add(file, seconds);
      }
      visit(suite.suites);
    }
  };
  visit(report.suites);
  return durations;
}

/** Every spec file a Playwright JSON report or --list output knows about. */
function filesFromList(report) {
  const files = new Set();
  const visit = (suites) => {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        const file = normalizeFile(spec.file ?? suite.file);
        if (file) files.add(file);
      }
      visit(suite.suites);
    }
  };
  visit(report.suites);
  return files;
}

/**
 * Fallback seed: per-shard measured totals split across that shard's files by test
 * count. Only for pre-telemetry simulation.
 */
function durationsFromSeed(seed) {
  const shards = Array.isArray(seed) ? seed : seed?.shards;
  if (!Array.isArray(shards) || shards.length === 0) {
    fail("seed must be an array or {shards:[...]} with at least one shard");
  }
  const durations = new Map();
  for (const [index, shard] of shards.entries()) {
    const entries = Object.entries(shard?.files ?? {});
    const totalTests = entries.reduce((total, [, count]) => total + Number(count || 0), 0);
    const totalSeconds = Number(shard?.totalSeconds);
    if (entries.length === 0 || totalTests <= 0 || !Number.isFinite(totalSeconds)) {
      fail(`seed shard ${index + 1} needs totalSeconds and a non-empty files map with test counts`);
    }
    for (const [rawFile, count] of entries) {
      const file = normalizeFile(rawFile);
      if (!file) continue;
      durations.set(file, (durations.get(file) ?? 0) + totalSeconds * (Number(count) / totalTests));
    }
  }
  return durations;
}

/** Greedy LPT: heaviest file first into the currently lightest bucket. */
function partition(durations, shardCount) {
  const buckets = Array.from({ length: shardCount }, (_, index) => ({
    shard: index + 1,
    files: [],
    estimatedSeconds: 0,
  }));
  const entries = [...durations.entries()].sort(
    ([fileA, secondsA], [fileB, secondsB]) => secondsB - secondsA || fileA.localeCompare(fileB),
  );
  for (const [file, seconds] of entries) {
    buckets.sort((a, b) => a.estimatedSeconds - b.estimatedSeconds || a.shard - b.shard);
    const lightest = buckets[0];
    lightest.files.push(file);
    lightest.estimatedSeconds += seconds;
  }
  return buckets
    .sort((a, b) => a.shard - b.shard)
    .map((bucket) => ({
      shard: bucket.shard,
      estimatedSeconds: round(bucket.estimatedSeconds),
      files: bucket.files.sort(),
    }));
}

const round = (value) => Math.round(value * 100) / 100;
const minutes = (seconds) => `${(seconds / 60).toFixed(2)}m`;

function summarize(assignments) {
  const loads = assignments.map((assignment) => assignment.estimatedSeconds);
  const total = loads.reduce((sum, seconds) => sum + seconds, 0);
  const max = Math.max(...loads);
  const min = Math.min(...loads);
  const lines = assignments.map(
    (assignment) =>
      `  shard ${assignment.shard}: ${minutes(assignment.estimatedSeconds)} ` +
      `(${assignment.files.length} ${assignment.files.length === 1 ? "file" : "files"})`,
  );
  process.stderr.write(
    [
      `e2e-shards: ${assignments.length} shards from ${assignments.reduce((n, a) => n + a.files.length, 0)} file entries`,
      ...lines,
      `  total ${minutes(total)}, max ${minutes(max)}, min ${minutes(min)}, ` +
        `spread ${minutes(max - min)}, ideal ${minutes(total / assignments.length)}`,
      "",
    ].join("\n"),
  );
}

function readMap(path, total) {
  if (!existsSync(path)) {
    fail(
      `no shard map at ${path}; the workflow falls back to --shard=k/n until stage 2 commits one`,
    );
  }
  const map = readJson(path, "shard map");
  const assignments = map?.assignments;
  if (!Array.isArray(assignments) || assignments.length === 0) {
    fail(`shard map ${path} has no assignments`);
  }
  if (total !== null && total !== map.shards) {
    fail(`shard map has ${map.shards} shards but --total ${total} was requested`);
  }
  return map;
}

function generate(options) {
  if (options.report.length > 0 && options.seed) {
    fail("pass --report or --seed, not both");
  }
  if (options.report.length === 0 && !options.seed) {
    fail("pass --report <playwright-json> or --seed <json>");
  }
  const source = options.report.length > 0 ? "playwright-json" : "seed";
  const durations = new Map();
  let seededShards = null;
  if (source === "seed") {
    const seed = readJson(options.seed, "seed");
    seededShards = Array.isArray(seed?.shards) ? seed.shards.length : null;
    for (const [file, seconds] of durationsFromSeed(seed)) {
      durations.set(file, (durations.get(file) ?? 0) + seconds);
    }
  } else {
    for (const reportPath of options.report) {
      for (const [file, seconds] of durationsFromReport(readJson(reportPath, "report"))) {
        durations.set(file, (durations.get(file) ?? 0) + seconds);
      }
    }
  }
  if (durations.size === 0) {
    fail(
      source === "playwright-json"
        ? "report has no spec results; `--list` output carries no durations"
        : "seed has no usable file entries",
    );
  }
  // A failed or cancelled run can produce a report missing specs it never started.
  // Committing a map from it would drop those files from every later shard.
  if (options.list) {
    if (source !== "playwright-json") fail("--list only applies with --report");
    const inventory = filesFromList(readJson(options.list, "list"));
    const missing = [...inventory].filter((file) => !durations.has(file));
    if (missing.length > 0) {
      fail(
        `report is missing ${missing.length} file(s) present in --list ` +
          `(partial or cancelled run?):\n  ${missing.join("\n  ")}`,
      );
    }
  }
  const shardCount = options.shards ?? seededShards ?? 8;
  if (!Number.isInteger(shardCount) || shardCount < 1) fail(`invalid shard count: ${shardCount}`);

  const assignments = partition(durations, shardCount);
  const map = {
    version: MAP_VERSION,
    source,
    shards: shardCount,
    assignments,
  };
  summarize(assignments);
  const serialized = `${JSON.stringify(map, null, 2)}\n`;
  if (options.out) {
    writeFileSync(options.out, serialized);
    process.stderr.write(`e2e-shards: wrote ${options.out}\n`);
  } else {
    process.stdout.write(serialized);
  }
}

function printShard(options) {
  if (!Number.isInteger(options.shard) || options.shard < 1) {
    fail("--shard needs a positive integer");
  }
  if (!["args", "lines"].includes(options.format)) {
    fail(`unknown --format ${options.format}; use args or lines`);
  }
  const map = readMap(options.map, options.total ?? null);
  const assignment = map.assignments.find((entry) => entry.shard === options.shard);
  if (!assignment) fail(`shard map has no shard ${options.shard}`);
  if (assignment.files.length === 0) fail(`shard ${options.shard} has no files in the map`);
  process.stdout.write(
    options.format === "lines"
      ? `${assignment.files.join("\n")}\n`
      : `${assignment.files.join(" ")}\n`,
  );
}

function verifyMap(options) {
  if (!options.list) fail("--verify needs --list <playwright-list-json>");
  const map = readMap(options.verify, options.total ?? null);
  const inventory = filesFromList(readJson(options.list, "list"));
  const mapped = [];
  for (const assignment of map.assignments) mapped.push(...assignment.files);
  const seen = new Set();
  const duplicates = mapped.filter((file) => (seen.has(file) ? true : (seen.add(file), false)));
  const missing = [...inventory].filter((file) => !seen.has(file));
  const extra = [...seen].filter((file) => !inventory.has(file));
  if (duplicates.length > 0 || missing.length > 0 || extra.length > 0) {
    fail(
      `shard map coverage mismatch: ${missing.length} missing, ${extra.length} extra, ` +
        `${duplicates.length} duplicate(s)` +
        (missing.length ? `\n  missing:\n  ${missing.join("\n  ")}` : "") +
        (extra.length ? `\n  extra:\n  ${extra.join("\n  ")}` : "") +
        (duplicates.length ? `\n  duplicates:\n  ${[...new Set(duplicates)].join("\n  ")}` : ""),
    );
  }
  process.stderr.write(
    `e2e-shards: map ${options.verify} covers all ${inventory.size} spec files across ${map.assignments.length} shards\n`,
  );
}

const options = parseArgs(process.argv.slice(2));
if (options.help) {
  process.stdout.write(`${USAGE}\n`);
} else if (options.verify !== null) {
  verifyMap(options);
} else if (options.shard !== null) {
  printShard(options);
} else {
  generate(options);
}
