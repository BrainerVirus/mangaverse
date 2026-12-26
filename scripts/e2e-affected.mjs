#!/usr/bin/env node
/**
 * Affected-spec selector for the production E2E suite (prediction/evidence mode).
 *
 * Why: the full Chromium sweep uses duration-balanced shards
 * (`scripts/e2e-shards.mjs`). A one-line change to the library toolbar still pays for
 * the reader stress tests. This script reads the changed-file list the `changes` CI job
 * already computes, maps every path to the specs that can plausibly observe it, unions a
 * small always-run floor, and prints the selection. CI validates the manifest but never
 * filters a gate by this prediction. Compare it with the full partition's telemetry
 * instead of rerunning a subset of the same tests.
 *
 * Contract (one JSON object):
 *
 *   {
 *     "version": 1,
 *     "mode": "affected" | "full" | "skip",
 *     "reason": "<human readable>",
 *     "changedFiles": ["apps/web/app/features/library/x.ts", ...],
 *     "specs": ["e2e-production/library-toolbar.spec.ts", ...],  // CLI form, empty for full/skip
 *     "floor": ["e2e-production/challenge-smoke.spec.ts", ...],
 *     "matched": ["library", ...]
 *   }
 *
 * `mode`:
 *   affected  at least one path maps to a feature area; `specs` is the area union + floor.
 *   full      a path can change every page (packages, theme, shared app code, lockfile,
 *             build/E2E config, .github, unknown paths); `specs` is empty because the
 *             full partitioned E2E already covers everything. Deliberately fail-safe.
 *   skip      every path is prose (docs/**, *.md); the `changes` job already skips CI.
 *             The prediction step never runs on such a change; this mode keeps the script
 *             honest when it is exercised directly.
 *
 * Spec paths are testDir-relative (`e2e-production/<name>.spec.ts`), the same form
 * `scripts/e2e-shard-map.json` stores and the Playwright CLI accepts from apps/web.
 *
 * Why a floor: an area selection runs only the area's specs, so a change that breaks the
 * first paint, the account gate or the mobile shell would leave every selected spec
 * unable to start — or worse, the suite green while the app does not boot. The floor is
 * three files that every real flow depends on, all present in `--list`:
 *
 *   challenge-smoke.spec.ts  signs in through the account gate and walks provider setup:
 *                            the gate every other spec also traverses (also the WebKit
 *                            and Firefox cross-engine smoke).
 *   startup.spec.ts          proves the production bundle boots and the first route paints
 *                            from downloaded `.output`; a broken build fails here, not in
 *                            a timeout somewhere else.
 *   mobile-shell.spec.ts     the base shell at the mobile viewport; area runs use the
 *                            `chromium` project (desktop) only, so this is the only
 *                            mobile-width guard in an affected run.
 *
 * Manifest: rules live in this file (no sidecar JSON) so a rule change and the guard that
 * proves it are reviewed together, and so a missing manifest file can never silently turn
 * every run into "full". Every manifest entry is a literal spec name; renamed or deleted
 * specs fail the coverage guard until the map is updated, mirroring the shard map.
 *
 * Coverage guard: when an inventory is available (Playwright `--list` JSON via `--list`,
 * or the `e2e-production/` directory as a local fallback) every manifest spec must exist
 * in it. In CI the checks job passes `--list`, so a renamed spec cannot silently drop out
 * of a selection.
 *
 * Self-test: `node scripts/e2e-affected.mjs --self-test` runs the fixture matrix through
 * the same selector the CLI uses. It needs no Playwright run and no repo mutation.
 *
 * Stage 2 (20-PR zero-miss study, NOT implemented here): download the prediction report and
 * the per-shard full-suite telemetry, list the full-suite failing spec files, and compare
 * them with `specs`. Any full-suite failure outside `specs` on an `affected` run is a
 * miss; 20 consecutive affected-mode PR runs with zero misses are the evidence bar
 * for making the selection a gate. Only runs
 * with `mode == "affected"` count: a `full` run has no selection to validate.
 *
 *   gh run download <run-id> -p 'e2e-affected-shadow-report' -D /tmp/prediction
 *   gh run download <run-id> -p 'e2e-*-telemetry' -D /tmp/telemetry
 *   jq -r '[.suites[] | recurse(.suites[]?) | .specs[]? | select(.ok == false) | .file]
 *          | unique | .[]
 *          | sub("^.*e2e-production/"; "e2e-production/")
 *          | if startswith("e2e-production/") then . else "e2e-production/" + . end' \
 *     /tmp/telemetry/<shard>/e2e-results.json | sort -u > /tmp/failed-specs.txt
 *   jq -r '.specs[]' /tmp/prediction/e2e-affected-shadow-report/e2e-affected-report.json \
 *     | sort -u > /tmp/selected-specs.txt
 *   comm -23 /tmp/failed-specs.txt /tmp/selected-specs.txt   # misses (empty is the goal)
 *
 * No dependency: plain Node ESM.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_DIR = "e2e-production";
const TEST_DIR_REPO = `apps/web/${TEST_DIR}`;
const VERSION = 1;

/** Literal manifest entries, in bare-name form (`<name>.spec.ts` lives in e2e-production/). */
const SPEC = (name) => `${TEST_DIR}/${name}.spec.ts`;

