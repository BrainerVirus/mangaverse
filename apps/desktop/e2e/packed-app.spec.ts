import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { chromium, expect, test, type Browser, type Page, type Worker } from '@playwright/test';

import {
  driveShippedWorker,
  installParityRecipe,
  parityEngineVersion,
  parityFixture,
  parityRecipeDigest,
} from './recipe-parity.js';

// #215 live proof on the packaged macOS app: launch MangaVerse.app from release/ (not the
// dev build), then observe app:// deep routes, the data host and one-way renderer import,
// page:// pages, and no listening TCP port. Provider traffic is covered by the unpackaged
// E2E, which can seed a fixture; the packaged app must never honor that test seam.

test.describe.configure({ timeout: 240_000 });

const desktopRoot = fileURLToPath(new URL('..', import.meta.url));
const dbPackageRoot = join(desktopRoot, '../../packages/db');
const DATABASE = 'mangaverse.sqlite';
const MARKER = `${DATABASE}.import-renderer.json`;
const TITLE = 'Packed Profile Title';

const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=',
  'base64',
);

/** A real 800x1200 PNG page, so the packaged reader decodes and paints a realistic bitmap. */
function pagePng(width: number, height: number, value = 0x80): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width, value)]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const READER_PAGE = pagePng(800, 1200);
const READER_PAGES = 8;
const READER_CHAPTER_ID = 'packed-chapter-1';

const cleanups: (() => void | Promise<void>)[] = [];

test.afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

function asarHash(app: string): string {
  return createHash('sha256')
    .update(readFileSync(join(app, 'Contents/Resources/app.asar')))
    .digest('hex');
}

/**
 * The proof must run against the artifact this build produced, never a leftover directory.
 * Unpacks the current arch's zip into a fresh `release/packed-proof-current`, fails loudly
 * when there is no zip, and rejects a zip whose asar differs from the freshly built app.
 */
function unpackCurrentZip(): string | null {
  if (process.platform !== 'darwin') return null;
  const release = join(desktopRoot, 'release');
  const zipPattern = new RegExp(`^MangaVerse-.*-${process.arch}\\.zip$`);
  const zips = existsSync(release)
    ? readdirSync(release)
        .filter((name) => zipPattern.test(name))
        .sort()
    : [];
  const latest = zips.at(-1);
  if (latest === undefined) {
    throw new Error(
      'No packaged zip in apps/desktop/release. Run: pnpm --filter @app/desktop package:mac',
    );
  }
  const zip = join(release, latest);
  const directory = join(release, 'packed-proof-current');
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  execFileSync('unzip', ['-q', zip, '-d', directory]);
  const app = join(directory, 'MangaVerse.app');
  if (!existsSync(join(app, 'Contents/MacOS/MangaVerse'))) {
    throw new Error(`The built zip does not contain MangaVerse.app: ${zip}`);
  }
  const builtFolders = process.arch === 'arm64' ? ['mac-arm64'] : ['mac', 'mac-x64'];
  for (const folder of builtFolders) {
    const built = join(release, folder, 'MangaVerse.app');
    if (!existsSync(built)) continue;
    if (asarHash(built) !== asarHash(app)) {
      throw new Error(
        `The packaged zip is stale: ${zip} does not match release/${folder}. Repackage before proving.`,
      );
    }
  }
  return app;
}

// The fuse wire Electron embeds in its framework: this sentinel, a version byte, a length byte,
// then one ASCII byte per fuse ('1' on, '0' off). Index order is @electron/fuses' FuseV1Options.
const FUSE_SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const FUSES = {
  runAsNode: 0,
  enableNodeOptionsEnvironmentVariable: 2,
  enableNodeCliInspectArguments: 3,
  enableEmbeddedAsarIntegrityValidation: 4,
  onlyLoadAppFromAsar: 5,
} as const;
const FRAMEWORK = 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';

function fuseWireOffset(binary: Buffer): number {
  const at = binary.indexOf(FUSE_SENTINEL);
  if (at < 0 || binary.indexOf(FUSE_SENTINEL, at + 1) >= 0) {
    throw new Error('Expected exactly one Electron fuse wire in the framework');
  }
  return at + FUSE_SENTINEL.length + 2;
}

function readFuses(app: string): Record<keyof typeof FUSES, boolean> {
  const binary = readFileSync(join(app, FRAMEWORK));
  const offset = fuseWireOffset(binary);
  const entries = Object.entries(FUSES).map(([name, index]) => [
    name,
    binary[offset + index] === '1'.charCodeAt(0),
  ]);
  return Object.fromEntries(entries) as Record<keyof typeof FUSES, boolean>;
}

// Resolved on first use, so `--list` and the other specs never unpack an artifact.
let packedAppPath: string | null | undefined;
test.skip(() => process.platform !== 'darwin', 'macOS only');

