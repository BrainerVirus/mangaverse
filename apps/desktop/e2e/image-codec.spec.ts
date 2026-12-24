import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { showReaderControls } from './reader-controls.js';

// S14c image codec gate on the production desktop build: the shipped Electron
// renderer decodes real AVIF bytes (verified dimensions), cannot decode raw or
// boxed JXL, and a page server that lies about JXL as image/jpeg reaches the
// typed reader error state instead of a broken image or a stored page file.

test.describe.configure({ timeout: 180_000 });

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const dbPackageRoot = join(desktopRoot, '../../packages/db');
const fixturesDir = join(desktopRoot, '../../packages/extensions/src/mangadex/fixtures');
const electronPath = createRequire(import.meta.url)('electron') as unknown as string;
const DATABASE = 'mangaverse.sqlite';
const MANGADEX_MANGA_ID = 'dc332d04-d3b0-413c-a767-70f5e451b031';
const CHAPTER_BUTTON = /Chapter 1 · The Summoner/;
const PAGE_COUNT = 37;

// 4x4 synthetic AVIF generated with avifenc; no third-party content.
const AVIF_BASE64 =
  'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAJQAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAABAAAAAQAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAALW1kYXQSAAoIOAR9pAQ0GkAyFxeCYwTCSSSTKAAAAEhUNmEldEkseAWB';
const JXL_RAW = Buffer.from([0xff, 0x0a, 0x00, 0x01, 0x02]);
const JXL_BOXED = Buffer.from([
  0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a,
]);
const TINY_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=';

const cleanups: (() => void)[] = [];

test.afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const fixture = (name: string) => readFileSync(join(fixturesDir, name), 'utf8');

