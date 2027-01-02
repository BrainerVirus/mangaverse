import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import {
  expect,
  test as base,
  type BrowserContext,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test';
import { broker, createInviteRateLimiter } from '../server/auth-broker.js';
import { answerList, routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

export const fixturesDir = fileURLToPath(
  new URL('../../../packages/extensions/src/mangadex/fixtures/', import.meta.url),
);

const MANGADEX_MANGA_ID = 'dc332d04-d3b0-413c-a767-70f5e451b031';
export const MANGADEX_APP_MANGA_ID = `dev-md-${MANGADEX_MANGA_ID}`;

function fixture(name: string): string {
  return readFileSync(`${fixturesDir}/${name}`, 'utf8');
}

export const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=',
  'base64',
);

/** A flat 8-bit grayscale PNG of any size, mid-gray by default; the recorded page fixtures are 1x1. */
export function grayscalePng(width: number, height: number, shade = 0x80): Buffer {
  const chunk = (type: string, data: Buffer) => {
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
  // Each row is a filter byte (0) and `width` pixels of one shade.
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width, shade)]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export interface ApiCalls {
  count: number;
}

/**
 * Reader controls start hidden (spec R8). Show them with a tap on the reading
 * surface before a spec clicks a chrome control; a no-op when already visible,
 * so a test may call it after every reload or navigation into the reader.
 */
export async function showReaderControls(page: Page): Promise<void> {
  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  if ((await toolbar.count()) === 0) {
    // An error alert can sit over the surface centre; tapping there would press
    // one of its buttons instead of toggling the chrome.
    if ((await page.getByRole('alert').count()) === 0) {
      const surface = page.getByTestId('reader-surface');
      const box = await surface.boundingBox();
      if (box !== null) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    // The reader's own toggle shortcut, and the fallback when a tap was skipped.
    if ((await toolbar.count()) === 0) await page.keyboard.press('h');
  }
  await expect(toolbar).toBeVisible();
}

/**
 * The reader's page counter, whichever surface renders it: the title metadata on
 * `md` up, the phone deck's count, or the quiet hidden-chrome count
 * (DESIGN.md §7.6). Exactly one exists at any width and chrome state, so a
 * locator may assert on the union.
 */
export function readerPageCounter(page: Page): Locator {
  return page
    .getByTestId('reader-page-number')
    .or(page.getByTestId('reader-phone-page-count'))
    .or(page.getByTestId('reader-hidden-page-count'));
}

/**
 * Closes the reader from visible chrome: the title pill on `md` and up, or the
 * phone deck's own exit (§7.6). Call
 * `showReaderControls` first.
 */
export async function closeReader(page: Page): Promise<void> {
  const pill = page.getByRole('button', { description: 'Closes the reader' });
  if (await pill.isVisible()) {
    await pill.click();
    return;
  }
  await page.getByRole('button', { name: 'Close reader', exact: true }).click();
}

/**
 * CI runners report few cores, which resolves the shell's cheap glass profile.
 * Tests that assert full glass must pin capable hardware before the app loads.
 */
/** Switches the app language through App Settings so catalogs reload in Spanish. */
export async function switchToSpanish(page: Page): Promise<void> {
  await page.goto('/settings/app');
  const locale = page.getByRole('combobox', { name: 'Language', exact: true });
  await expect(locale).toBeVisible({ timeout: 30_000 });
  await locale.click();
  // On a phone the list is a sheet that slides in: a click before it stands still scrolls it away.
  await settledBox(page.locator('[data-presentation]'));
  await page.getByRole('option', { name: 'Spanish' }).click();
  await expect(page.getByRole('combobox', { name: 'Idioma', exact: true })).toBeVisible();
}

export async function stubCapableHardware(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 8 });
    Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 8 });
  });
}