test.beforeAll(() => {
  packedAppPath = unpackCurrentZip();
});

function packagedApp(): string {
  if (packedAppPath === null) throw new Error('No packaged app to launch.');
  return packedAppPath;
}

function profile(): string {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-packed-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

interface PackedApp {
  readonly page: Page;
  readonly logs: string[];
  close(): Promise<void>;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

/**
 * A packaged Electron app ignores Playwright's `_electron` loader injection (it is a
 * packaged main, not `electron .`), so drive the real app over its own DevTools endpoint.
 * Attaching to the renderer is enough: the preload bridge is the app's whole backend surface.
 */
async function launchPackaged(
  userDataDir: string,
  options: { readonly offline?: boolean } = {},
): Promise<PackedApp> {
  const bundle = packagedApp();
  const env = { ...process.env } as Record<string, string>;
  delete env.VITE_DEV_SERVER_URL;
  delete env.MANGAVERSE_RENDERER_URL;
  // The packaged app must ignore the unpackaged E2E's provider fixture seam even if a
  // shell inherited it from a test run.
  delete env.MANGAVERSE_E2E_PROVIDER_FIXTURE;
  const port = await freePort();
  const logs: string[] = [];
  let closed = false;
  const child = spawn(
    join(bundle, 'Contents/MacOS/MangaVerse'),
    [`--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`],
    { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  );
  child.stdout?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));

  let browser: Browser | null = null;
  for (let attempt = 0; attempt < 120 && browser === null; attempt += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch {
      await delay(250);
    }
  }
  if (browser === null) {
    child.kill('SIGKILL');
    throw new Error('The packaged app never opened its DevTools endpoint');
  }

  const browserRef = browser;
  const context = browserRef.contexts()[0] ?? (await browserRef.newContext());
  await context.setOffline(options.offline ?? true);
  const page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 30_000 }));
  await page.waitForLoadState('domcontentloaded');

  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const close = async () => {
    if (closed) return;
    closed = true;
    await browserRef.close().catch(() => undefined);
    const pid = child.pid;
    if (pid === undefined) return;
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
    await Promise.race([exited, delay(5_000)]);
    if (child.exitCode === null) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
      await Promise.race([exited, delay(2_000)]);
    }
  };
  cleanups.unshift(close);
  return { page, logs, close };
}

interface PackedBridge {
  pageStorePut(
    key: string,
    data: ArrayBuffer,
    mimeType: string,
  ): Promise<{ ok: boolean; value?: string }>;
  rendererImportState(): Promise<{
    ok: boolean;
    value?: { completed: boolean; database?: unknown };
  }>;
}

/** Every migration in the source tree, with the hash drizzle's migrator records: sha256(file). */
function sourceMigrations() {
  const folder = join(dbPackageRoot, 'migrations');
  const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')) as {
    entries: { idx: number; tag: string; when: number }[];
  };
  const files = journal.entries.map(({ idx, tag, when }) => {
    const sql = readFileSync(join(folder, `${tag}.sql`), 'utf8');
    return { idx, tag, when, sql, hash: createHash('sha256').update(sql).digest('hex') };
  });
  return { journal, files };
}

/** The sql.js snapshot a pre-data-host profile left in IndexedDB. */
async function oldSnapshot(): Promise<{ bytes: Uint8Array; mangaId: string }> {
  const require = createRequire(join(dbPackageRoot, 'package.json'));
  const initSqlJs = require('sql.js') as (options?: object) => Promise<{
    Database: new () => { export(): Uint8Array; close(): void };
  }>;
  const db = await import(pathToFileURL(join(dbPackageRoot, 'dist/index.js')).href);
  const { journal, files } = sourceMigrations();
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  db.migrateDatabaseFromBundled(raw, journal, files);
  const drizzle = db.createDrizzleFromSqlJs(raw);

  const identity = await db.createMangaIdentityWithInitialMapping(drizzle, {
    canonicalTitle: TITLE,
    status: 'ongoing',
    contentRating: 'safe',
    providerId: 'mangadex',
    providerMangaId: 'packed-title',
  });
  if (!identity.ok) throw new Error(identity.error.message);
  await db.addLibraryEntry(drizzle, { mangaId: identity.value.mangaId, status: 'reading' });
  const now = new Date().toISOString();
  await db.upsertAppSetting(drizzle, 'onboarding', {
    status: 'completed',
    currentStep: 'provider',
    completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
    startedAt: now,
    completedAt: now,
  });

  const bytes = raw.export();
  raw.close();
  return { bytes, mangaId: identity.value.mangaId };
}

