// The E2E web server must not outlive the run that started it, however the run ends.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

const source = resolve(import.meta.dirname, "../apps/web/e2e-production");
const env = {
  SUPABASE_URL: "http://a.test",
  SUPABASE_ANON_KEY: "anon",
  GATEWAY_URL: "http://b.test",
};

// A server that, like the real one, survives errors on its closed output pipe and ignores SIGHUP.
const SERVER = `
import { writeFileSync } from "node:fs";
process.on("uncaughtException", () => {});
process.on("SIGHUP", () => {});
writeFileSync(process.env.PID_FILE, JSON.stringify([process.ppid, process.pid]));
setInterval(() => console.log("${Object.values(env).join(" ")}"), 50);
`;

// Stands in for Playwright: a shell command in its own process group, with piped output.
const RUNNER = `
import { spawn } from "node:child_process";
const child = spawn(process.argv[2], {
  shell: true, detached: true, stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, ...(process.env.NAME_RUNNER ? { E2E_RUNNER_PID: String(process.pid) } : {}) },
});
child.stdout.resume();
child.stderr.pipe(process.stderr);
`;

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(read, what) {
  for (let tries = 0; tries < 150; tries += 1) {
    const value = read();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Starts the real wrapper over a fake build, ends one process, and expects none to be left. */
async function leavesNothing({ extra = {}, end, head = "", tail = "" }) {
  const root = mkdtempSync(join(tmpdir(), "mangaverse e2e-server-"));
  const web = join(root, "apps/web");
  const pidFile = join(root, "pids");
  let pids = [];
  try {
    mkdirSync(join(web, ".output/server"), { recursive: true });
    writeFileSync(join(web, ".output/server/index.mjs"), SERVER);
    for (const file of ["serve-production.mjs", "exit-with-runner.mjs"]) {
      cpSync(join(source, file), join(web, "e2e-production", file));
    }
    writeFileSync(join(root, "runner.mjs"), RUNNER);
    const runner = spawn(
      process.execPath,
      [join(root, "runner.mjs"), `${head}node e2e-production/serve-production.mjs${tail}`],
      {
        cwd: web,
        stdio: ["ignore", "ignore", "inherit"],
        env: { ...process.env, ...env, PID_FILE: pidFile, E2E_SKIP_BUILD: "1", ...extra },
      },
    );
    pids = await until(() => {
      try {
        return JSON.parse(readFileSync(pidFile, "utf8"));
      } catch {
        return undefined;
      }
    }, "the server to start");
    assert.ok(pids.every(isAlive));
    end({ runner: runner.pid, wrapper: pids[0] });
    await until(() => !pids.some(isAlive), "the server to end");
    runner.kill("SIGKILL");
  } finally {
    for (const pid of pids) if (isAlive(pid)) process.kill(pid, "SIGKILL");
    rmSync(root, { recursive: true, force: true });
  }
}

const posix = { skip: process.platform === "win32" };
const killRunner = ({ runner }) => process.kill(runner, "SIGKILL");

test("a killed run leaves no server", posix, () =>
  leavesNothing({ extra: { NAME_RUNNER: "1" }, end: killRunner }),
);

test("a killed run leaves no server when a shell stays between them", posix, () =>
  leavesNothing({ extra: { NAME_RUNNER: "1" }, end: killRunner, tail: "; true" }),
);

test("a killed run leaves no server started by a custom command", posix, () =>
  leavesNothing({
    extra: { NAME_RUNNER: "1", E2E_WEB_SERVER_COMMAND: "node .output/server/index.mjs; true" },
    end: killRunner,
  }),
);

// Unnamed, the wrapper can only watch its direct parent. `exec` makes that the runner: some shells
// (dash on Linux) otherwise stay in between and outlive it.
test("a killed run that did not name itself leaves no server it started directly", posix, () =>
  leavesNothing({ end: killRunner, head: "exec " }),
);

test("a killed wrapper leaves no server", posix, () =>
  leavesNothing({ end: ({ wrapper }) => process.kill(wrapper, "SIGKILL") }),
);

test("a terminated wrapper leaves no server", posix, () =>
  leavesNothing({ end: ({ wrapper }) => process.kill(wrapper, "SIGTERM") }),
);