/** Serves recorded MangaDex fixtures for the API and the at-home image CDN. */
async function mockMangaDexApi(page: Page, calls?: ApiCalls) {
  await routeMangaDex(page, 'all', async (route, url) => {
    // Extras that no other flow waits for, so they are neither counted nor found.
    if (/\/(?:statistics\/manga|chapter)\?/.test(url)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ result: 'ok', statistics: {}, data: [] }),
      });
      return;
    }
    if (calls) calls.count += 1;
    let body: string;
    if (url.includes('/at-home/server/')) {
      body = fixture('at-home.json');
    } else if (/\/manga\/[^/?]+\/feed/.test(url)) {
      body = fixture('feed.json');
    } else if (/\/manga\/[^/?]+(\?|$)/.test(url)) {
      body = fixture('detail.json');
    } else {
      body = answerList(fixture('search.json'), url);
    }
    // WebKit (unlike Chromium) applies CORS to a Playwright-fulfilled cross-origin
    // response; a real API sends this header, so the fixture does too.
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body,
    });
  });
  await routeMangaDexImages(page, 'covers', async (route) => {
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'image/jpeg' },
      body: TINY_JPEG,
    });
  });
  await routeMangaDexImages(page, 'pages', async (route) => {
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'image/jpeg' },
      body: TINY_JPEG,
    });
  });
}

/**
 * Settings → App: makes the app content languages exactly `names` (display names such as
 * `Spanish`) through the field, in that order, which is the order the app shows them in. Adds
 * each name, drops every other one, and commits by leaving the field.
 */
export async function setAppContentLanguages(page: Page, names: readonly string[]): Promise<void> {
  await page.goto('/settings/app');
  const input = page.getByRole('combobox', { name: 'Add a language' });
  await expect(input).toBeVisible({ timeout: 30_000 });
  for (const name of names) {
    // Picking a language that is already on would turn it off.
    if (await page.getByRole('button', { name: `Remove ${name}`, exact: true }).isVisible()) {
      continue;
    }
    await input.click();
    await page.keyboard.type(name);
    await expect(page.getByRole('option', { name: new RegExp(name) }).first()).toBeVisible();
    await settledBox(page.locator('[data-presentation]'));
    await page
      .getByRole('option', { name: new RegExp(name) })
      .first()
      .click();
  }
  // An open popup makes the page inert; Escape closes it (and commits the draft).
  await page.keyboard.press('Escape');
  // Drop every other chip (a previous choice).
  // (The Sync section has its own "Remove local data" button; chips are "Remove <language>".)
  const removers = page.getByRole('button', { name: /^Remove (?!local data)/ });
  for (const label of await removers.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('aria-label') ?? node.textContent ?? ''),
  )) {
    if (!names.some((name) => label === `Remove ${name}`)) {
      await page.getByRole('button', { name: label, exact: true }).click();
    }
  }
  await page.getByRole('heading', { level: 1, name: 'App settings' }).click();
  await expect(page.getByRole('button', { name: `Remove ${names[0]}` })).toBeVisible();
  await waitForPingQuiet(page);
}

export async function clickContinue(page: Page) {
  const button = page.getByRole('button', { name: /^(Get started|Continue)$/ });
  await expect(button).toBeEnabled({ timeout: 20_000 });
  await button.click();
}

/**
 * Completes the required setup flow from the current step (no skip action) and lands on
 * /library through Ready's Open Library. Works from Welcome through Sources.
 */
export async function finishOnboarding(page: Page) {
  const progress = page.getByRole('progressbar', { name: 'Onboarding progress' });
  await expect(progress).toBeVisible({ timeout: 20_000 });
  const current = Number(await progress.getAttribute('aria-valuenow'));
  for (let step = current; step < 6; step += 1) {
    // As in advanceOnboarding: the suite reads in every language.
    if (step === 4) await page.getByRole('radio', { name: /All languages/ }).check();
    await clickContinue(page);
    await expect(progress).toHaveAttribute('aria-valuenow', String(step + 1));
  }
  const openLibrary = page.getByRole('button', { name: 'Open Library' });
  await expect(openLibrary).toBeEnabled({ timeout: 20_000 });
  await openLibrary.click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
}

/**
 * Opens the setup route on an already-signed-in session and waits until the
 * account gate has resolved to it. A direct load of a gated route paints the
 * loading surface (or, when signed out, the landing) until the session query
 * answers; polling for the step itself is the proof the gate is done, instead
 * of assuming a fixed number of ticks after `goto`.
 */