function writeSnapshot(page: Page, bytes: Uint8Array): Promise<void> {
  return page.evaluate(
    (data) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('mangaverse-local-db', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('snapshots');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('snapshots', 'readwrite');
          tx.objectStore('snapshots').put({ bytes: Uint8Array.from(data), version: 1 }, 'main');
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    [...bytes],
  );
}

interface LegacyProfile {
  readonly userDataDir: string;
  readonly mangaId: string;
}

/** A profile with a legacy IndexedDB snapshot ready for the one-way import. */
async function seedLegacyProfile(): Promise<LegacyProfile> {
  const userDataDir = profile();
  const seeded = await launchPackaged(userDataDir);
  const snapshot = await oldSnapshot();
  await writeSnapshot(seeded.page, snapshot.bytes);
  await seeded.close();
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(join(userDataDir, `${DATABASE}${suffix}`), { force: true });
  }
  rmSync(join(userDataDir, MARKER), { force: true });
  return { userDataDir, mangaId: snapshot.mangaId };
}

/**
 * Adds one readable chapter with eight page-store files to an imported profile, so the
 * packaged reader can open, turn and resume it without a provider or network.
 */
async function seedReadingProfile(): Promise<LegacyProfile & { readonly chapterId: string }> {
  const { userDataDir, mangaId } = await seedLegacyProfile();
  // The cache's canonical blob key, so the reader's cache lookup finds each page by
  // (provider, manga, chapter, page) instead of trying to fetch a page:// URL.
  const blobKeys = Array.from(
    { length: READER_PAGES },
    (_, index) => `page:mangadex:${mangaId}:${READER_CHAPTER_ID}:${index}`,
  );

  // First launch: run the one-way legacy import so the native database exists, then close
  // before this process touches that database.
  const imported = await launchPackaged(userDataDir);
  try {
    await expect.poll(() => existsSync(join(userDataDir, MARKER)), { timeout: 60_000 }).toBe(true);
  } finally {
    await imported.close();
  }

  // Rows before blobs. The sweep reclaims a page-store file only while it has no cache row
  // and no in-flight write; this raw bridge put bypasses the renderer's in-flight guard, so
  // every cache_entries row must already exist when its file lands.
  const db = new DatabaseSync(join(userDataDir, DATABASE));
  try {
    const mapping = db
      .prepare('SELECT default_provider_mapping_id AS id FROM manga_identities WHERE id = ?')
      .get(mangaId) as { id?: string } | undefined;
    if (mapping?.id === undefined) throw new Error('The seeded title has no provider mapping');
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO chapters (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, title, chapter_index, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      READER_CHAPTER_ID,
      mangaId,
      mapping.id,
      'mangadex',
      'packed-ch-1',
      'Ch. 1 - The Summoner',
      0,
      now,
      now,
    );
    const insertPage = db.prepare(
      'INSERT INTO chapter_pages (id, chapter_id, page_index, image_url, width, height, bytes, mime_type, load_failed, retry_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)',
    );
    const insertCache = db.prepare(
      "INSERT INTO cache_entries (id, provider_id, manga_id, chapter_id, cache_kind, last_access_at, source_url, mime_type, byte_size, blob_key, metadata_json) VALUES (?, 'mangadex', ?, ?, 'page', ?, ?, 'image/png', ?, ?, ?)",
    );
    blobKeys.forEach((blobKey, index) => {
      const sourceUrl = `https://uploads.mangadex.org/packed/${index}.png`;
      insertPage.run(
        `packed-page-${index}`,
        READER_CHAPTER_ID,
        index,
        sourceUrl,
        800,
        1200,
        READER_PAGE.byteLength,
        'image/png',
      );
      insertCache.run(
        blobKey,
        mangaId,
        READER_CHAPTER_ID,
        now,
        sourceUrl,
        READER_PAGE.byteLength,
        blobKey,
        JSON.stringify({ pageIndex: index, retention: 'normal' }),
      );
    });
  } finally {
    db.close();
  }

  // Second launch: write the page files now that their rows protect them from the sweep.
  const seeded = await launchPackaged(userDataDir);
  try {
    for (let index = 0; index < READER_PAGES; index += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the bridge stores one page per call; parallel puts would race its temp files
      const stored = await seeded.page.evaluate(
        ({ key, bytes }) =>
          (
            window as unknown as { mangaversePlatform: PackedBridge }
          ).mangaversePlatform.pageStorePut(key, Uint8Array.from(bytes).buffer, 'image/png'),
        { key: blobKeys[index]!, bytes: [...READER_PAGE] },
      );
      if (!stored.ok) throw new Error(`page store put ${index} failed: ${JSON.stringify(stored)}`);
    }
  } finally {
    await seeded.close();
  }

  return { userDataDir, mangaId, chapterId: READER_CHAPTER_ID };
}

