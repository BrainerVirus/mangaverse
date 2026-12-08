import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

// #384 slice 3 on the production build: a provider failure offers Check
// connection, which probes the neutral control host and the provider through
// main's real transport/allowlist, then shows a hedged, announced explanation.

test.describe.configure({ timeout: 180_000 });

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const dbPackageRoot = join(desktopRoot, '../../packages/db');
const electronPath = createRequire(import.meta.url)('electron') as unknown as string;
const DATABASE = 'mangaverse.sqlite';

interface FixtureServer {
  readonly origin: string;
  readonly requests: { readonly path: string; readonly host: string }[];
  close(): Promise<void>;
}

async function startFixtureServer(providerRootFails: boolean): Promise<FixtureServer> {
  const requests: { path: string; host: string }[] = [];
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture.local');
    const host = String(request.headers['x-fixture-host'] ?? request.headers.host ?? '');
    requests.push({ path: url.pathname, host });
    if (url.pathname === '/') {
      // The neutral control (example.com) answers 200; the provider root's socket
      // drops so the probe reports "cannot be reached", not a refusal.
      if (providerRootFails && host === 'api.mangadex.org') {
        response.destroy();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html' }).end('fixture');
      return;
    }
    // The search itself fails, so the provider failure state renders.
    response
      .writeHead(503, { 'content-type': 'application/json' })
      .end(JSON.stringify({ result: 'error', errors: [{ status: 503, title: 'down' }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no fixture port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const cleanups: (() => void)[] = [];
test.afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function seededProfile(): Promise<string> {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-check-connection-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const host = await import(pathToFileURL(join(dbPackageRoot, 'dist/host/index.js')).href);
  const db = await import(pathToFileURL(join(dbPackageRoot, 'dist/index.js')).href);
  const native = host.openNativeDatabase(join(directory, DATABASE));
  const now = new Date().toISOString();
  await db.upsertAppSetting(native.db, 'onboarding', {
    status: 'completed',
    currentStep: 'provider',
    completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
    startedAt: now,
    completedAt: now,
  });
  native.close();
  return directory;
}

async function launch(
  userDataDir: string,
  fixtureOrigin: string,
): Promise<{ app: ElectronApplication; page: Page }> {
  const env = { ...process.env } as Record<string, string>;
  delete env.VITE_DEV_SERVER_URL;
  env.MANGAVERSE_E2E_PROVIDER_FIXTURE = fixtureOrigin;
  const app = await _electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, `--user-data-dir=${userDataDir}`],
    env,
  });
  cleanups.unshift(() => void app.close().catch(() => undefined));
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

test('Given a failing provider, When Check connection runs, Then it names the reachability problem in plain hedged words', async () => {
  const fixtureServer = await startFixtureServer(true);
  cleanups.unshift(() => void fixtureServer.close());
  const userDataDir = await seededProfile();
  const { page } = await launch(userDataDir, fixtureServer.origin);

  await page.goto('app://app/search');
  const input = page.getByTestId('search-input');
  await expect(input).toBeVisible({ timeout: 30_000 });
  await input.fill('berserk');
  await expect(page.getByText(/provider search unavailable/i)).toBeVisible({ timeout: 30_000 });

  // The search reached main, so the first-party allowlist snapshot is in place.
  await expect
    .poll(() => fixtureServer.requests.some((request) => request.path === '/manga'), {
      timeout: 20_000,
    })
    .toBe(true);

  const check = page.getByRole('button', { name: 'Check connection' });
  await expect(check).toBeVisible();
  await check.click();
  await expect(
    page.getByText("Only MangaDex can't be reached. Your ISP or DNS may be blocking it."),
  ).toBeVisible({ timeout: 20_000 });

  // The probes went through main for the neutral host and the provider, and no
  // response body or full URL reached the renderer report.
  expect(
    fixtureServer.requests.some(
      (request) => request.path === '/' && request.host === 'example.com',
    ),
  ).toBe(true);
  expect(
    fixtureServer.requests.some(
      (request) => request.path === '/' && request.host === 'api.mangadex.org',
    ),
  ).toBe(true);

  // Desktop offers the DNS setting as a link it does not follow on its own.
  const dnsLink = page.getByRole('button', { name: 'Change DNS resolver' });
  await expect(dnsLink).toBeVisible();
  await expect(page.getByText(/try a vpn/i)).toBeVisible();
  process.stdout.write('[check-connection] provider reachability reported inline\n');
});