export async function openOnboarding(page: Page): Promise<void> {
  await page.goto('/onboarding', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('section[aria-label="Onboarding"]')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('button', { name: /^(Get started|Continue)$/ })).toBeEnabled({
    timeout: 20_000,
  });
}

async function advanceOnboarding(page: Page, languages: 'all' | 'setup-default' = 'all') {
  await openOnboarding(page);
  await clickContinue(page);
  await clickContinue(page);
  await clickContinue(page);
  // The suite reads in every language, as its title names expect; setup itself starts narrower (#896).
  if (languages === 'all') await page.getByRole('radio', { name: /All languages/ }).check();
  await clickContinue(page);
  await clickContinue(page);
}

export async function finishOnboardingQuick(
  page: Page,
  languages: 'all' | 'setup-default' = 'all',
) {
  await signInOnLanding(page);
  await advanceOnboarding(page, languages);
  await page.getByRole('button', { name: 'Open Library' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  // AppLayout switches from OnboardingLayout to AppShellLayout on route match commit, not URL change.
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 20_000 });
}

/**
 * Opens the command palette without racing hydration. React attaches the
 * window-level shortcut in an effect, so a key pressed during the initial load
 * is dropped; opening is idempotent for as long as we only press while the
 * dialog is closed. A palette that never opens still fails in this helper.
 */
export async function openCommandPalette(page: Page): Promise<Locator> {
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(async () => {
    if (!(await palette.isVisible())) {
      await page.keyboard.press('ControlOrMeta+k');
    }
    await expect(palette).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  return palette;
}

/** Opens the library Filters sheet and waits until it is on screen. */
export async function openLibraryFilters(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Filters/ }).click();
  await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible();
}

/** Closes the library Filters sheet with Escape and waits until it is gone. */
export async function closeLibraryFilters(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Filters' })).toHaveCount(0);
}

/**
 * Opens the category manager. With categories their row carries "Manage
 * categories"; with none it lives in the Filters sheet, which the manager replaces.
 */
export async function openCategoryManager(page: Page): Promise<void> {
  // Cards render only once the categories are loaded, so the row/sheet choice below is settled.
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: /^Filters/ })).toBeVisible();
  const manage = page.getByRole('button', { name: 'Manage categories' });
  if ((await manage.count()) === 0) await openLibraryFilters(page);
  await manage.click();
  await expect(page.getByRole('dialog', { name: /categories/i })).toBeVisible();
}

/** A page action (Select titles, Updates, Activity) from the end of the Filters sheet. */
export async function pressLibraryAction(page: Page, name: string): Promise<void> {
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
  await openLibraryFilters(page);
  await page
    .getByRole('dialog', { name: 'Filters' })
    .getByRole('button', { name, exact: true })
    .click();
}

export async function startLibrarySelection(page: Page): Promise<void> {
  await pressLibraryAction(page, 'Select titles');
  await expect(page.getByRole('region', { name: 'Bulk edit' })).toBeVisible();
}

/** Picks a layout in the Filters sheet and closes it. */
export async function setLibraryLayout(
  page: Page,
  layout: 'Grid' | 'List' | 'Compact',
): Promise<void> {
  await openLibraryFilters(page);
  const option = page.getByRole('radio', { name: layout, exact: true });
  await option.click();
  await expect(option).toHaveAttribute('aria-checked', 'true');
  await closeLibraryFilters(page);
}

/** Picks an order in the Filters sheet and closes it. */
export async function setLibrarySort(page: Page, label: string): Promise<void> {
  await openLibraryFilters(page);
  await page.getByRole('combobox', { name: 'Sort library' }).click();
  await page.getByRole('option', { name: label, exact: true }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await closeLibraryFilters(page);
}

/** Opens the search field under the title when it is closed, and returns it. */
export async function openLibrarySearch(page: Page): Promise<Locator> {
  const field = page.getByRole('searchbox', { name: 'Search library' });
  if (!(await field.isVisible())) {
    await page.getByRole('button', { name: 'Search library' }).click();
  }
  await expect(field).toBeVisible();
  return field;
}

/**
 * The library showing its grid with only the fixture title saved: a lone title is one card without
 * a grid, so this narrows by its name, which always shows the grid.
 */
export const ONE_TITLE_GRID = '/library?q=Kuro';

/**
 * Longer than an edit waits before a signed-in page sends it (2 s, or 5 s after the last
 * pass). A spec that changes something waits this long, so its idle watch starts after that
 * one send and still catches a second.
 */
export const EDIT_SENT_QUIET_MS = 7_000;

const PING_KEY = 'mangaverse.local-db.version';

export async function currentPing(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), PING_KEY);
}