test('the packaged app loads app://, imports legacy data and serves page://', async () => {
  const { userDataDir } = await seedLegacyProfile();
  const { page, logs } = await launchPackaged(userDataDir);

  // The one-way import runs while the window boots; wait for its verified marker before
  // navigating, so the router never sees the half-imported profile.
  await expect.poll(() => existsSync(join(userDataDir, MARKER)), { timeout: 60_000 }).toBe(true);

  // v0.0.1 ships with auto-update off: electron-builder.yml has no `publish` feed, so the
  // build carries no app-update.yml and main's own record says the updater is disabled.
  expect(existsSync(join(packagedApp(), 'Contents/Resources/app-update.yml'))).toBe(false);
  expect(logs.join('')).toContain('[updater] disabled');

  // app:// deep route, offline, after the renderer-data import moved the title into the
  // native database through the data host.
  const deep = await page.goto('app://app/library');
  expect(deep?.status()).toBe(200);
  await expect(page.getByText(TITLE).first()).toBeVisible({ timeout: 40_000 });
  await page.goto('app://app/settings');
  await expect(page.locator('[data-app-shell="true"]')).toBeVisible({ timeout: 20_000 });

  // The one-way import ran once and recorded its verified report next to the database.
  expect(existsSync(join(userDataDir, MARKER)), 'import marker').toBe(true);
  const importState = await page.evaluate(() =>
    (window as unknown as { mangaversePlatform: PackedBridge }).mangaversePlatform
      .rendererImportState()
      .then((r) => r.value),
  );
  expect(importState?.completed, 'import completed').toBe(true);

  // page:// serves a stored page to the app frame. The page has no cache row, so the orphan
  // sweep that follows every load would reclaim it. Hold the blob's write lock from the put
  // to the render, as the app's own writers do (blobLockName in @app/cache).
  const served = await page.evaluate(
    ({ key, bytes }) =>
      navigator.locks.request(`mangaverse:blob:${key}`, { mode: 'shared' }, async () => {
        const stored = await (
          window as unknown as { mangaversePlatform: PackedBridge }
        ).mangaversePlatform.pageStorePut(key, Uint8Array.from(bytes).buffer, 'image/jpeg');
        if (!stored.ok || stored.value === undefined) throw new Error('page store put failed');
        const image = new Image();
        const loaded = new Promise<number>((resolve, reject) => {
          image.onload = () => resolve(image.naturalWidth);
          image.onerror = () => reject(new Error('page image failed'));
        });
        image.src = stored.value;
        document.body.append(image);
        return { url: stored.value, width: await loaded };
      }),
    { key: 'page:packed:e2e:0', bytes: [...TINY_JPEG] },
  );
  expect(served.url).toMatch(/^page:\/\/store\/[0-9a-f]{64}$/);
  expect(served.width).toBeGreaterThan(0);
});

/**
 * S7b packaged parity: inside the packaged app (offline, app:// from the
 * asar), install the fixture recipe through the real dialog/registry, then
 * run the shipped engine-worker chunk as a module Worker under the packaged
 * CSP and answer its one bounded request intent with the recorded fixture
 * body. The result must equal the Node golden. The registry path itself
 * (provider-registry -> host -> main fixture transport) is proven at golden
 * equality by the unpackaged recipe-worker.spec.ts; a packaged build must
 * ignore that fixture seam (launchPackaged deletes its env var), so the
 * packaged proof isolates exactly the previously unproven surface: does the
 * shipped worker chunk load and execute inside the packaged Electron shell?
 */