// Always-run floor. Justification in the header; keep it small, it is paid on every
// affected run.
const FLOOR = ["challenge-smoke", "startup", "mobile-shell"].map(SPEC);

// Feature areas and the specs that can observe them. Bare names are expanded with SPEC.
// `reader` lists every file because a reader change can reach chrome, gestures, page
// shape, scrolling, settings and offline cache, and picking a subset would decide
// coverage by hand on every edit.
const AREA_SPECS = {
  library: [
    "library-organization",
    "library-toolbar",
    "library-unicode-title",
    "library-updates",
    "release-radar",
    "manga-card-geometry",
    "cards-spacing",
    "manga-detail-library",
  ],
  manga: [
    "manga-card-geometry",
    "manga-detail-controls",
    "manga-detail-design",
    "manga-detail-library",
    "manga-detail-local-first",
    "manga-detail-mappings",
    "manga-detail-redesign",
    "manga-detail-skeleton",
    "mangadex-flow",
  ],
  reader: [
    "reader-audit",
    "reader-chrome-design",
    "reader-controls",
    "reader-display-downscale",
    "reader-features",
    "reader-flow",
    "reader-offline-cache",
    "reader-page-shape",
    "reader-performance",
    "reader-round2",
    "reader-scroll",
    "reader-settings-layout",
    "reader-settings-persistence",
    "reader-settings-screenshots",
    "reader-stress",
    "reader-strip-fit",
    "reader-view",
  ],
  search: [
    "challenge-discover",
    "discover-reload-loop",
    "discover-round3",
    "search-discovery",
    "search-round2",
  ],
  sync: ["challenge-sync", "identity-merge", "sync-signin"],
  settings: ["provider-settings", "settings-onboarding", "settings-round2", "shell-glass-settings"],
  onboarding: ["onboarding-replay", "settings-onboarding"],
  backup: ["backup-complete", "backup-restore-settings"],
  diagnostics: ["check-connection", "diagnostics"],
  migration: ["manga-detail-mappings", "mangadex-flow", "migration-flow"],
  extensions: ["extensions-audit", "extensions-operations", "extensions-recipes", "store"],
  store: ["store"],
  invites: ["advanced-routes", "gateway-routing"],
  // Auth/gate surfaces every route traverses. mobile-shell is already in the floor.
  gate: ["challenge-smoke", "mobile-hydration", "startup"],
};

// Feature areas whose change can affect any page (global tokens/CSS/theme), or that have
// no dedicated production spec yet. Full is the only safe answer; the second group is a
// documented coverage gap for stage 2, not a statement that these pages are tested.
const FEATURE_FULL = new Set(["downloads", "landing", "storage", "theme", "updates"]);

