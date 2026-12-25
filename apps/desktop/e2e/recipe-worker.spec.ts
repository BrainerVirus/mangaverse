import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, statSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { _electron, expect, test, type Worker } from '@playwright/test';

import {
  installParityRecipe,
  parityEngineVersion,
  parityFixture,
  parityRecipeDigest,
} from './recipe-parity.js';

// S7b real-path parity on the unpackaged production build: install the
// fixture recipe through developer mode, then search. The run goes through the
// real provider-registry -> recipe-runtime-host -> module Worker path in the
// Electron renderer, and the host's bounded request intent is served by main
// over the unpackaged-only fixture transport (MANGAVERSE_E2E_PROVIDER_FIXTURE,
// which a packaged build ignores) from a local server — no live network. The
// visible result title is the golden's title; the packaged and browser
// suites prove the same golden inside the packaged app and in Chromium.

test.describe.configure({ timeout: 180_000 });

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const dbPackageRoot = join(desktopRoot, '../../packages/db');
const fixturesDir = join(desktopRoot, '../../packages/extensions/src/mangadex/fixtures');
const electronPath = createRequire(import.meta.url)('electron') as unknown as string;
const DATABASE = 'mangaverse.sqlite';

const TINY_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=';

interface FixtureServer {
  readonly origin: string;
  readonly requests: {
    readonly path: string;
    readonly search: string;
    readonly originHeader?: string;
  }[];
  close(): Promise<void>;
}

async function startFixtureServer(): Promise<FixtureServer> {
  const jpeg = Buffer.from(TINY_JPEG_BASE64, 'base64');
  const requests: FixtureServer['requests'] = [];
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture.local');
    requests.push({
      path: url.pathname,
      search: url.search,
      ...(request.headers.origin !== undefined ? { originHeader: request.headers.origin } : {}),
    });
    if (url.pathname === '/search') {
      response.writeHead(200, { 'content-type': 'application/json' }).end(parityFixture.bodyText);
      return;
    }
    if (url.pathname.startsWith('/covers/') || url.pathname.startsWith('/data')) {
      response.writeHead(200, { 'content-type': 'image/jpeg' }).end(jpeg);
      return;
    }
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(readFileSync(join(fixturesDir, 'search.json'), 'utf8'));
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

const cleanups: (() => void | Promise<void>)[] = [];

test.afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

async function seededProfile(): Promise<string> {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-recipe-worker-'));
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

test('Given an installed fixture recipe, When search runs through the registry worker host, Then the golden title renders from the fixture transport', async () => {
  const fixtureServer = await startFixtureServer();
  cleanups.unshift(() => fixtureServer.close());
  const userDataDir = await seededProfile();

  const env = { ...process.env } as Record<string, string>;
  delete env.VITE_DEV_SERVER_URL;
  env.MANGAVERSE_E2E_PROVIDER_FIXTURE = fixtureServer.origin;
  const app = await _electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, `--user-data-dir=${userDataDir}`],
    env,
  });
  cleanups.unshift(() => app.close().catch(() => undefined));
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));

  const workers: Worker[] = [];
  page.on('worker', (worker) => {
    if (worker.url().includes('engine-worker-')) workers.push(worker);
  });

  await installParityRecipe(page);

  await page.goto('app://app/search');
  const input = page.getByTestId('search-input');
  await expect(input).toBeVisible({ timeout: 30_000 });
  await input.fill('first');

  // The golden title, rendered from the worker's normalized search result.
  await expect(page.getByText('Parity Fixture Title').first()).toBeVisible({ timeout: 30_000 });

  // The worker emitted exactly the reviewed request, main served it from the
  // local fixture (no renderer Origin header), and no live host was reached.
  const recipeRequests = fixtureServer.requests.filter((request) => request.path === '/search');
  expect(recipeRequests).toHaveLength(1);
  expect(recipeRequests[0]?.search).toContain('q=first');
  expect(recipeRequests[0]?.originHeader).toBeUndefined();

  // The app really spawned the shipped module worker for this provider.
  await expect.poll(() => workers.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  expect(workers[0]?.url()).toContain('engine-worker-');

  // Developer mode shows that request and what the app got from it. Moving inside the app: the
  // list is in memory, so a page load would empty it.
  await page.evaluate(() => window.history.pushState({}, '', '/advanced/developer'));
  const log = page.getByTestId('mangaverse-developer-tools').getByRole('listitem');
  await expect(log).toHaveCount(2, { timeout: 20_000 });
  await expect(log.first()).toContainText('Results: 1');
  await expect(log.last()).toContainText('200');
  await expect(log.last()).toContainText('q=first');

  // Shipped worker chunk size (the heap measurement lives in the browser
  // parity spec, which reads Runtime.getHeapUsage from the worker target).
  const chunkName = readdirSync(join(desktopRoot, 'dist/renderer/assets')).find((name) =>
    /^engine-worker-[A-Za-z0-9_-]+\.js$/.test(name),
  );
  if (chunkName !== undefined) {
    const bytes = statSync(join(desktopRoot, 'dist/renderer/assets', chunkName)).size;
    test.info().annotations.push({
      type: 'worker-chunk-bytes',
      description: String(bytes),
    });
    process.stdout.write(
      `[recipe-worker] chunk=${chunkName} bytes=${bytes} digest=${parityRecipeDigest} engine=${parityEngineVersion}\n`,
    );
  }

  // Nothing in this flow does a direct renderer fetch, so any console error —
  // CSP refusals included — is a regression; no filter is applied.
  expect(errors).toEqual([]);
});