test('the packaged app installs a fixture recipe and runs the shipped worker to the golden result', async () => {
  const { userDataDir } = await seedLegacyProfile();
  const { page } = await launchPackaged(userDataDir);
  await expect.poll(() => existsSync(join(userDataDir, MARKER)), { timeout: 60_000 }).toBe(true);

  const workers: Worker[] = [];
  page.on('worker', (worker) => {
    if (worker.url().includes('engine-worker-')) workers.push(worker);
  });

  // Real install path in the packaged renderer; the review checksum is the
  // canonical digest the worker load handshake binds to.
  await installParityRecipe(page);

  const result = await page.evaluate(driveShippedWorker, {
    recipe: parityFixture.recipe,
    recipeDigest: parityRecipeDigest,
    bodyText: parityFixture.bodyText,
    engineVersion: parityEngineVersion,
  });
  expect(result.helloEngineVersion).toBe(parityEngineVersion);
  expect(result.requestUrl).toBe('https://example.com/search?q=first');
  expect(result.outcome).toEqual({ ok: true, value: parityFixture.golden });
  // The packaged app serves the shipped chunk from its own app:// protocol.
  expect(result.workerUrl).toMatch(/^app:\/\/app\/assets\/engine-worker-[A-Za-z0-9_-]+\.js$/);
  await expect.poll(() => workers.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  expect(workers[0]?.url()).toMatch(/^app:\/\/app\/assets\/engine-worker-/);

  // Worker-response CSP on the chunk, and same-origin-only worker-src on the
  // page policy that governs creating workers (no blob loophole).
  const policies = await page.evaluate(async (workerUrl) => {
    const chunk = await fetch(workerUrl);
    const bytes = (await chunk.arrayBuffer()).byteLength;
    const shell = await fetch('/library');
    return {
      chunkCsp: chunk.headers.get('content-security-policy'),
      bytes,
      pageCsp: shell.headers.get('content-security-policy'),
    };
  }, result.workerUrl);
  expect(policies.chunkCsp).toBe(
    "default-src 'none'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'",
  );
  expect(policies.pageCsp?.split('; ')).toContain("worker-src 'self'");

  test.info().annotations.push({ type: 'worker-chunk-bytes', description: String(policies.bytes) });
  process.stdout.write(
    `[recipe-worker-parity] packaged chunk=${result.workerUrl} bytes=${policies.bytes} digest=${parityRecipeDigest}\n`,
  );
});

/**
 * The reader's page counter, whichever surface renders it: the title metadata when chrome is
 * shown, the phone rail count, or the quiet hidden-chrome count on desktop (DESIGN.md §7.6).
 */
function readerPageCounter(page: Page) {
  return page.locator(
    '[data-testid="reader-page-number"], [data-testid="reader-phone-page-count"], [data-testid="reader-hidden-page-count"]',
  );
}

test('the packaged app opens a cached chapter, turns a page, and resumes it offline', async () => {
  const { userDataDir, mangaId } = await seedReadingProfile();
  const mangaUrl = `app://app/manga/${mangaId}`;

  // Online launch: the library, the title's chapter list and a page:// page all work.
  const online = await launchPackaged(userDataDir, { offline: false });
  await online.page.goto('app://app/library');
  await expect(online.page.getByText(TITLE).first()).toBeVisible({ timeout: 40_000 });
  await online.page.goto(mangaUrl);
  const chapter = online.page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click();
  await expect(online.page).toHaveURL(/\/reader\//, { timeout: 30_000 });

  const image = online.page.getByTestId('reader-surface').locator('img').first();
  await expect(image).toBeVisible({ timeout: 30_000 });
  await expect(image).toHaveAttribute('src', /^page:\/\/store\//);
  const badge = readerPageCounter(online.page);
  await expect(badge).toHaveText(new RegExp(`^1 / ${READER_PAGES}$`), { timeout: 30_000 });

  // A keyboard turn moves the badge to another valid page.
  await online.page.keyboard.press('ArrowRight');
  await expect.poll(() => badge.textContent(), { timeout: 10_000 }).not.toBe(`1 / ${READER_PAGES}`);
  const resumedAt = await badge.textContent();
  expect(resumedAt).toMatch(new RegExp(`^\\d+ / ${READER_PAGES}$`));
  // Let the debounced progress write reach the host before the process closes.
  await online.page.waitForTimeout(2_000);
  await online.close();

  // Offline relaunch: the same chapter opens at the page that was left.
  const offline = await launchPackaged(userDataDir);
  await offline.page.goto(mangaUrl);
  const offlineChapter = offline.page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
  await expect(offlineChapter).toBeVisible({ timeout: 30_000 });
  await offlineChapter.click();
  await expect(offline.page).toHaveURL(/\/reader\//, { timeout: 30_000 });
  await expect(readerPageCounter(offline.page)).toHaveText(resumedAt!, {
    timeout: 30_000,
  });
  const offlineImage = offline.page.getByTestId('reader-surface').locator('img').first();
  await expect(offlineImage).toBeVisible({ timeout: 30_000 });
  await expect(offlineImage).toHaveAttribute('src', /^page:\/\/store\//);
  await offline.close();
});

// S20 release proof on the artifact: a profile a pre-S8 binary left (journal at 0012), opened
// offline by this package, then a v4 backup restored through the real Backup page and a v5
// exported from it.
const S20_TITLE = 'S20 Upgrade Title';
const S20_CANARY = 'S20-CANARY';
const PRE_S8_LAST_IDX = 12;

/** Writes `mangaverse.sqlite` exactly as a pre-S8 build's migrator leaves it, with rows. */
function seedPreS8Database(userDataDir: string): void {
  const { files } = sourceMigrations();
  const db = new DatabaseSync(join(userDataDir, DATABASE));
  try {
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(
      'CREATE TABLE "__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)',
    );
    for (const { sql, hash, when } of files.filter(({ idx }) => idx <= PRE_S8_LAST_IDX)) {
      for (const statement of sql.split('--> statement-breakpoint')) {
        if (statement.trim() !== '') db.exec(statement);
      }
      // drizzle's migrator records the file's hash and the journal's `when`.
      db.prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)').run(
        hash,
        when,
      );
    }
    const now = '2026-11-01T00:00:00.000Z';
    db.exec(`
      INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id,
         created_at, updated_at)
      VALUES ('manga-s20', '${S20_TITLE}', 'ongoing', 'safe', 0, 'map-s20', '${now}', '${now}');
      INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id)
      VALUES ('map-s20', 'manga-s20', 'mangadex', 'remote-s20');
      INSERT INTO chapters
        (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, title,
         chapter_index, created_at, updated_at)
      VALUES ('s20-ch-1', 'manga-s20', 'map-s20', 'mangadex', 'rel-s20-1', 'S20 Chapter One', 1, '${now}', '${now}'),
             ('s20-ch-2', 'manga-s20', 'map-s20', 'mangadex', 'rel-s20-2', 'S20 Chapter Two', 2, '${now}', '${now}');
      INSERT INTO chapter_pages (id, chapter_id, page_index, image_url, width, height)
      VALUES ('s20-p-0', 's20-ch-1', 0, 'https://uploads.mangadex.org/s20/0.png', 800, 1200);
      INSERT INTO library_entries
        (id, manga_id, favorite, status, unread_count, last_read_chapter_id, progress_percent,
         added_at, updated_at)
      VALUES ('lib-s20', 'manga-s20', 0, 'reading', 1, 's20-ch-1', 50, '${now}', '${now}');
      INSERT INTO chapter_read_state
        (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed,
         started_at, updated_at)
      VALUES ('s20-ch-1', 'manga-s20', 'map-s20', 50, 3, 0, '${now}', '${now}');
    `);
    const setting = db.prepare('INSERT INTO app_settings (key, value_json) VALUES (?, ?)');
    setting.run(
      'onboarding',
      JSON.stringify({
        status: 'completed',
        currentStep: 'provider',
        completedSteps: ['welcome', 'theme', 'reading', 'preferences', 'provider'],
        startedAt: now,
        completedAt: now,
      }),
    );
    // The pre-S8 blob (legacy language list), plus a device-only canary no backup may carry.
    setting.run(
      'global',
      JSON.stringify({
        explicitContent: false,
        showProviderErrors: true,
        preferredLanguages: ['en'],
        lowMemoryMode: false,
        reduceMotion: false,
        reduceTransparency: false,
        imageCacheLimitBytes: 524_288_000,
        locale: 'system',
        dnsResolver: 'system',
        dnsCustomUrl: '',
        s20Secret: `${S20_CANARY}-app`,
      }),
    );
    db.prepare(
      "INSERT INTO provider_settings (provider_id, label, settings_json) VALUES ('mangadex', 'MangaDex', ?)",
    ).run(JSON.stringify({ preferredLanguages: ['en'], sessionCookie: `${S20_CANARY}-provider` }));
  } finally {
    db.close();
  }
}

function inspectDatabase<T>(userDataDir: string, read: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(userDataDir, DATABASE));
  try {
    return read(db);
  } finally {
    db.close();
  }
}

/** Captures the Backup page's export bytes instead of letting the save dialog open. */
async function captureNextBackupExport(page: Page): Promise<() => Promise<string>> {
  await page.evaluate(() => {
    const target = window as unknown as { __s20Exports: Blob[] };
    target.__s20Exports = [];
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      if (blob instanceof Blob) target.__s20Exports.push(blob);
      return create(blob);
    };
    const { prototype } = HTMLAnchorElement;
    const click = Reflect.get(prototype, 'click') as (this: HTMLAnchorElement) => void;
    prototype.click = function clickUnlessDownload(this: HTMLAnchorElement) {
      if (this.hasAttribute('download')) return;
      click.call(this);
    };
  });
  return async () => {
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __s20Exports: Blob[] }).__s20Exports.length),
      )
      .toBeGreaterThan(0);
    return page.evaluate(() =>
      (window as unknown as { __s20Exports: Blob[] }).__s20Exports.at(-1)!.text(),
    );
  };
}