async function seededProfile(): Promise<{ userDataDir: string; mangaId: string }> {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-codec-'));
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
       VALUES ('global', '{"readingMode":"ltr","pageLayout":"single"}', '${now}')
       ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`,
  );
  native.close();
  return { userDataDir: directory, mangaId: `dev-md-${MANGADEX_MANGA_ID}` };
}

async function launch(
  userDataDir: string,
  fixtureOrigin: string,
): Promise<{ app: ElectronApplication; page: Page }> {
  if (!existsSync(join(desktopRoot, 'dist/renderer/index.html'))) {
    throw new Error('Build the desktop app first: pnpm --filter @app/desktop build');
  }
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

/**
 * Page 1 (x1) is a real AVIF; page 2 (x2) is raw JXL mislabeled image/jpeg;
 * every other page is the tiny JPEG. Local server only.
 */
async function startFixtureServer(): Promise<{ origin: string; close: () => Promise<void> }> {
  const atHome = JSON.parse(fixture('at-home.json')) as {
    baseUrl: string;
    chapter: { hash: string; data: string[] };
  };
  const avif = Buffer.from(AVIF_BASE64, 'base64');
  const jpeg = Buffer.from(TINY_JPEG_BASE64, 'base64');
  let closed = false;
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture.local');
    if (url.pathname.startsWith('/covers/') || url.pathname.startsWith('/data')) {
      const name = url.pathname.split('/').at(-1) ?? '';
      if (name.startsWith('x1-')) {
        response.writeHead(200, { 'content-type': 'image/avif' }).end(avif);
      } else if (name.startsWith('x2-')) {
        response.writeHead(200, { 'content-type': 'image/jpeg' }).end(JXL_RAW);
      } else {
        response.writeHead(200, { 'content-type': 'image/jpeg' }).end(jpeg);
      }
      return;
    }
    const body = url.pathname.includes('/at-home/server/')
      ? JSON.stringify(atHome)
      : /\/manga\/[^/]+\/feed/.test(url.pathname)
        ? fixture('feed.json')
        : /\/manga\/[^/]+$/.test(url.pathname)
          ? fixture('detail.json')
          : fixture('search.json');
    response.writeHead(200, { 'content-type': 'application/json' }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no fixture port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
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

test('Given real AVIF and mislabeled JXL pages, When the reader opens, Then AVIF renders and JXL reaches the typed state', async () => {
  const { userDataDir, mangaId } = await seededProfile();
  const fixtureServer = await startFixtureServer();
  cleanups.unshift(() => void fixtureServer.close());
  const { page } = await launch(userDataDir, fixtureServer.origin);

  // Measure the shipped renderer itself: AVIF decodes at 4x4; raw and boxed JXL fail.
  const probe = await page.evaluate(
    async ({ avifB64, rawJxl, boxedJxl }) => {
      const bytes = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
      const avif = bytes(avifB64);
      const tryBitmap = async (input: Uint8Array, type: string) => {
        try {
          const bitmap = await createImageBitmap(new Blob([input], { type }));
          const size = { width: bitmap.width, height: bitmap.height };
          bitmap.close();
          return size;
        } catch {
          return null;
        }
      };
      const tryImage = async (input: Uint8Array, type: string) => {
        const url = URL.createObjectURL(new Blob([input], { type }));
        try {
          return await new Promise<{ width: number; height: number } | null>((resolve) => {
            const image = new Image();
            image.onload = () =>
              resolve(
                image.naturalWidth > 0
                  ? { width: image.naturalWidth, height: image.naturalHeight }
                  : null,
              );
            image.onerror = () => resolve(null);
            image.src = url;
          });
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      const jxlRaw = Uint8Array.from(rawJxl);
      const jxlBoxed = Uint8Array.from(boxedJxl);
      return {
        userAgent: navigator.userAgent,
        avifBitmap: await tryBitmap(avif, 'image/avif'),
        avifImage: await tryImage(avif, 'image/avif'),
        jxlRawBitmap: await tryBitmap(jxlRaw, 'image/jxl'),
        jxlRawImage: await tryImage(jxlRaw, 'image/jxl'),
        jxlBoxedBitmap: await tryBitmap(jxlBoxed, 'image/jxl'),
        jxlBoxedImage: await tryImage(jxlBoxed, 'image/jxl'),
      };
    },
    {
      avifB64: AVIF_BASE64,
      rawJxl: Array.from(JXL_RAW),
      boxedJxl: Array.from(JXL_BOXED),
    },
  );
  expect(probe.userAgent).toContain('Chrome/');
  expect(probe.avifBitmap).toEqual({ width: 4, height: 4 });
  expect(probe.avifImage).toEqual({ width: 4, height: 4 });
  expect(probe.jxlRawBitmap).toBeNull();
  expect(probe.jxlRawImage).toBeNull();
  expect(probe.jxlBoxedBitmap).toBeNull();
  expect(probe.jxlBoxedImage).toBeNull();

  await page.goto(`app://app/manga/${mangaId}`);
  const chapter = page.getByRole('button', { name: CHAPTER_BUTTON });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page.getByText(`1 / ${PAGE_COUNT}`)).toBeVisible({ timeout: 30_000 });

  const first = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(() => first.evaluate((node: HTMLImageElement) => node.naturalWidth), {
      timeout: 20_000,
    })
    .toBe(4);
  expect(await first.getAttribute('src')).toMatch(/^page:\/\/store\/[0-9a-f]{64}/);

  await showReaderControls(page);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(page.getByText(`2 / ${PAGE_COUNT}`)).toBeVisible({ timeout: 30_000 });
  const alert = page.locator('[data-page-failure]');
  await expect(alert).toBeVisible({ timeout: 20_000 });
  await expect(alert).toHaveAttribute('data-page-failure', 'mime-mismatch');
  await expect(alert).toContainText("This image doesn't match the type its source declared.");
  await expect(alert.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  // The refused page never becomes a broken <img>; only the typed state is mounted.
  await expect(page.getByTestId('reader-surface').locator('img')).toHaveCount(0);
});
