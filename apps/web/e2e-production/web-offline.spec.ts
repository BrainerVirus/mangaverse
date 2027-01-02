import { devices, expect, type Page, type TestInfo } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  clickContinue,
  openOnboarding,
  readerPageCounter,
  signInOnLanding,
  waitForPingQuiet,
  test,
} from './helpers.js';

test.describe.configure({ timeout: 180_000 });
test.use({ ...devices['Pixel 7'], reducedMotion: 'reduce' });

const CHAPTER_BUTTON = /Chapter 1 · The Summoner/;

/** Chapter 1's row in the detail chapter list. */
function chapterRow(page: Page) {
  return page.locator('ol[aria-label="Chapters"] > li').filter({ hasText: CHAPTER_BUTTON });
}
const PAINT_KEY = 'mangaverse.theme.paint';
const DEFAULT_CANVAS = { dark: false, background: '#f7f4ed', foreground: '#121010' };

interface StartupFrame {
  at: number;
  dark: boolean;
  background: string;
  foreground: string;
  bodyBackground: string;
  /**
   * The app surface on screen when the frame was sampled. `loading` is the account
   * gate's server paint for a signed-out deep link; the shell and welcome surfaces
   * only exist once the gate has a signed-in session.
   */
  surface: 'shell' | 'welcome' | 'loading' | null;
  width: number;
  x: number;
}

declare global {
  interface Window {
    startupFrames: StartupFrame[];
    stopStartupFrames: boolean;
  }
}

/** Installed before the parser runs: sample the canvas and surface before each render. */
async function watchStartup(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.startupFrames = [];
    function sample() {
      if (window.stopStartupFrames) return;
      const root = document.querySelector('html');
      const body = document.querySelector('body');
      const shell = document.querySelector('[data-app-shell]');
      const welcome = document.querySelector('#onboarding-step-welcome');
      const loading = document.querySelector('output[aria-label="Loading page"]');
      const rect = (welcome ?? shell ?? loading)?.getBoundingClientRect();
      if (root) {
        const style = getComputedStyle(root);
        window.startupFrames.push({
          at: performance.now(),
          dark: root.classList.contains('dark'),
          background: style.getPropertyValue('--background').trim(),
          foreground: style.getPropertyValue('--foreground').trim(),
          bodyBackground: body ? getComputedStyle(body).backgroundColor : '',
          surface: welcome ? 'welcome' : shell ? 'shell' : loading ? 'loading' : null,
          width: rect?.width ?? 0,
          x: rect?.x ?? 0,
        });
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
}

async function expectPaintedCanvas(
  page: Page,
  canvas: Pick<StartupFrame, 'dark' | 'background' | 'foreground'>,
  testInfo: TestInfo,
) {
  const capture = await captureStartup(page);
  await testInfo.attach('startup-frames', {
    body: JSON.stringify(capture, null, 2),
    contentType: 'application/json',
  });
  const bodyBackground = await page.evaluate((background) => {
    const color = document.createElement('span');
    color.style.backgroundColor = background;
    document.body.append(color);
    const computed = getComputedStyle(color).backgroundColor;
    color.remove();
    return computed;
  }, canvas.background);
  expect(capture.painted[0]?.surface).not.toBeNull();
  expect(capture.painted[0]).toBeDefined();
  for (const frame of capture.painted) expect(frame).toMatchObject({ ...canvas, bodyBackground });
  return capture.painted;
}

async function captureStartup(page: Page) {
  // `first-contentful-paint` never fires on the account gate's signed-out loading
  // surface: the server paint is a bare, contentless output. Gate the capture on
  // `first-paint` instead, so the saved canvas is still proven from the document's
  // very first paint.
  await page.waitForFunction(() => performance.getEntriesByName('first-paint', 'paint').length > 0);
  return page.evaluate(() => {
    window.stopStartupFrames = true;
    const firstPaint = performance.getEntriesByName('first-paint', 'paint')[0]!.startTime;
    const frames = window.startupFrames;
    const firstIndex = frames.findLastIndex((frame) => frame.at <= firstPaint);
    return { firstPaint, frames, painted: firstIndex < 0 ? [] : frames.slice(firstIndex) };
  });
}

const SAVED_CANVASES = [
  {
    label: 'light',
    raw: 'light|#fff5f7|#3b1f2b',
    dark: false,
    background: '#fff5f7',
    foreground: '#3b1f2b',
  },
  {
    label: 'dark',
    raw: 'dark|#17152b|#f5f5f5',
    dark: true,
    background: '#17152b',
    foreground: '#f5f5f5',
  },
  {
    label: 'custom',
    raw: 'dark|oklch(0.3 0.06 260)|oklch(0.9 0.01 260)',
    dark: true,
    background: 'oklch(0.3 0.06 260)',
    foreground: 'oklch(0.9 0.01 260)',
  },
] as const;

for (const { label, raw, ...canvas } of SAVED_CANVASES) {
  test(`Given a saved ${label} snapshot, When the mobile document paints, Then every painted frame uses that canvas`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript(
      ({ key, snapshot }) => {
        localStorage.setItem(key, snapshot);
      },
      { key: PAINT_KEY, snapshot: raw },
    );
    await watchStartup(page);
    // Remove the hydration boundary: only the real document head can
    // read this seeded snapshot, not a later React/SQLite theme effect.
    await page.route('**/assets/*.js', (route) => route.abort());
    // The account gate (owner decision 6d1280f9) hands a signed-out deep link to
    // the landing, so with hydration blocked the document paints the gate's
    // loading surface instead of the welcome. The saved snapshot must still be
    // the canvas on that very first paint.
    await page.goto('/library', { waitUntil: 'commit' });
    const frames = await expectPaintedCanvas(page, canvas, testInfo);
    expect(frames[0]?.surface).toBe('loading');
  });
}

for (const storage of ['empty', 'corrupt', 'blocked'] as const) {
  test(`Given ${storage} paint storage, When the gate hydrates, Then it keeps the default canvas`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript(
      ({ key, condition }) => {
        if (condition === 'corrupt') localStorage.setItem(key, 'dark|not-a-color|#fff');
        if (condition === 'blocked') {
          // Deny localStorage I/O but leave the browser capability visible.
          for (const method of ['getItem', 'setItem', 'removeItem']) {
            Object.defineProperty(Storage.prototype, method, {
              value: () => {
                throw new DOMException('Storage denied', 'SecurityError');
              },
            });
          }
        }
      },
      { key: PAINT_KEY, condition: storage },
    );
    await watchStartup(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/library');
    // Under the account gate (owner decision 6d1280f9) a signed-out deep link is
    // handed to the landing, the only signed-out destination. The redirect's URL
    // is a real router transition, so it proves the client mounted without a sleep.
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === '/' &&
        url.searchParams.get('signIn') === 'true' &&
        url.searchParams.get('redirect') === '/library',
      { timeout: 30_000 },
    );
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your manga shelf, everywhere you read.' }),
    ).toBeVisible({
      timeout: 30_000,
    });
    await expectPaintedCanvas(page, DEFAULT_CANVAS, testInfo);
    expect(errors).toEqual([]);
  });
}