test('S20: a pre-S8 profile upgrades offline, restores a v4 backup through the UI and exports v5', async () => {
  const userDataDir = profile();
  seedPreS8Database(userDataDir);

  // Offline cold start on the profile the previous binary left: the bundled migrator runs.
  const first = await launchPackaged(userDataDir);
  await first.page.goto('app://app/library');
  await expect(first.page.getByText(S20_TITLE).first()).toBeVisible({ timeout: 40_000 });
  await first.page.goto('app://app/manga/manga-s20');
  // The legacy ['en'] choice filters the migrated `und` rows; S12 says so instead of an
  // empty list.
  await expect(first.page.getByText(/2 chapters have unknown language/).first()).toBeVisible({
    timeout: 30_000,
  });
  await first.close();

  const upgraded = inspectDatabase(userDataDir, (db) => ({
    migrations: db
      .prepare('SELECT hash FROM __drizzle_migrations ORDER BY created_at')
      .all()
      .map((row) => row.hash),
    chapters: db
      .prepare('SELECT id, release_id, language FROM chapters ORDER BY id')
      .all()
      .map((row) => Object.values(row)),
    progress: db
      .prepare('SELECT read_percent, last_page_index FROM chapter_read_state WHERE chapter_id = ?')
      .get('s20-ch-1'),
    pages: db
      .prepare('SELECT count(*) AS n FROM chapter_pages WHERE locator_expires_at IS NULL')
      .get(),
    integrity: db.prepare('PRAGMA integrity_check').get(),
    foreignKeys: db.prepare('PRAGMA foreign_key_check').all(),
  }));
  expect(upgraded).toEqual({
    // Derived, not counted by hand: pull-request CI does not run this spec, so one that adds a
    // migration would not see a stale number here (#846).
    migrations: sourceMigrations().files.map(({ hash }) => hash),
    chapters: [
      ['s20-ch-1', 'rel-s20-1', 'und'],
      ['s20-ch-2', 'rel-s20-2', 'und'],
    ],
    progress: { read_percent: 50, last_page_index: 3 },
    pages: { n: 1 },
    integrity: { integrity_check: 'ok' },
    foreignKeys: [],
  });

  // Restore the frozen pre-S8 (v4) backup through the real Backup page, offline.
  const v4 = readFileSync(
    join(desktopRoot, '../../packages/shared/src/__fixtures__/backup-v4-pre-s8.json'),
  );
  const restoring = await launchPackaged(userDataDir);
  await restoring.page.goto('app://app/backup');
  await restoring.page.locator('input[type="file"]').setInputFiles({
    name: 'backup-v4.json',
    mimeType: 'application/json',
    buffer: v4,
  });
  await expect(restoring.page.getByText('Valid backup')).toBeVisible({ timeout: 30_000 });
  await restoring.page.getByRole('button', { name: /^Restore \d+ titles?$/ }).click();
  await restoring.page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Restore \d+ titles?$/ })
    .click();
  await expect(restoring.page.getByText('Restore complete')).toBeVisible({ timeout: 30_000 });
  await restoring.close();

  // The user picks "all languages" (written while the app is closed, in the stored shape).
  inspectDatabase(userDataDir, (db) => {
    const row = db
      .prepare("SELECT value_json AS v FROM app_settings WHERE key = 'global'")
      .get() as {
      v: string;
    };
    const value = { ...JSON.parse(row.v), contentLanguages: { kind: 'all' } };
    delete value.preferredLanguages;
    db.prepare("UPDATE app_settings SET value_json = ? WHERE key = 'global'").run(
      JSON.stringify(value),
    );
    // The v4 file restored a MangaDex `['en']` override, which wins over the app choice:
    // let the source inherit "all" too.
    const provider = db
      .prepare("SELECT settings_json AS v FROM provider_settings WHERE provider_id = 'mangadex'")
      .get() as { v: string };
    const settings = { ...JSON.parse(provider.v), contentSelection: { kind: 'inherit' } };
    delete settings.preferredLanguages;
    // The restore keeps local keys outside its allowlist, so the canary is still here.
    expect(settings.sessionCookie).toBe(`${S20_CANARY}-provider`);
    db.prepare("UPDATE provider_settings SET settings_json = ? WHERE provider_id = 'mangadex'").run(
      JSON.stringify(settings),
    );
  });

  // Restart, offline: the restored title, its `und` chapter and its progress are there.
  const restarted = await launchPackaged(userDataDir);
  await restarted.page.goto('app://app/library');
  await expect(restarted.page.getByText('Legacy Manga').first()).toBeVisible({ timeout: 40_000 });
  await restarted.page.goto('app://app/manga/manga-legacy');
  await expect(restarted.page.getByRole('button', { name: /Chapter 1/ }).first()).toBeVisible({
    timeout: 30_000,
  });

  await restarted.page.goto('app://app/backup');
  // The hooks live on the document, so they go in after the navigation.
  const read = await captureNextBackupExport(restarted.page);
  await restarted.page.getByRole('button', { name: 'Create backup' }).last().click();
  const text = await read();
  await restarted.close();

  const doc = JSON.parse(text) as {
    schemaVersion: number;
    appSettings?: Record<string, unknown>;
    chapters: {
      id: string;
      language: string;
      releaseId: string | null;
      providerChapterId?: string;
    }[];
    chapterReadStates: { chapterId: string; progress: { readPercent: number } }[];
  };
  expect(doc.schemaVersion).toBe(5);
  expect(text).not.toContain(S20_CANARY);
  // Device-local settings stay on the device.
  expect(doc.appSettings).not.toHaveProperty('dnsResolver');
  expect(doc.appSettings).not.toHaveProperty('imageCacheLimitBytes');
  expect(doc.appSettings).toMatchObject({ contentLanguages: { kind: 'all' } });
  expect(doc.chapters.find((chapter) => chapter.id === 'chapter-legacy-1')).toMatchObject({
    language: 'und',
    releaseId: null,
    providerChapterId: 'remote-ch-1',
  });
  expect(
    doc.chapterReadStates.find((state) => state.chapterId === 'chapter-legacy-1')?.progress
      .readPercent,
  ).toBe(35);
});