// Route file -> area. Anything else under app/routes is shared routing and runs full.
const ROUTE_RULES = [
  [/^__root\.tsx$/, "gate"],
  [/^library\./, "library"],
  [/^reader\./, "reader"],
  [/^(search|discover)\./, "search"],
  [/^settings\./, "settings"],
  [/^onboarding\./, "onboarding"],
  [/^backup\./, "backup"],
  [/^extensions\./, "extensions"],
  [/^manga\./, "manga"],
  [/^(migration|advanced\.migration)\./, "migration"],
  [/^diagnostics\./, "diagnostics"],
  [/^advanced\.diagnostics\./, "diagnostics"],
  [/^advanced\.invites\./, "invites"],
];

const USAGE = `Affected-spec selector for the production E2E suite (evidence mode).

Usage:
  node scripts/e2e-affected.mjs [--files <path|->] [--list <playwright-list-json>] [options]
  node scripts/e2e-affected.mjs --self-test
  node scripts/e2e-affected.mjs --help

Input:
  --files <path>     Newline-separated repo-relative changed paths. "-" or omitted reads
                     stdin. An empty list is treated as full (fail-safe).
  --list <path>      Playwright --list JSON used as the spec inventory and coverage guard.
                     Without it the e2e-production/ directory is read instead.
  --format <mode>    "json" (default) prints the JSON contract; "lines" prints one spec
                     path per line; "args" prints space-separated paths for a shell command.
  --out <path>       Also write the JSON contract here (useful with --format lines/args).
  --self-test        Run the fixture matrix through the selector; no input needed.
  --help             Print this help.

Exit: 0 selection produced; 2 bad usage/input, unreadable inventory, or a manifest spec
missing from the inventory (fail-closed).`;

