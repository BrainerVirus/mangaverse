/**
 * Ends this process when the test run that started it is gone. Playwright stops its web server
 * itself on a normal end, but a killed run signals nobody: the server was left behind, spinning
 * on a closed output pipe. Nothing can be sent from a killed process, so each process looks.
 *
 * playwright.production.config.ts names the run in E2E_RUNNER_PID. Without it only the direct
 * parent is watched, so a shell that stays between the run and this process hides the run's end.
 *
 * serve-production.mjs imports this, and preloads it (`--import`) into every Node process below.
 */
const POLL_MS = 1_000;
const parent = process.ppid;
const runner = Number(process.env.E2E_RUNNER_PID ?? parent);

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it is there, but belongs to someone else.
    return error.code === "EPERM";
  }
}

export function exitIfRunnerGone() {
  // The parent id changes when the parent dies (not on Windows, where the runner's id tells).
  if (process.ppid === parent && isAlive(runner)) return;
  process.exit(1);
}

exitIfRunnerGone();
// Never keeps a process open by itself.
setInterval(exitIfRunnerGone, POLL_MS).unref();