/**
 * The shipped app, launched exactly as installed (the unmodified unzipped artifact). `logs`
 * collects its stdout and stderr; `ended()` describes how it exited (or null while it runs), so
 * a process the kernel killed cannot pass as "no port opened".
 */
interface ShippedLaunch {
  readonly child: ChildProcess;
  readonly logs: string[];
  ended(): string | null;
  close(): Promise<void>;
}

function launchShipped(extraArgs: string[] = []): ShippedLaunch {
  const child = spawn(
    join(packagedApp(), 'Contents/MacOS/MangaVerse'),
    [...extraArgs, `--user-data-dir=${profile()}`],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const logs: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));
  let ended: string | null = null;
  child.once('exit', (code, signal) => {
    ended = signal === null ? `exit code ${code}` : `signal ${signal}`;
  });
  const launch: ShippedLaunch = {
    child,
    logs,
    ended: () => ended,
    close: async () => {
      if (ended === null) child.kill('SIGKILL');
      await delay(500);
    },
  };
  cleanups.unshift(() => launch.close());
  return launch;
}

/**
 * Main's own last line of startup: `[updater] disabled` is logged after the data host, the
 * protocols, the IPC handlers and the window exist. Seeing it means the app got through
 * launch, which a process the kernel killed at exec never does.
 */
