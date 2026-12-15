import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

// S14b follow-up on the unpackaged production build: at-home page locators carry
// a typed expiry; an expired locator is re-resolved once through the pages
// operation, the refreshed bytes are gated by main and served from page://, and
// a generic image 403 never triggers a refresh loop. The fixture server is a
// local loopback HTTP server on a pinned port — no live provider network.

test.describe.configure({ timeout: 180_000 });

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const dbPackageRoot = join(desktopRoot, '../../packages/db');
const fixturesDir = join(desktopRoot, '../../packages/extensions/src/mangadex/fixtures');
const electronPath = createRequire(import.meta.url)('electron') as unknown as string;
const DATABASE = 'mangaverse.sqlite';
const MANGADEX_MANGA_ID = 'dc332d04-d3b0-413c-a767-70f5e451b031';
const CHAPTER_UUID = 'c7649b69-6d7a-466c-a428-ab9b086ebe35';
const CHAPTER_ID = `dev-md-ch-${CHAPTER_UUID}`;
const CHAPTER_BUTTON = /Ch\. 1 - The Summoner/;
const PAGE_COUNT = 37;
const FIXTURE_PORT = 43_219;
const PINNED_ORIGIN = `http://127.0.0.1:${FIXTURE_PORT}`;

const TINY_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=';

const cleanups: (() => void | Promise<void>)[] = [];

test.afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await Promise.resolve(cleanup()).catch(() => undefined);
  }
});

const fixture = (name: string) => readFileSync(join(fixturesDir, name), 'utf8');

interface FixtureServer {
  readonly origin: string;
  readonly imageStatus: () => number;
  readonly atHomeCalls: () => number;
  readonly imageRequests: readonly string[];
  close(): Promise<void>;
}

type FixtureMode = 'rotate' | 'image-403';

/**
 * Local MangaDex fixture on a pinned loopback port. In `rotate` mode the first
 * at-home response carries an already-expired typed locator and later responses
 * carry a fresh locator pointing at a different path prefix; the old prefix
 * answers 403 like an expired at-home host. In `image-403` mode the locator is
 * fresh and image bytes themselves answer 403.
 */
async function startFixtureServer(mode: FixtureMode): Promise<FixtureServer> {
  const atHome = JSON.parse(fixture('at-home.json')) as {
    baseUrl: string;
    chapter: { hash: string; data: string[]; dataSaver: string[] };
  };
  const jpeg = Buffer.from(TINY_JPEG_BASE64, 'base64');
  let generation = 0;
  let atHomeCalls = 0;
  const imageRequests: string[] = [];
  let closed = false;

  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture.local');
    if (url.pathname.startsWith('/g')) {
      imageRequests.push(url.pathname);
      if (mode === 'image-403' || url.pathname.startsWith('/g1/')) {
        response.writeHead(403, { 'content-type': 'text/plain' }).end('expired locator');
        return;
      }
      response.writeHead(200, { 'content-type': 'image/jpeg' }).end(jpeg);
      return;
    }
    if (url.pathname.startsWith('/covers/')) {
      response.writeHead(200, { 'content-type': 'image/jpeg' }).end(jpeg);
      return;
    }
    if (url.pathname.includes('/at-home/server/')) {
      atHomeCalls += 1;
      generation += 1;
      const expiresAt =
        mode === 'rotate' && generation === 1
          ? new Date(Date.now() - 60_000).toISOString()
          : new Date(Date.now() + 600_000).toISOString();
      response.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          ...atHome,
          baseUrl: `https://cmdxd98sb0x3yprd.mangadex.network/g${generation}`,
          expiresAt,
        }),
      );
      return;
    }
    const body = /\/manga\/[^/]+\/feed/.test(url.pathname)
      ? fixture('feed.json')
      : /\/manga\/[^/]+$/.test(url.pathname)
        ? fixture('detail.json')
        : fixture('search.json');
    response.writeHead(200, { 'content-type': 'application/json' }).end(body);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(FIXTURE_PORT, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    origin: PINNED_ORIGIN,
    imageStatus: () => (mode === 'image-403' ? 403 : 200),
    atHomeCalls: () => atHomeCalls,
    imageRequests,
    close: async () => {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
    },
  };
}

