#!/usr/bin/env node
// Runs the pgTAP SQL suite against the local Supabase stack.
//
// Usage: pnpm test:sync   (after `supabase start` and `supabase db reset`)
//
// psql is not required on the host: each test file is piped into the database
// container. A file fails when psql exits non-zero or any TAP line starts with
// `not ok`. The script then runs the auth-level signup check, the PostgREST probe and
// the live offboarding proof (throwaway users, deleted again).

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const testsDir = join(repoRoot, "supabase", "tests");
const migrationsDir = join(repoRoot, "supabase", "migrations");

function fail(message) {
  console.error(`\nFAIL: ${message}`);
  process.exitCode = 1;
}

function findDatabaseContainer() {
  let output;
  try {
    output = execFileSync("docker", ["ps", "--filter", "publish=54322", "--format", "{{.Names}}"], {
      encoding: "utf8",
    });
  } catch (error) {
    fail(`docker is not available: ${error.message}`);
    return null;
  }

  const names = output
    .split("\n")
    .map((name) => name.trim())
    .filter(Boolean);

  if (names.length !== 1) {
    fail(
      `expected exactly one container publishing 54322, found ${names.length}. ` +
        "Start the stack with `supabase start` and stop other local stacks.",
    );
    return null;
  }
  return names[0];
}

/** The migrations before a version, or from it on, for tests that upgrade existing data. */
function migrations(side, version) {
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .filter((name) => name.slice(0, 14) < version === (side === "before"))
    .sort();
  if (files.length === 0) throw new Error(`no migrations ${side} ${version}`);
  return files.map((name) => readFileSync(join(migrationsDir, name), "utf8")).join("\n");
}

function runSqlTests(container) {
  const files = readdirSync(testsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort();

  if (files.length === 0) {
    fail(`no SQL tests found under ${testsDir}`);
    return;
  }

  for (const file of files) {
    const sql = readFileSync(join(testsDir, file), "utf8").replace(
      /^--! migrations (before|from) (\d{14})$/gm,
      (_line, side, version) => migrations(side, version),
    );
    const result = spawnSync(
      "docker",
      [
        "exec",
        "-i",
        container,
        "psql",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-X",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
      ],
      { input: sql, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
    );

    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
    console.log(`\n# ${file}`);
    process.stdout.write(output.endsWith("\n") ? output : `${output}\n`);

    if (result.error) {
      fail(`${file}: ${result.error.message}`);
      continue;
    }
    if (result.status !== 0) {
      fail(`${file}: psql exited with ${result.status}`);
    }
    if (/^\s*not ok\b/m.test(output)) {
      fail(`${file}: pgTAP reported a failing assertion`);
    }

    const planned = output.match(/^\s*1\.\.(\d+)\s*$/m);
    const passed = (output.match(/^\s*ok \d+\b/gm) ?? []).length;
    if (planned && passed !== Number(planned[1])) {
      fail(`${file}: ${passed} of ${planned[1]} planned assertions passed`);
    }
    if (!planned) {
      fail(`${file}: no TAP plan found (did the test abort?)`);
    }
  }
}

const container = findDatabaseContainer();
if (container) {
  runSqlTests(container);
}

if (process.exitCode !== 1) {
  console.log("\n# auth: uninvited sign-up");
  try {
    execFileSync(process.execPath, [join(repoRoot, "scripts", "sync", "auth-signup.mjs")], {
      stdio: "inherit",
      cwd: repoRoot,
    });
  } catch {
    process.exitCode = 1;
  }
}

if (process.exitCode !== 1) {
  console.log("\n# PostgREST: sync.pull and the catalogue RPCs");
  try {
    execFileSync(process.execPath, [join(repoRoot, "scripts", "sync", "postgrest-rpc.mjs")], {
      stdio: "inherit",
      cwd: repoRoot,
    });
  } catch {
    process.exitCode = 1;
  }
}

if (process.exitCode !== 1) {
  console.log("\n# offboarding: deleted auth user");
  try {
    execFileSync(process.execPath, [join(repoRoot, "scripts", "sync", "offboarding.mjs")], {
      stdio: "inherit",
      cwd: repoRoot,
    });
  } catch {
    process.exitCode = 1;
  }
}

if (process.exitCode === 1) {
  console.error("\nSync checks failed.");
} else {
  console.log("\nSync checks passed.");
}