/** Waits until a production service worker exists and controls this page. */
async function waitForControlledShell(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (await page.evaluate(() => navigator.serviceWorker.controller !== null)) return;
    await page.reload({ waitUntil: 'domcontentloaded' });
  }
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 20_000,
    })
    .toBe(true);
}

/** Loads once online so the shell, its assets and the current route are cached. */
async function warmShell(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await waitForControlledShell(page);
}

test('Given the app loaded once, When it reloads offline, Then the shell and library open', async ({
  page,
  context,
  durableOnboarding,
}, testInfo) => {
  await page.goto('/library');
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await waitForControlledShell(page);
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await expect(nav).toBeVisible({ timeout: 20_000 });

  // The database must be the Worker host, not the fallback, on this browser.
  await expect
    .poll(
      () =>
        page.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 20_000 },
    )
    .toBe('owner');

  await watchStartup(page);
  const shell = page.locator('[data-app-shell]');
  const onlineBox = await shell.boundingBox();
  expect(onlineBox).not.toBeNull();
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);

  // Served from the service worker, hydrated from OPFS: the library shell still opens.
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await expect(nav).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(
      () =>
        page.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 20_000 },
    )
    .toBe('owner');
  const frames = await expectPaintedCanvas(page, DEFAULT_CANVAS, testInfo);
  // The gate paints its loading surface until the session query answers from the
  // offline database, so the shell frame may follow the first paint. It must still
  // be the shell the online load laid out, with the default canvas throughout.
  const shellFrame = frames.find((frame) => frame.surface === 'shell');
  expect(shellFrame).toMatchObject({ width: onlineBox?.width, x: onlineBox?.x });

  await context.setOffline(false);
});