async function seededProfile(): Promise<{ userDataDir: string; mangaId: string }> {
  if (!existsSync(join(desktopRoot, 'dist/renderer/index.html'))) {
    throw new Error('Build the desktop app first: pnpm --filter @app/desktop build');
  }
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-locator-refresh-'));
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
  native.client.exec(
    `INSERT INTO reader_preferences (id, settings_json, updated_at)
       VALUES ('global', '{"readingMode":"ltr","pageLayout":"single","dataSaver":true,"preloadAhead":0}', '${now}')
       ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`,
  );
  native.close();
  return { userDataDir: directory, mangaId: `dev-md-${MANGADEX_MANGA_ID}` };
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
  cleanups.unshift(async () => {
    await app.close().catch(() => undefined);
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

function query<T>(userDataDir: string, sql: string): T[] {
  const database = new DatabaseSync(join(userDataDir, DATABASE), { readOnly: true });
  const rows = database.prepare(sql).all() as T[];
  database.close();
  return rows;
}

async function openChapter(page: Page, mangaId: string): Promise<void> {
  await page.goto(`app://app/manga/${mangaId}`);
  const chapter = page.getByRole('button', { name: CHAPTER_BUTTON });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/, { timeout: 30_000 });
}

test('Given an expired at-home locator, When the reader opens the chapter, Then one pages refresh rotates the locator and the refreshed bytes render', async () => {
  const server = await startFixtureServer('rotate');
  cleanups.unshift(() => server.close());
  const { userDataDir, mangaId } = await seededProfile();
  const { page } = await launch(userDataDir, server.origin);

  await openChapter(page, mangaId);
  await expect(page.getByText(`1 / ${PAGE_COUNT}`)).toBeVisible({ timeout: 30_000 });
  const image = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(
      async () => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
      {
        timeout: 20_000,
      },
    )
    .toBe(true);

  // One hydration call persisted the expired locator; one bounded refresh
  // rotated it. The expired host prefix was never fetched.
  await expect.poll(() => server.atHomeCalls(), { timeout: 20_000 }).toBe(2);
  expect(server.imageRequests.some((path) => path.startsWith('/g1/'))).toBe(false);
  expect(server.imageRequests.some((path) => path.startsWith('/g2/'))).toBe(true);

  const rows = query<{
    id: string;
    image_url: string;
    locator_expires_at: string | null;
  }>(
    userDataDir,
    `SELECT id, image_url, locator_expires_at FROM chapter_pages
     WHERE chapter_id = '${CHAPTER_ID}' ORDER BY page_index`,
  );
  expect(rows).toHaveLength(PAGE_COUNT);
  expect(rows[0]?.id).toBe(`dev-md-page-${CHAPTER_UUID}-0`);
  expect(rows.every((row) => row.image_url.includes('/g2/data-saver/'))).toBe(true);
  expect(rows.every((row) => row.locator_expires_at !== null)).toBe(true);
  expect(rows.every((row) => Date.parse(row.locator_expires_at!) > Date.now())).toBe(true);
});

test('Given fresh locators whose image bytes answer 403, When the reader opens the chapter, Then no refresh loop runs and one typed page failure shows', async () => {
  const server = await startFixtureServer('image-403');
  cleanups.unshift(() => server.close());
  const { userDataDir, mangaId } = await seededProfile();
  const { page } = await launch(userDataDir, server.origin);

  await openChapter(page, mangaId);
  await expect(page.getByText('Could not load page 1')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(server.imageStatus()).toBe(403);
  // A generic 403 is not an expiry signal: only hydration called at-home once.
  expect(server.atHomeCalls()).toBe(1);
  const pageOneRequests = server.imageRequests.filter((path) => path.includes('/data-saver/'));
  expect(pageOneRequests.length).toBeGreaterThan(0);
  expect(new Set(pageOneRequests).size).toBe(pageOneRequests.length);

  // The persisted fresh expiry was never replaced by a refresh.
  const rows = query<{ image_url: string; locator_expires_at: string | null }>(
    userDataDir,
    `SELECT image_url, locator_expires_at FROM chapter_pages
     WHERE chapter_id = '${CHAPTER_ID}' ORDER BY page_index`,
  );
  expect(rows).toHaveLength(PAGE_COUNT);
  expect(rows.every((row) => row.image_url.includes('/g1/data-saver/'))).toBe(true);
  expect(rows.every((row) => row.locator_expires_at !== null)).toBe(true);
});