/** Waits until a new committed snapshot ping appears, i.e. the write is durable. */
export async function waitForNewPing(page: Page, previousPing: string | null) {
  await page.waitForFunction(
    ({ key, previous }) => localStorage.getItem(key) !== previous,
    { key: PING_KEY, previous: previousPing },
    { timeout: 20_000 },
  );
}

/**
 * Waits until no snapshot ping has changed for `quietMs`. A stable ping is
 * stronger than "a ping happened": the reader's 750 ms progress debounce plus
 * the 400 ms coalesced flush both land inside the quiet window, so quiescence
 * means any pending progress write is already durable.
 */
export async function waitForPingQuiet(page: Page, quietMs = 1500) {
  // Arm a fresh window on every call: measuring from the last *observed* change
  // makes a second call return immediately, which once let the caller reload
  // before the 750 ms progress debounce had fired and the write never landed.
  await page.evaluate((key) => {
    const w = window as unknown as { __pingSeen?: string | null; __pingSince?: number };
    w.__pingSeen = localStorage.getItem(key);
    w.__pingSince = Date.now();
  }, PING_KEY);
  await page.waitForFunction(
    ({ key, quiet }) => {
      const w = window as unknown as { __pingSeen?: string | null; __pingSince?: number };
      const current = localStorage.getItem(key);
      if (w.__pingSeen !== current) {
        w.__pingSeen = current;
        w.__pingSince = Date.now();
        return false;
      }
      return Date.now() - (w.__pingSince ?? 0) > quiet;
    },
    { key: PING_KEY, quiet: quietMs },
    { timeout: 20_000 },
  );
}