test('Given a downloaded chapter, When it is reopened offline after a reload, Then every page renders', async ({
  page,
  context,
  durableOnboarding,
  mockMangaDex,
}) => {
  // Warm the default shell route as well as the explicitly opened manga/reader.
  await warmShell(page, '/library');
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await warmShell(page, `/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: CHAPTER_BUTTON });
  await expect(chapter).toBeVisible({ timeout: 30_000 });

  // Download chapter 1 from its row; once complete, the row says Offline.
  await chapterRow(page).getByRole('button', { name: 'Download chapter 1', exact: true }).click();
  await expect(chapterRow(page).getByText('Offline', { exact: true })).toBeVisible({
    timeout: 120_000,
  });
  await waitForPingQuiet(page);

  // Pages live as OPFS files, not blobs in the database.
  const opfsPages = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle('mangaverse-blobs');
    let count = 0;
    for await (const { name } of directory.values()) {
      if (name.startsWith('blob-')) count += 1;
    }
    return count;
  });
  expect(opfsPages).toBeGreaterThan(0);

  // Open once online: the shell caches the reader route's hashed chunk so the offline
  // reload can load it. A route never visited has no cached chunk.
  await chapter.click({ force: true });
  await expect(readerPageCounter(page)).toHaveText('1 / 37', { timeout: 30_000 });
  const readerUrl = page.url();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(readerPageCounter(page)).toHaveText('1 / 37', { timeout: 30_000 });

  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);

  await expect(page).toHaveURL(readerUrl);
  await expect(readerPageCounter(page)).toHaveText('1 / 37', { timeout: 30_000 });
  const image = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(async () => image.evaluate((img: HTMLImageElement) => img.naturalWidth > 0), {
      timeout: 20_000,
    })
    .toBe(true);

  await context.setOffline(false);
});

test('Given two tabs, When the owning tab closes, Then the other takes over with data intact', async ({
  page,
  context,
  quickOnboarding,
}) => {
  await page.goto('/settings/app');
  const switchA = page.getByRole('switch', { name: 'Explicit content' });
  await expect(switchA).toBeVisible({ timeout: 20_000 });
  expect(
    await page.evaluate(
      () => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost,
    ),
  ).toBe('owner');
  await switchA.click();
  await expect(switchA).toHaveAttribute('aria-checked', 'true');
  await waitForPingQuiet(page);

  const tabB = await context.newPage();
  await tabB.goto('/settings/app');
  const switchB = tabB.getByRole('switch', { name: 'Explicit content' });
  await expect(switchB).toBeVisible({ timeout: 20_000 });
  await expect(switchB).toHaveAttribute('aria-checked', 'true');
  expect(
    await tabB.evaluate(
      () => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost,
    ),
  ).toBe('relay');

  // Closing the owner releases the Web Lock; the relay starts its own Worker on the same OPFS file.
  await page.close();
  await expect
    .poll(
      () =>
        tabB.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 30_000 },
    )
    .toBe('owner');

  // The adopted database still holds the owner's write, and the new owner can write too.
  await expect(switchB).toHaveAttribute('aria-checked', 'true');
  const pingBefore = await tabB.evaluate(() => localStorage.getItem('mangaverse.local-db.version'));
  await switchB.click();
  await expect(switchB).toHaveAttribute('aria-checked', 'false');
  await tabB.waitForFunction(
    (previous) => localStorage.getItem('mangaverse.local-db.version') !== previous,
    pingBefore,
    { timeout: 20_000 },
  );
  await tabB.reload({ waitUntil: 'domcontentloaded' });
  await expect(tabB.getByRole('switch', { name: 'Explicit content' })).toHaveAttribute(
    'aria-checked',
    'false',
    { timeout: 20_000 },
  );
});

test('Given a new shell version, When dismissed or accepted from the shell, Then it parks or reloads just once', async ({
  page,
  context,
  durableOnboarding,
  mockMangaDex,
}, testInfo) => {
  await warmShell(page, `/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: CHAPTER_BUTTON }).click({ force: true });
  await expect(readerPageCounter(page)).toHaveText('1 / 37');

  const shell = await context.newPage();
  await warmShell(shell, '/library');
  await expect(shell.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  // A different worker script URL under the same registration scope triggers an update.
  await shell.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js?update=e2e', { scope: '/' });
  });

  const banner = shell.getByText('A new version is ready');
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('A new version is ready')).toHaveCount(0);
  // The card stands at the bottom, so the shadow under the top edge stays.
  expect(
    await shell.evaluate(
      () => getComputedStyle(document.querySelector('main')!, '::before').display,
    ),
  ).not.toBe('none');

  const expectedWorker = new URL('/sw.js?update=e2e', shell.url()).href;
  const workerState = () =>
    shell.evaluate(async () => ({
      current: navigator.serviceWorker.controller?.scriptURL,
      waiting: (await navigator.serviceWorker.getRegistration())?.waiting?.scriptURL,
    }));
  const original = await workerState();
  expect(original.waiting).toBe(expectedWorker);
  expect(original.current).not.toBe(expectedWorker);

  const deferred = await shell.evaluate(async () => {
    const worker = (await navigator.serviceWorker.getRegistration())?.waiting;
    if (!worker) throw new Error('Expected a waiting update');
    const channel = new MessageChannel();
    const reply = new Promise((resolve) => {
      channel.port1.onmessage = (event) => {
        channel.port1.close();
        resolve(event.data.type);
      };
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve('ACTIVATED'), {
        once: true,
      });
    });
    worker.postMessage({ type: 'SKIP_WAITING' }, [channel.port2]);
    return reply;
  });
  expect(deferred).toBe('UPDATE_DEFERRED');
  expect(await workerState()).toEqual(original);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(
    original.current,
  );
  await expect(readerPageCounter(page)).toHaveText('1 / 37');
  await page.close();

  let navigations = 0;
  shell.on('framenavigated', (frame) => {
    if (frame === shell.mainFrame()) navigations += 1;
  });
  await shell.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(banner).toBeHidden();
  expect(await workerState()).toEqual(original);
  expect(navigations).toBe(0);

  // The old worker is still loading a file for this page as it goes, and later one for the page
  // that accepts. A worker that is busy is never replaced, so neither may hold the update (#870).
  const held = Promise.withResolvers<void>();
  let holding = 0;
  await context.route('**/held-*.js', async (route) => {
    holding += 1;
    await held.promise;
    await route.abort().catch(() => {});
  });
  const load = (path: string) =>
    shell.evaluate((url) => void fetch(url).catch(() => undefined), path);
  await load('/held-gone.js');
  await expect.poll(() => holding).toBe(1);

  // Relaunch to offer the still-waiting worker again.
  await shell.reload();
  await expect(banner).toBeVisible({ timeout: 30_000 });
  expect(await workerState()).toEqual(original);
  navigations = 0;
  await watchStartup(shell);
  await load('/held-own.js');
  await expect.poll(() => holding).toBe(2);

  await shell.getByRole('button', { name: 'Update now' }).click();
  await expect.poll(() => navigations, { timeout: 15_000 }).toBe(1);
  held.resolve();
  await expect(shell.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  expect((await workerState()).current).toBe(expectedWorker);
  // The reload under the new worker starts from the gate's loading surface while
  // the restored session answers, then paints the shell; one navigation means the
  // update reloaded exactly once, with the default canvas across both surfaces.
  const frames = await expectPaintedCanvas(shell, DEFAULT_CANVAS, testInfo);
  expect(frames.some((frame) => frame.surface === 'shell')).toBe(true);
  expect(navigations).toBe(1);
});