function fail(message) {
  process.stderr.write(`e2e-affected: ${message}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const options = {
    files: null,
    list: null,
    format: "json",
    out: null,
    selfTest: false,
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
      case "--files":
        options.files = next();
        break;
      case "--list":
        options.list = next();
        break;
      case "--format":
        options.format = next();
        break;
      case "--out":
        options.out = resolve(next());
        break;
      case "--self-test":
        options.selfTest = true;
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

/** Repo-relative changed path -> posix form without a leading "./". */
function normalizePath(rawPath) {
  return rawPath.trim().replaceAll("\\", "/").replace(/^\.\//, "");
}

function readChangedFiles(options) {
  if (options.files === null && process.stdin.isTTY) {
    fail("pipe changed paths on stdin or pass --files <path> (see --help)");
  }
  let text;
  try {
    text =
      options.files === null || options.files === "-"
        ? readFileSync(0, "utf8")
        : readFileSync(resolve(options.files), "utf8");
  } catch (error) {
    fail(`cannot read changed files ${options.files ?? "stdin"}: ${error.message}`);
  }
  return [...new Set(text.split("\n").map(normalizePath).filter(Boolean))].sort();
}

/**
 * Playwright emits basenames (or testDir-relative paths) in its JSON output. The CLI and
 * the shard map use `e2e-production/<name>.spec.ts`, so normalize every file the same way
 * scripts/e2e-shards.mjs does.
 */
function toCliSpec(rawFile) {
  if (typeof rawFile !== "string" || rawFile.length === 0) return null;
  const posix = rawFile.replaceAll("\\", "/").replace(/^\.\//, "");
  if (posix.startsWith(`${TEST_DIR}/`)) return posix;
  const marker = `/${TEST_DIR}/`;
  const markerAt = posix.indexOf(marker);
  if (markerAt !== -1) return posix.slice(markerAt + 1);
  if (posix.startsWith("/")) return null;
  if (!posix.endsWith(".spec.ts")) return null;
  return `${TEST_DIR}/${posix}`;
}

function filesFromList(report) {
  const files = new Set();
  const visit = (suites) => {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        const file = toCliSpec(spec.file ?? suite.file);
        if (file) files.add(file);
      }
      visit(suite.suites);
    }
  };
  visit(report.suites);
  return files;
}

/** Local fallback: every spec file Playwright would discover under testDir. */
function inventoryFromRepo() {
  const dir = join(REPO_ROOT, TEST_DIR_REPO);
  let entries;
  try {
    entries = readdirSync(dir, { recursive: true });
  } catch (error) {
    fail(`cannot read ${TEST_DIR_REPO}: ${error.message}`);
  }
  const files = new Set();
  for (const entry of entries) {
    const posix = String(entry).replaceAll("\\", "/");
    if (posix.endsWith(".spec.ts")) files.add(toCliSpec(`${TEST_DIR}/${posix}`));
  }
  if (files.size === 0) fail(`no spec files found under ${TEST_DIR_REPO}`);
  return files;
}

function readInventory(options) {
  if (options.list !== null) {
    const inventory = filesFromList(readJson(options.list, "list"));
    if (inventory.size === 0) fail(`list ${options.list} contains no spec files`);
    return inventory;
  }
  return inventoryFromRepo();
}

/** Every literal spec this script can emit, for the staleness guard. */
function manifestSpecs() {
  const specs = new Set(FLOOR);
  for (const names of Object.values(AREA_SPECS)) {
    for (const name of names) specs.add(SPEC(name));
  }
  return [...specs].sort();
}

/**
 * Classify one repo-relative path. Ordered: prose, spec edits, full-page triggers, shared
 * app code, feature areas, routes, then full for anything unrecognized.
 */
function classify(rawPath) {
  const path = normalizePath(rawPath);

  // `changes` treats these two markdown files as code. DESIGN.md is the design authority
  // (tokens/themes feed the UI), so a change can move every surface.
  if (path === "DESIGN.md") return { kind: "full", label: "DESIGN.md (design contract)" };
  if (path === "License.md") return { kind: "full", label: "License.md (registry metadata)" };
  if (path.startsWith("docs/") || path.endsWith(".md")) {
    return { kind: "skip", label: "prose" };
  }

  // A spec edit proves only that spec. Every other file in the E2E tree is shared
  // harness (helpers, the production server, fixtures, baselines) and runs full.
  const specMatch = /^apps\/web\/e2e-production\/(.+)\.spec\.ts$/.exec(path);
  if (specMatch) return { kind: "spec", spec: `${TEST_DIR}/${specMatch[1]}.spec.ts` };
  if (path.startsWith("apps/web/e2e-production/")) {
    return { kind: "full", label: "shared E2E harness" };
  }

  if (path.startsWith(".github/")) return { kind: "full", label: ".github (workflow edit)" };
  // Global stylesheet, tokens, themes and every cross-package primitive: a package edit
  // can restyle or rewire any page.
  if (path.startsWith("packages/")) return { kind: "full", label: "packages/**" };

  // Theme surfaces bypass the area map even inside the app.
  if (
    path.startsWith("apps/web/app/features/theme/") ||
    path.startsWith("apps/web/app/components/theme/") ||
    path.startsWith("apps/web/app/routes/theme") ||
    path.startsWith("apps/web/app/routes/advanced.theme")
  ) {
    return { kind: "full", label: "theme tokens/CSS" };
  }

  // The account gate wraps every route; the brief's gate set is cheaper than full and
  // covers boot plus the two gate flows.
  if (/\/OnboardingGate\.tsx$/.test(path)) return { kind: "area", area: "gate" };

  // Build and E2E configuration: a config edit changes how every spec runs.
  if (
    /^(pnpm-lock\.yaml|package\.json|pnpm-workspace\.yaml|turbo\.json|tsconfig[^/]*\.json|vitest\.config\.ts|doctor\.config\.ts|knip\.json)$/.test(
      path,
    ) ||
    /^(apps\/[^/]+\/|packages\/[^/]+\/)(vite|vitest|playwright)[^/]*\.config\.[cm]?[jt]s$/.test(
      path,
    ) ||
    path.startsWith("scripts/")
  ) {
    return { kind: "full", label: "build/E2E configuration" };
  }

  // Shared application code: shell, providers, stores, queries, data access, layouts,
  // route tree, public assets and the server plugins. Any of these can affect every page.
  if (
    path.startsWith("apps/web/app/routes/") === false &&
    (path.startsWith("apps/web/app/components/") ||
      path.startsWith("apps/web/app/lib/") ||
      path.startsWith("apps/web/app/layouts/") ||
      path.startsWith("apps/web/app/providers/") ||
      path.startsWith("apps/web/app/queries/") ||
      path.startsWith("apps/web/app/stores/") ||
      path.startsWith("apps/web/app/data/") ||
      path.startsWith("apps/web/app/__tests__/") ||
      /^apps\/web\/app\/(client\.tsx|router\.tsx|routeTree\.gen\.ts)$/.test(path) ||
      path.startsWith("apps/web/public/") ||
      path.startsWith("apps/web/server/") ||
      path === "apps/web/index.html")
  ) {
    return { kind: "full", label: "shared app shell" };
  }

  if (path.startsWith("apps/web/app/features/")) {
    const area = path.slice("apps/web/app/features/".length).split("/")[0];
    if (FEATURE_FULL.has(area)) {
      return { kind: "full", label: `feature ${area} (global or no dedicated spec)` };
    }
    if (Object.hasOwn(AREA_SPECS, area)) return { kind: "area", area };
    return { kind: "full", label: `feature ${area} (unmapped)` };
  }

  if (path.startsWith("apps/web/app/routes/")) {
    const name = path.slice("apps/web/app/routes/".length);
    for (const [pattern, area] of ROUTE_RULES) {
      if (pattern.test(name)) return { kind: "area", area };
    }
    return { kind: "full", label: "shared routing" };
  }

  // Desktop, gateway, Supabase, scripts, workflows outside .github, root dotfiles, and
  // anything new: unmapped is full, never assumed harmless.
  return { kind: "full", label: "unmapped path" };
}

/**
 * Pure selection: same inputs as the CLI. Returns the contract object; throws a plain
 * Error (caught by the caller) when the manifest is stale against the inventory.
 */
function select(changedFiles, inventory) {
  const changed = [...new Set(changedFiles.map(normalizePath).filter(Boolean))].sort();
  const fullLabels = new Set();
  const areas = new Set();
  const explicit = new Set();
  const matched = new Set();
  let skipped = 0;

  for (const path of changed) {
    const result = classify(path);
    if (result.kind === "skip") {
      skipped += 1;
      continue;
    }
    if (result.kind === "full") {
      fullLabels.add(result.label);
      matched.add(result.label);
      continue;
    }
    if (result.kind === "spec") {
      explicit.add(result.spec);
      matched.add(`spec ${result.spec}`);
      continue;
    }
    areas.add(result.area);
    matched.add(result.area);
  }

  const manifest = manifestSpecs();
  if (inventory) {
    const missing = manifest.filter((spec) => !inventory.has(spec));
    if (missing.length > 0) {
      throw new Error(
        `manifest names ${missing.length} spec file(s) the inventory does not contain ` +
          `(spec renamed or removed? update scripts/e2e-affected.mjs):\n  ${missing.join("\n  ")}`,
      );
    }
    for (const spec of explicit) {
      if (!inventory.has(spec)) {
        if (!existsSync(join(REPO_ROOT, "apps/web", spec))) {
          explicit.delete(spec);
          matched.delete(`spec ${spec}`);
          continue;
        }
        throw new Error(`changed spec ${spec} is not in the Playwright inventory`);
      }
    }
  }

  if (fullLabels.size > 0) {
    return {
      version: VERSION,
      mode: "full",
      reason: `full: ${[...fullLabels].join(", ")}`,
      changedFiles: changed,
      specs: [],
      floor: [],
      matched: [...matched].sort(),
    };
  }

  // An empty diff is not proof the tree is green; mirror the `changes` classifier and
  // fail closed instead of selecting nothing.
  if (changed.length === 0) {
    return {
      version: VERSION,
      mode: "full",
      reason: "full: empty change list (fail-safe, mirrors the changes classifier)",
      changedFiles: [],
      specs: [],
      floor: [],
      matched: [],
    };
  }

  if (areas.size === 0 && explicit.size === 0) {
    return {
      version: VERSION,
      mode: "skip",
      reason: `skip: prose-only change (${skipped} file(s))`,
      changedFiles: changed,
      specs: [],
      floor: [],
      matched: [],
    };
  }

  const selected = new Set(FLOOR);
  for (const area of areas) {
    for (const name of AREA_SPECS[area]) selected.add(SPEC(name));
  }
  for (const spec of explicit) selected.add(spec);

  const areaSummary = [...areas].sort().join(", ");
  const explicitSummary = explicit.size > 0 ? `${explicit.size} changed spec` : null;
  return {
    version: VERSION,
    mode: "affected",
    reason:
      `affected: ${[areaSummary, explicitSummary].filter(Boolean).join(" + ")} ` +
      `-> ${selected.size} spec file(s) including ${FLOOR.length} floor`,
    changedFiles: changed,
    specs: [...selected].sort(),
    floor: FLOOR,
    matched: [...matched].sort(),
  };
}

function formatOutput(contract, format) {
  if (format === "json") return `${JSON.stringify(contract, null, 2)}\n`;
  if (format === "lines") {
    return contract.specs.length > 0 ? `${contract.specs.join("\n")}\n` : "";
  }
  if (format === "args") {
    return contract.specs.length > 0 ? `${contract.specs.join(" ")}\n` : "";
  }
  fail(`unknown --format ${format}; use json, lines or args`);
}

// ---------------------------------------------------------------------------------------
// Fixture matrix. Each case feeds literal paths through `select` and asserts the mode and
// the exact selected set, so a rule edit that widens or narrows a selection fails here.
// ---------------------------------------------------------------------------------------

function selfTestCases() {
  const union = (...groups) => [...new Set(groups.flat())].sort();
  const floor = [...FLOOR].sort();
  return [
    {
      name: "library feature file",
      files: ["apps/web/app/features/library/chapter-list.ts"],
      mode: "affected",
      specs: union(floor, AREA_SPECS.library.map(SPEC)),
    },
    {
      name: "reader route file",
      files: ["apps/web/app/routes/reader.$chapterId.tsx"],
      mode: "affected",
      specs: union(floor, AREA_SPECS.reader.map(SPEC)),
    },
    {
      name: "settings feature file",
      files: ["apps/web/app/features/settings/change-reader-settings.ts"],
      mode: "affected",
      specs: union(floor, AREA_SPECS.settings.map(SPEC)),
    },
    {
      name: "shared lib file",
      files: ["apps/web/app/lib/local-db.ts"],
      mode: "full",
      specs: [],
    },
    {
      name: "shared shell component",
      files: ["apps/web/app/components/shell/AppShell.tsx"],
      mode: "full",
      specs: [],
    },
    {
      name: "docs only",
      files: ["docs/overhaul/spec.md", "docs/evidence/run.png", "README.md"],
      mode: "skip",
      specs: [],
    },
    {
      name: "design contract markdown",
      files: ["DESIGN.md"],
      mode: "full",
      specs: [],
    },
    {
      name: "license metadata",
      files: ["License.md"],
      mode: "full",
      specs: [],
    },
    {
      name: "lockfile",
      files: ["pnpm-lock.yaml"],
      mode: "full",
      specs: [],
    },
    {
      name: "design-system token css",
      files: ["packages/design-system/src/styles/tokens.css"],
      mode: "full",
      specs: [],
    },
    {
      name: "theme feature",
      files: ["apps/web/app/features/theme/apply-theme.ts"],
      mode: "full",
      specs: [],
    },
    {
      name: "workflow edit",
      files: [".github/workflows/ci.yml"],
      mode: "full",
      specs: [],
    },
    {
      name: "spec-only edit",
      files: ["apps/web/e2e-production/library-updates.spec.ts"],
      mode: "affected",
      specs: union(floor, [SPEC("library-updates")]),
    },
    {
      name: "shared E2E helper",
      files: ["apps/web/e2e-production/helpers.ts"],
      mode: "full",
      specs: [],
    },
    {
      name: "gate component",
      files: ["apps/web/app/components/OnboardingGate.tsx"],
      mode: "affected",
      specs: union(floor, AREA_SPECS.gate.map(SPEC)),
    },
    {
      name: "no dedicated spec area",
      files: ["apps/web/app/features/downloads/download-engine.ts"],
      mode: "full",
      specs: [],
    },
    {
      name: "unknown feature area",
      files: ["apps/web/app/features/newthing/index.ts"],
      mode: "full",
      specs: [],
    },
    {
      name: "docs beside a spec edit",
      files: ["docs/audit/02-reader.md", "apps/web/e2e-production/reader-flow.spec.ts"],
      mode: "affected",
      specs: union(floor, [SPEC("reader-flow")]),
    },
    {
      name: "empty change list",
      files: [],
      mode: "full",
      specs: [],
    },
    {
      name: "two areas compose",
      files: [
        "apps/web/app/features/library/chapter-list.ts",
        "apps/web/app/features/search/filter-manga-identities.ts",
      ],
      mode: "affected",
      specs: union(floor, AREA_SPECS.library.map(SPEC), AREA_SPECS.search.map(SPEC)),
    },
    {
      name: "full wins over an area",
      files: ["apps/web/app/features/library/chapter-list.ts", "packages/design-system/src/x.css"],
      mode: "full",
      specs: [],
    },
    {
      name: "deleted spec ignored when absent on disk",
      files: [
        "apps/web/app/features/library/chapter-list.ts",
        "apps/web/e2e-production/deleted-obsolete.spec.ts",
      ],
      mode: "affected",
      specs: union(floor, AREA_SPECS.library.map(SPEC)),
    },
  ];
}

function runSelfTest(inventory) {
  const cases = selfTestCases();
  let failed = 0;
  const rows = [];
  for (const testCase of cases) {
    let contract;
    let error = null;
    try {
      contract = select(testCase.files, inventory);
    } catch (caught) {
      error = caught;
    }
    const actual = contract ? contract.specs : [];
    const sameSpecs =
      actual.length === testCase.specs.length &&
      actual.every((spec, index) => spec === testCase.specs[index]);
    const pass = !error && contract.mode === testCase.mode && sameSpecs;
    if (!pass) failed += 1;
    rows.push(
      `  ${pass ? "PASS" : "FAIL"}  ${testCase.name}: mode=${contract?.mode ?? "error"} ` +
        `specs=${actual.length}` +
        (error ? ` (${error.message.split("\n")[0]})` : "") +
        (pass
          ? ""
          : `\n        expected mode=${testCase.mode} specs=${testCase.specs.length}` +
            (testCase.specs.length > 0 && testCase.specs.length <= 10
              ? ` [${testCase.specs.join(", ")}]`
              : "")) +
        (pass && actual.length <= 10 && actual.length > 0 ? ` [${actual.join(", ")}]` : ""),
    );
  }
  process.stdout.write(
    `e2e-affected self-test: ${cases.length - failed}/${cases.length} passed\n${rows.join("\n")}\n`,
  );
  if (failed > 0) process.exit(1);
}

// ---------------------------------------------------------------------------------------

const options = parseArgs(process.argv.slice(2));
if (options.help) {
  process.stdout.write(`${USAGE}\n`);
} else if (options.selfTest) {
  runSelfTest(readInventory(options));
} else {
  const inventory = readInventory(options);
  const changedFiles = readChangedFiles(options);
  let contract;
  try {
    contract = select(changedFiles, inventory);
  } catch (error) {
    fail(error.message);
  }
  if (options.out) {
    writeFileSync(options.out, `${JSON.stringify(contract, null, 2)}\n`);
    process.stderr.write(`e2e-affected: wrote ${options.out}\n`);
  }
  process.stderr.write(
    `e2e-affected: mode=${contract.mode} ${contract.specs.length} spec file(s) ` +
      `from ${contract.changedFiles.length} changed file(s): ${contract.reason}\n`,
  );
  process.stdout.write(formatOutput(contract, options.format));
}