interface BackupDocument {
  mangaIdentities: Array<Record<string, unknown>>;
  library: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

/** Adds the fixture title, exports a backup, and clones it into a library of `count` titles. */
export async function seedLibrary(page: Page, count: number): Promise<void> {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await expect(page.getByRole('heading', { name: 'Kuro no Shoukanshi' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible();
  await waitForPingQuiet(page);

  await page.goto('/backup');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create backup' }).last().click();
  const exported = JSON.parse(
    await readFile(await (await download).path(), 'utf8'),
  ) as BackupDocument;

  const baseManga = exported.mangaIdentities[0]!;
  const baseMapping = (baseManga['providerMappings'] as Array<Record<string, unknown>>)[0]!;
  const baseEntry = exported.library[0]!;

  for (let index = 0; index < count; index += 1) {
    const mangaId = `seed-manga-${index}`;
    const mappingId = `seed-map-${index}`;
    exported.mangaIdentities.push({
      ...baseManga,
      id: mangaId,
      canonicalTitle: `Seed Title ${String(index + 1).padStart(2, '0')}`,
      providerMappings: [{ ...baseMapping, id: mappingId, providerMangaId: `seed-${index}` }],
      defaultProviderMappingId: mappingId,
    });
    exported.library.push({ ...baseEntry, id: `seed-entry-${index}`, mangaId });
  }

  await page.locator('input[type="file"]').setInputFiles({
    name: 'seed-library.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  await expect(page.getByText('Valid backup')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Restore \d+ titles?$/ }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Restore \d+ titles?$/ })
    .click();
  await expect(page.getByText('Restore complete')).toBeVisible({ timeout: 30_000 });
}

/**
 * Reloads only once the snapshot write is durable: with `previousPing`, waits
 * for that write's commit ping; otherwise for the coalesced flush to go quiet.
 * Either way the session must then go quiet too: a write still in flight (for
 * example an earlier edit whose 300 ms debounce had not fired when `previousPing`
 * was read) would have its ping observed instead, and reloading on it would
 * discard the edit this call was meant to wait for. Quiescence after the ping
 * proves no write is pending at the moment the document is discarded.
 * The navigation waits for `domcontentloaded` (nothing asserts on subresources)
 * with a 15 s bound -- ~500x the idle reload, still far below the test budget,
 * so a stalled load under load fails fast instead of looking like a hang.
 * Reloading inside the flush window would drop the write: an IndexedDB
 * transaction opened from `pagehide` never commits once the document is
 * discarded.
 */
export async function reloadDurable(page: Page, previousPing?: string | null): Promise<void> {
  if (previousPing === undefined) {
    await waitForPingQuiet(page);
  } else {
    await waitForNewPing(page, previousPing);
    await waitForPingQuiet(page);
  }
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
}

/**
 * The suite's shared test: recorded MangaDex routes and provider-less
 * onboarding as fixtures, so specs only carry their own flow assertions.
 */
function disableBrowserDataHost(): void {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
}

function disableServiceWorker(): void {
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined });
}

/**
 * The account gate (owner decision 6d1280f9) keeps every web app route behind an
 * invited sign-in, so the shared onboarding fixtures sign in first. The build
 * compiles `SUPABASE_URL` at `http://supabase.e2e.test`
 * (playwright.production.config.ts), so the app's real invite form runs offline
 * against this fake host.
 */
export const E2E_ACCOUNT_EMAIL = 'reader@example.test';

const SUPABASE_HOST = 'supabase.e2e.test';
const SIGN_IN_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, apikey, content-type, accept-profile, content-profile',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

function signInJson(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    headers: { ...SIGN_IN_CORS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Serves the app's own email-code sign-in plus the empty sync pass that follows it. */
export async function mockSupabaseSignIn(page: Page): Promise<void> {
  // Persistent profiles and manually created mobile contexts bypass the
  // automatic fixture. Install the same broker before navigating either one.
  await ensureAuthBroker(page.context());
  await page.route(
    (url) => url.hostname === SUPABASE_HOST,
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: SIGN_IN_CORS });
      }
      if (path === '/auth/v1/otp') return signInJson(route, {});
      if (path === '/auth/v1/verify' || path === '/auth/v1/token') {
        return signInJson(route, {
          access_token: 'e2e-access',
          refresh_token: 'e2e-refresh',
          expires_in: 3600,
          user: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', email: E2E_ACCOUNT_EMAIL },
        });
      }
      if (path === '/rest/v1/accounts') return signInJson(route, [{ generation: 0 }]);
      // Asked only with a token that names a session, which the default one does not.
      if (path === '/rest/v1/rpc/session_state') {
        return signInJson(route, { status: 'active', cutover_enabled: true });
      }
      if (path === '/rest/v1/rpc/register_session') {
        const { p_device_id } = request.postDataJSON() as { readonly p_device_id: string };
        return signInJson(route, {
          session_ref: 'e2e-session',
          device_id: p_device_id,
          server_time: new Date().toISOString(),
        });
      }
      if (path === '/rest/v1/rpc/push') {
        return signInJson(route, {
          accepted: [],
          rejected: [],
          server_time: new Date().toISOString(),
        });
      }
      if (path === '/rest/v1/rpc/pull') {
        return signInJson(route, {
          cursor: 0,
          has_more: false,
          records: [],
          setting_fields: [],
        });
      }
      return signInJson(route, { message: 'unexpected' }, 404);
    },
  );
}

/**
 * Waits until the account gate has handed a resolved session on to an app route.
 * `/` is the only signed-out destination, so a signed-in visit that still shows
 * the landing is mid hand-off (session query, then the destination). Poll rather
 * than sample once: the hand-off is a client navigation under whatever load the
 * runner has.
 */
async function waitForGateHandOff(page: Page): Promise<void> {
  await expect(page.locator('[data-app-shell], [data-onboarding-shell]')).toBeVisible({
    timeout: 30_000,
  });
}

/**
 * Marks first-session sync and one-time sync setup prompts as already seen for the mock E2E
 * account so non-sync specs using `signInOnLanding` / `quickOnboarding` start on settled app
 * routes without the first-visit sync overlay or setup sheet intercepting unrelated interactions.
 */
async function markFirstSyncPromptsSettled(page: Page): Promise<void> {
  await page.evaluate(() => {
    const accountId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    window.localStorage.setItem(`mangaverse.first-sync-done.${accountId}`, '1');
    window.localStorage.setItem(`mangaverse.sync-prompt-seen.account-${accountId}`, '1');
    window.localStorage.setItem('mangaverse.sync-prompt-seen.desktop-device', '1');
  });
}

/**
 * Signs in through the real landing form against the fake host and waits until the
 * session is durable. `redirect` mirrors what the gate puts in the URL when it turns
 * a signed-out deep link away, so a spec can return to that path after signing in.
 */
export async function signInOnLanding(
  page: Page,
  redirect?: string,
  options?: { readonly expectUploadDialog?: boolean },
): Promise<void> {
  await mockSupabaseSignIn(page);
  const search =
    redirect === undefined
      ? '?signIn=true'
      : `?signIn=true&redirect=${encodeURIComponent(redirect)}`;
  await page.goto(`/${search}`);
  await markFirstSyncPromptsSettled(page);
  await page.getByLabel('Email').fill(E2E_ACCOUNT_EMAIL);
  await page.getByRole('button', { name: 'Email me a code', exact: true }).click();
  // Filling the last slot commits the full code, which submits and auto-completes on empty web devices.
  await page.getByLabel('One-time code').fill('123456');
  if (options?.expectUploadDialog === true) {
    const preview = page.getByRole('dialog', { name: /Upload this device’s library/ });
    await expect(preview).toBeVisible({ timeout: 20_000 });
    await expect(preview.getByRole('button', { name: 'Keep local only' })).toHaveCount(0);
    await preview.getByRole('button', { name: 'Upload library', exact: true }).click();
    await expect(preview).toBeHidden({ timeout: 20_000 });
  }
  // The session row must be durable before the fixture walks to setup (and later
  // reloads), exactly like any other local write in this suite. The hand-off wait
  // is the observable proof the gate accepted that session: without it a caller
  // that navigates immediately can outrun the gate's own navigation and land on
  // the loading surface.
  await waitForGateHandOff(page);
  await waitForPingQuiet(page);
}

const routedContexts = new WeakSet<BrowserContext>();

/**
 * Settles a close/drain raced promise without letting its failure (or its
 * never-settling) stall test teardown. A hung browser/context close must
 * degrade to a leaked process the worker exit reaps, not a shard that burns
 * its whole job budget with no result.
 */
export async function closeWithTimeout(
  promise: Promise<unknown>,
  timeoutMs = 10_000,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    promise.then(
      () => {},
      () => {},
    ),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

const isTargetClosedError = (error: unknown): boolean =>
  error instanceof Error && /target (page|closed)|has been closed/i.test(error.message);

/** Real broker, synthetic upstream. Manually launched contexts need this too. */
export async function routeAuthBroker(context: BrowserContext, fetchImpl: typeof fetch) {
  const inviteRateLimiter = createInviteRateLimiter();
  // A manual context can start closing between protocol reads. Those reads
  // then fail with target-closed errors, and the context reads as closed.
  // Either way the intercepted request must still be settled (abort here):
  // returning from the handler without fulfill/abort/fallback leaves
  // Playwright's handled-promise pending forever, and every later
  // `unrouteAll({ behavior: 'wait' })` drain hangs on that invocation.
  // Live (non-teardown) errors still throw so the test fails on them.
  const settleAborted = async (route: Route) => {
    await route.abort('failed').catch(() => {});
  };
  const onTeardownError = async (route: Route, error: unknown): Promise<boolean> => {
    if (!context.isClosed() && !isTargetClosedError(error)) return false;
    await settleAborted(route);
    return true;
  };
  await context.route('**/api/auth/*', async (route) => {
    if (context.isClosed()) {
      await settleAborted(route);
      return;
    }
    const original = route.request();
    let requestHeaders: Record<string, string>;
    try {
      requestHeaders = await original.allHeaders();
    } catch (error) {
      if (await onTeardownError(route, error)) return;
      throw error;
    }
    if (context.isClosed()) {
      await settleAborted(route);
      return;
    }
    const request = new Request(original.url(), {
      method: original.method(),
      headers: requestHeaders,
      body: original.postData(),
    });
    const url = new URL(request.url);
    // WebKit rejects Secure cookies on HTTP loopback. Adapt only cookies;
    // the broker must check the actual Origin sent by the app.
    const webkitLoopback =
      context.browser()?.browserType().name() === 'webkit' &&
      url.protocol === 'http:' &&
      url.hostname === '127.0.0.1' &&
      new URL(original.frame().url()).origin === url.origin &&
      request.headers.get('sec-fetch-site') === 'same-origin' &&
      request.headers.get('sec-fetch-mode') === 'same-origin';
    if (webkitLoopback) {
      // WebKit's intercepted request also omits Cookie from allHeaders().
      let stored;
      try {
        stored = await context.cookies(request.url);
      } catch (error) {
        if (await onTeardownError(route, error)) return;
        throw error;
      }
      if (context.isClosed()) {
        await settleAborted(route);
        return;
      }
      const cookies = stored
        .filter(({ name }) => name.startsWith('test-mv-'))
        .map(({ name, value }) => `${name.replace(/^test-mv-/, '__Host-mv-')}=${value}`);
      if (cookies.length) request.headers.set('cookie', cookies.join('; '));
    }
    let reply: Response;
    try {
      reply = await broker(
        request,
        {
          url: 'http://supabase.e2e.test',
          anonKey: 'fixture',
          fetchImpl,
        },
        { inviteRateLimiter },
      );
    } catch (error) {
      if (await onTeardownError(route, error)) return;
      throw error;
    }
    const headers = Object.fromEntries(reply.headers);
    if (reply.headers.has('set-cookie'))
      headers['set-cookie'] = reply.headers.getSetCookie().join('\n');
    if (webkitLoopback && headers['set-cookie'])
      headers['set-cookie'] = headers['set-cookie']
        .replaceAll('__Host-mv-', 'test-mv-')
        .replaceAll('; Secure;', ';');
    try {
      await route.fulfill({ status: reply.status, headers, body: await reply.text() });
    } catch (error) {
      if (await onTeardownError(route, error)) return;
      throw error;
    }
  });
  routedContexts.add(context);
}

const brokerInstalls = new WeakMap<BrowserContext, Promise<void>>();

async function ensureAuthBroker(context: BrowserContext) {
  if (routedContexts.has(context)) return;
  // One in-flight install per context: the auto fixture and the sign-in
  // helper can both ask before the first registration lands, and a context
  // that closes mid-install must not surface a target-closed failure.
  let install = brokerInstalls.get(context);
  if (install === undefined) {
    install = (async () => {
      try {
        await routeAuthBroker(context, async (url, init) => {
          if (String(url).includes('/rest/v1/accounts')) return Response.json([{ generation: 0 }]);
          const body = JSON.parse(String(init?.body ?? '{}'));
          if (body.token && body.token !== '123456') return Response.json({}, { status: 401 });
          return Response.json({
            access_token: 'e2e-access',
            refresh_token: 'fixture-cookie',
            expires_in: 3600,
            user: {
              id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
              email: body.email ?? E2E_ACCOUNT_EMAIL,
            },
          });
        });
      } catch (error) {
        brokerInstalls.delete(context);
        if (!context.isClosed() && !isTargetClosedError(error)) throw error;
      }
    })();
    brokerInstalls.set(context, install);
  }
  await install;
}

export const test = base.extend<{
  authBroker: void;
  /** Recorded MangaDex responses plus the count of API calls they served. */
  mockMangaDex: ApiCalls;
  /** Completes onboarding without a provider and lands on /library. */
  quickOnboarding: void;
  /** Quick onboarding plus a durable-write checkpoint and reload. */
  durableOnboarding: void;
  /**
   * Forces the pre-W8 local sql.js + IndexedDB path and keeps the service worker out of
   * the way. Several specs simulate IndexedDB/wasm failures or intercept hashed assets,
   * which only behave as the specs assume without the Worker host/SW. Sync is not a reason:
   * since #459 the db-first sync procedures run in the Worker host too, so a host handle
   * reports `available: true` (packages/db/src/repositories/sync.ts, ADR 0003).
   */
  localHandle: boolean;
  /** Quick onboarding on the forced local path. */
  localQuickOnboarding: void;
  /** Keeps the service worker from controlling the page. */
  noServiceWorker: boolean;
  /** Quick onboarding without a controlling service worker. */
  noServiceWorkerOnboarding: void;
}>({
  authBroker: [
    async ({ context }, use) => {
      await ensureAuthBroker(context);
      await use();
    },
    { auto: true },
  ],
  mockMangaDex: async ({ page }, use) => {
    const calls: ApiCalls = { count: 0 };
    await mockMangaDexApi(page, calls);
    await use(calls);
  },
  localHandle: async ({ page }, use) => {
    await page.addInitScript(disableBrowserDataHost);
    await page.addInitScript(disableServiceWorker);
    await use(true);
  },
  localQuickOnboarding: async ({ page, localHandle }, use) => {
    await finishOnboardingQuick(page);
    await use();
  },
  noServiceWorker: async ({ page }, use) => {
    await page.addInitScript(disableServiceWorker);
    await use(true);
  },
  noServiceWorkerOnboarding: async ({ page, noServiceWorker }, use) => {
    await finishOnboardingQuick(page);
    await use();
  },
  quickOnboarding: async ({ page }, use) => {
    await finishOnboardingQuick(page);
    await use();
  },
  durableOnboarding: async ({ page }, use) => {
    await signInOnLanding(page);
    await advanceOnboarding(page);
    const pingBefore = await currentPing(page);
    await page.getByRole('button', { name: 'Open Library' }).click();
    await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
    // Durability checkpoint: finish-state must be committed before reloading.
    await reloadDurable(page, pingBefore);
    await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
    await use();
  },
});

/**
 * The element's box once it has stopped moving. Chrome that slides in (the reader controls) is
 * still travelling when it first becomes visible, and a pointer aimed at the mid-flight position
 * misses a small target such as the 8px page rail once it settles.
 */
export async function settledBox(locator: Locator) {
  let previous = '';
  await expect
    .poll(
      async () => {
        const current = JSON.stringify(await locator.boundingBox());
        const settled = current === previous;
        previous = current;
        return settled;
      },
      { intervals: [120, 120, 120], timeout: 10_000 },
    )
    .toBe(true);
  return (await locator.boundingBox())!;
}

/**
 * S15 cutover: an unsigned provider installed from a manifest URL starts held
 * (no provider calls). A spec that then uses it chooses Keep through the same
 * provider-detail action a user takes; the hold itself is product behavior.
 */
export async function keepUnsignedProvider(page: Page, providerId: string): Promise<void> {
  await page.goto(`/extensions/${providerId}`);
  const notice = page.getByTestId('provider-trust-notice');
  await expect(notice).toContainText('Unsigned shop on hold', { timeout: 20_000 });
  await notice.getByRole('button', { name: 'Keep as is' }).click();
  await expect(notice).toContainText('Kept as unverified', { timeout: 20_000 });
}

/** Forgets the Discover and search results kept on the device, so the next load starts empty. */
export function forgetSavedResults(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase('mangaverse-saved-results');
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error ?? new Error('delete'));
      }),
  );
}

/** Opens Settings without a reload: from the sidebar, or from the phone's More menu. */
export async function goToSettings(page: Page): Promise<void> {
  const more = page.getByRole('button', { name: 'Open navigation menu' });
  const link = page.getByRole('link', { name: 'Settings', exact: true }).first();
  // After onboarding or a reload the URL can move before the shell mounts; wait for whichever
  // navigation control belongs to this viewport before branching.
  await expect(more.or(link).first()).toBeVisible({ timeout: 20_000 });
  if (await more.isVisible()) {
    await more.click();
    await page
      .getByRole('dialog', { name: 'More' })
      .getByRole('link', { name: 'Settings', exact: true })
      .click();
  } else {
    await link.click();
  }
  await expect(page).toHaveURL(/\/settings$/);
}