test('Given an iPhone that is not installed, When the app opens signed in, Then it explains the storage limit', async ({
  browser,
}, testInfo) => {
  const iphone = await browser.newContext({
    // A context made from the browser fixture does not inherit the project baseURL.
    baseURL: String(testInfo.project.use.baseURL),
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const page = await iphone.newPage();
  // The account gate (owner decision 6d1280f9) serves the app shell only to a
  // signed-in session, and the storage guidance lives in that shell: sign in and
  // finish setup on this iPhone profile, then assert the limit it explains.
  await signInOnLanding(page);
  await openOnboarding(page);
  for (let step = 0; step < 5; step += 1) await clickContinue(page);
  await page.getByRole('button', { name: 'Open Library' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });

  await expect(page.getByText('Add MangaVerse to your Home Screen')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/after 7 days without a visit\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Not now' })).toBeVisible();

  await iphone.close();
});

test('Given a browser without OPFS, When two tabs open, Then both use the IndexedDB fallback', async ({
  browser,
}, testInfo) => {
  // A context made from the browser fixture does not inherit the project baseURL.
  const context = await browser.newContext({ baseURL: String(testInfo.project.use.baseURL) });
  // `navigator.storage.getDirectory` is what the pre-lock probe writes through. Removing
  // it makes every tab take the fallback without taking the Web Lock.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: async () => ({}),
        persisted: async () => false,
        persist: async () => false,
      },
    });
  });
  const tabA = await context.newPage();
  // Missing OPFS is a storage fact, not an account: the gate still needs a
  // signed-in session, so this profile signs in first and walks the same four
  // setup steps on the IndexedDB fallback.
  await signInOnLanding(tabA);
  await openOnboarding(tabA);
  for (let step = 0; step < 5; step += 1) await clickContinue(tabA);
  await tabA.getByRole('button', { name: 'Open Library' }).click();
  await expect(tabA).toHaveURL(/\/library/, { timeout: 20_000 });
  await expect
    .poll(
      () =>
        tabA.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 20_000 },
    )
    .toBeUndefined();

  // The second tab must make the same decision and still see the finished onboarding.
  const tabB = await context.newPage();
  await tabB.goto('/library');
  await expect(tabB).toHaveURL(/\/library/, { timeout: 20_000 });
  await expect
    .poll(
      () =>
        tabB.evaluate(() => (globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost),
      { timeout: 20_000 },
    )
    .toBeUndefined();

  await context.close();
});
