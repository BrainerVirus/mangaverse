import { execFileSync } from 'node:child_process';
import { defineConfig, devices, type ReporterDescription } from '@playwright/test';

// Port policy: E2E_PORT wins; otherwise prefer 5185 and fall back to the first
// free port above it, so parallel slices never fight over one port (sibling
// port cleanup used to kill live runs). Playwright requires a single object
// export, so the probe runs synchronously in a short-lived node child.
// Bind the wildcard address, not 127.0.0.1: on macOS a listener holding *:PORT
// does not conflict with a loopback-only bind, so a loopback probe reports a
// taken port as free (verified with a sibling's *:5185 server).
const probeScript = (port: number): string =>
  `const net=require('net');const t=(a)=>new Promise((r)=>{const s=net.createServer();s.once('error',()=>r(false));s.listen(${port},a,()=>s.close(()=>r(true)));});(async()=>{process.exit((await t())&&(await t('127.0.0.1'))&&(await t('0.0.0.0'))?0:1);})();`;

// A clean exit 1 from the probe means the port is taken (EADDRINUSE); anything
// else (timeout, spawn failure) must not move the port.
const isTaken = (port: number): boolean => {
  try {
    execFileSync(process.execPath, ['-e', probeScript(port)], {
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 5000,
    });
    return false;
  } catch (error) {
    return (error as { status?: number | null }).status === 1;
  }
};

const firstFreePort = (from: number): number => {
  for (let port = from; port < from + 50; port += 1) {
    if (!isTaken(port)) return port;
  }
  return from;
};

const resolvePort = (): number => {
  const requested = process.env.E2E_PORT ? Number(process.env.E2E_PORT) : 5185;
  // CI runs a single suite on a fresh runner: keep the requested port so a flaky
  // probe can never silently move the run to another port.
  if (process.env.CI !== undefined || !isTaken(requested)) return requested;
  return firstFreePort(requested + 1);
};

// Playwright re-evaluates this config in every worker process: without memoizing
// the resolution, the worker's probe would see the run's own server as taken and
// resolve requested+1 while the webServer stays on the requested port.
const memoized = process.env.E2E_RESOLVED_PORT;
const port = memoized === undefined ? resolvePort() : Number(memoized);
if (memoized === undefined) {
  process.env.E2E_RESOLVED_PORT = String(port);
}
const baseURL = `http://127.0.0.1:${port}`;
// #499: serve-production.mjs owns both the build and the preflight. It builds web and its
// deps through turbo with the E2E env pinned (so an env-less cache entry can never be
// served) and refuses a bundle without the sync surface. CI prebuilds and downloads
// .output, so `E2E_WEB_SERVER_COMMAND: pnpm start` skips the build but still preflights;
// documented manual runs keep their explicit server command the same way.
const webServerCommand = 'node e2e-production/serve-production.mjs';

// #492: the production sweep runs Chromium everywhere, and a cross-engine smoke
// subset on WebKit (iPhone 14 Pro) and Firefox (desktop + mobile viewport). The
// full challenge-*.spec.ts suite runs on Chromium mobile + desktop in CI; the
// WebKit/Firefox projects carry the flows their engine can prove (see
// e2e-production/challenge-matrix.md for the exact matrix and limits).
const CHALLENGE_ALL = /challenge-.*\.spec\.ts$/;
const CHALLENGE_SMOKE = /challenge-smoke\.spec\.ts$/;
// Phone layout is judged by the engine phones use: the `@webkit` tests of the mobile shell and
// chapter language specs also run on WebKit, with the cover hold and the reader's thumb deck.
// `grep` reads the file name with the title, so the smoke file stays whole.
const PHONE_SPECS =
  /(?:mobile-shell|chapter-language|discover-poster-hero|discover-rhythm|discover-source|library-pull-to-refresh|manga-card-hold|manga-detail-header-art|manga-detail-w32|mobile-search-bar|reader-chapter-wheel|reader-thumb-deck)\.spec\.ts$/;
const WEBKIT_TESTS = /challenge-smoke\.spec\.ts|@webkit/;

const projects = [
  { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  {
    name: 'chromium-mobile',
    use: { ...devices['Pixel 7'] },
    testMatch: CHALLENGE_ALL,
  },
  {
    name: 'webkit-mobile',
    // Playwright WebKit routes a provider fetch through the controlling service
    // worker, where `page.route` does not see it (and OPFS sync access handles in
    // a Worker fail), so the cross-engine smoke blocks the worker on this engine
    // and tests the UI/data paths on the sql.js fallback. Offline/service-worker
    // behaviour is asserted on Chromium only.
    use: { ...devices['iPhone 14 Pro'], serviceWorkers: 'block' },
    testMatch: [CHALLENGE_SMOKE, PHONE_SPECS],
    grep: WEBKIT_TESTS,
  },
  {
    name: 'firefox',
    use: { ...devices['Desktop Firefox'] },
    testMatch: CHALLENGE_SMOKE,
  },
  {
    name: 'firefox-mobile',
    // Firefox has no `isMobile` emulation; the viewport + touch flag is the
    // closest Playwright offers and the sweep never asserts a mobile-only API.
    use: { ...devices['Desktop Firefox'], viewport: { width: 390, height: 844 }, hasTouch: true },
    testMatch: CHALLENGE_SMOKE,
  },
];

// #audit flake absorption: one retry only on pull-request runs, where a single transient
// shard failure costs a whole job re-run and a review nudge. A push to main runs every
// test once: main is the release gate (release.yml looks for a green run at the tagged
// SHA), so a real flake must show up there instead of being retried away. Nothing else
// in this config loosens — default workers stay at 1, forbidOnly stays on for CI, and
// CI overrides workers per shard to match its two-core runner.
const prCiRetries =
  process.env.CI !== undefined && process.env.GITHUB_EVENT_NAME === 'pull_request' ? 1 : 0;

// Print each test as it starts: a cancelled shard never finalizes the JSON
// report, and CI buffers the dot reporter until it sees a newline. Keep JSON
// for scripts/e2e-shards.mjs and Playwright's default list reporter locally.
const ciReporters: ReporterDescription[] = [
  ['line'],
  ['json', { outputFile: 'test-results/e2e-results.json' }],
];

export default defineConfig({
  // Playwright runs the broker fixture in Node. CI shards receive .output,
  // not workspace dist trees, so resolve its standalone auth entry from source.
  tsconfig: './tsconfig.playwright.json',
  testDir: './e2e-production',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI !== undefined ? ciReporters : undefined,
  // One retry absorbs the intermittent shard seen after the account gate went in; it is
  // never applied on main, where a retried pass would hide a real regression.
  retries: prCiRetries,
  workers: 1,
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: {
    command: webServerCommand,
    // The build-time sync config points at a fake host the sync spec intercepts; CI
    // never reaches a real project. Other specs see the sign-in form but make no call.
    env: {
      PORT: String(port),
      // The server ends when this process does, even when it is killed (exit-with-runner.mjs).
      E2E_RUNNER_PID: String(process.pid),
      SUPABASE_URL: process.env.SUPABASE_URL ?? 'http://supabase.e2e.test',
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? 'e2e-anon-key',
      GATEWAY_URL: process.env.GATEWAY_URL ?? 'http://gateway.e2e.test',
    },
    url: `${baseURL}/favicon.svg`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects,
});