async function untilReady(launch: ShippedLaunch): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!launch.logs.join('').includes('[updater] disabled')) {
    const ended = launch.ended();
    // Fail at once, with its output, when the process is gone.
    if (ended !== null) {
      throw new Error(
        `The shipped app died before it was ready (${ended}):\n${launch.logs.join('')}`,
      );
    }
    if (Date.now() > deadline) {
      throw new Error(`The shipped app was not ready in 60s:\n${launch.logs.join('')}`);
    }
    await delay(250);
  }
}

function assertAlive(launch: ShippedLaunch, when: string): void {
  expect(launch.ended(), `the shipped app died ${when}\n${launch.logs.join('')}`).toBeNull();
}

test('the shipped app has a valid signature, including the fuse-edited framework', () => {
  const app = packagedApp();
  // Flipping fuses edits the Electron Framework binary; an unsigned build then has an invalid
  // signature and Apple Silicon kills the app at launch. scripts/after-sign.mjs re-signs it.
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
  execFileSync('codesign', [
    '--verify',
    '--strict',
    join(app, 'Contents/Frameworks/Electron Framework.framework'),
  ]);
});

test('the shipped app starts and stays running', async () => {
  const launch = launchShipped();
  await untilReady(launch);
  // Chromium's helper processes (GPU, renderer, utility) exist beside the main process.
  expect(processTree(launch.child.pid!).length).toBeGreaterThan(2);
  await delay(5_000);
  assertAlive(launch, 'during the first seconds');
});

test('the shipped app flips the hardening fuses and still runs with them', async () => {
  expect(readFuses(packagedApp())).toEqual({
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  });
  // The fuses are only meaningful if the app they were flipped in launches. This is the
  // unmodified artifact: if the flip invalidated its signature the kernel kills it here.
  const launch = launchShipped();
  await untilReady(launch);
  await delay(3_000);
  assertAlive(launch, 'with the fuses flipped');
});

test('a plain packaged launch opens no listening TCP port', async () => {
  const launch = launchShipped();
  await untilReady(launch);
  const samples: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    await delay(1_000);
    // A dead process lists no sockets either; it must be alive for every sample.
    assertAlive(launch, `before sample ${i + 1}`);
    samples.push(listeningSockets(processTree(launch.child.pid!)));
  }
  expect(samples.filter((sample) => sample !== '')).toEqual([]);
});

function processTree(rootPid: number): number[] {
  const parents = new Map<number, number[]>();
  for (const line of execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).split(
    '\n',
  )) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid !== undefined && pid > 0) parents.set(ppid!, [...(parents.get(ppid!) ?? []), pid]);
  }
  const pids = [rootPid];
  for (let i = 0; i < pids.length; i += 1) pids.push(...(parents.get(pids[i]!) ?? []));
  return pids;
}

function listeningSockets(pids: number[]): string {
  try {
    return execFileSync('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(',')], {
      encoding: 'utf8',
    }).trim();
  } catch (error) {
    const { status, stdout } = error as { status?: number; stdout?: string };
    if (status === 1) return (stdout ?? '').trim();
    throw error;
  }
}
