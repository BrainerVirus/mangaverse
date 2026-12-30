import { expect, type Page } from '@playwright/test';

import { finishOnboarding, MANGADEX_APP_MANGA_ID, signInOnLanding, test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
});

interface Manifest {
  id: string;
  start_url: string;
  scope: string;
  display: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
}

/** Width, height and colour type (2 = opaque RGB) from a PNG header. */
function pngHeader(bytes: Buffer): { size: string; opaque: boolean } {
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  return { size: `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, opaque: bytes[25] === 2 };
}

const themeColor = (page: Page) =>
  page.locator('meta[name="theme-color"]').first().getAttribute('content');

test('Given the served app, When a browser checks installability, Then the manifest, icons and head tags are complete', async ({
  page,
  request,
}) => {
  const response = await request.get('/manifest.webmanifest');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/manifest+json');
  const manifest = (await response.json()) as Manifest;
  expect(manifest).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone' });

  for (const icon of manifest.icons.filter(({ type }) => type === 'image/png')) {
    const { size, opaque } = pngHeader(await (await request.get(icon.src)).body());
    expect(size, icon.src).toBe(icon.sizes);
    expect(opaque, icon.src).toBe(icon.purpose === 'maskable');
  }
  expect(pngHeader(await (await request.get('/apple-touch-icon.png')).body())).toEqual({
    size: '180x180',
    opaque: true,
  });

  // A Home Screen install starts from whichever route the reader was on.
  await page.goto('/library');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  for (const [name, content] of [
    ['mobile-web-app-capable', 'yes'],
    ['apple-mobile-web-app-capable', 'yes'],
    ['apple-mobile-web-app-status-bar-style', 'default'],
    ['apple-mobile-web-app-title', 'MangaVerse'],
  ] as const) {
    await expect(page.locator(`meta[name="${name}"]`)).toHaveAttribute('content', content);
  }

  const cdp = await page.context().newCDPSession(page);
  const parsed = await cdp.send('Page.getAppManifest');
  expect(parsed.errors).toEqual([]);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  // Playwright contexts are incognito, which Chromium always reports.
  expect(installabilityErrors.map(({ errorId }) => errorId)).toEqual(
    installabilityErrors.map(() => 'in-incognito'),
  );
});

test('Given an installed app, When the reader moves between routes and goes offline, Then it stays in one window with the theme colour, safe area and cached install files', async ({
  page,
  context,
  mockMangaDex,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 34 } });

  await signInOnLanding(page);
  await page.getByRole('button', { name: 'Get started', exact: true }).click();
  await page.getByRole('radio', { name: 'Dark' }).click();
  await finishOnboarding(page);
  await expect(page).toHaveURL(/\/library$/);

  const canvas = () =>
    page.evaluate(() => document.documentElement.style.getPropertyValue('--background').trim());
  await expect.poll(() => themeColor(page)).toBe(await canvas());
  expect(await themeColor(page)).not.toBe('#fff6e5');

  // The tab bar's row stays above the home indicator.
  const nav = page.getByRole('navigation', { name: 'Primary' });
  const link = await nav.getByRole('link').first().boundingBox();
  expect(link!.y + link!.height).toBeLessThanOrEqual(844 - 34);

  // A client-side marker survives only when no document load or new window happens.
  await page.evaluate(() => Object.assign(window, { sameDocument: true }));
  await nav.getByRole('link', { name: 'Discover' }).click();
  await expect(page).toHaveURL(/\/discover/);
  await nav.getByRole('link', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search/);
  expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true);
  expect(context.pages()).toHaveLength(1);

  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const colors = page.locator('meta[name="theme-color"]');
  await expect(colors).toHaveCount(2);
  const appColor = await themeColor(page);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click({ force: true });
  await expect(page).toHaveURL(/\/reader\//);
  expect(context.pages()).toHaveLength(1);
  // The URL changes before the reader mounts its override ahead of the two app tags.
  await expect(colors).toHaveCount(3);
  await expect(colors.first()).toHaveAttribute('content', '#000000');
  await expect(colors.nth(1)).toHaveAttribute('content', appColor!);

  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const cached = await page.evaluate(async () => {
    const cache = await caches.open('mangaverse-shell-v1');
    return (await cache.keys()).map((entry) => new URL(entry.url).pathname);
  });
  expect(cached).toEqual(
    expect.arrayContaining([
      '/',
      '/manifest.webmanifest',
      '/apple-touch-icon.png',
      '/icon-192.png',
      '/icon-512.png',
      '/icon-maskable-512.png',
    ]),
  );

  // The next load is controlled by the worker; offline it still answers with the install files.
  await page.goto('/library');
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await context.setOffline(true);
  const offline = await page.evaluate(() =>
    Promise.all(
      ['/manifest.webmanifest', '/icon-192.png', '/apple-touch-icon.png'].map((path) =>
        fetch(path).then((response) => response.headers.get('content-type')),
      ),
    ),
  );
  expect(offline).toEqual([
    expect.stringContaining('application/manifest+json'),
    'image/png',
    'image/png',
  ]);
  expect(errors).toEqual([]);
});

test('Given the default tab icon, When the reader picks another theme, Then the tab icon recolours and survives a reload', async ({
  page,
}) => {
  const tabIcon = () =>
    page.evaluate(() =>
      decodeURIComponent(
        [...document.head.querySelectorAll('link[rel="icon"]')].at(-1)?.getAttribute('href') ?? '',
      ),
    );
  await signInOnLanding(page);
  await page.getByRole('button', { name: 'Get started', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeVisible();
  expect(await tabIcon()).toBe('/favicon.svg');
  await page.getByRole('button', { name: 'Select Gekiga theme' }).click();
  await expect.poll(tabIcon).toContain('#b0141c');
  await finishOnboarding(page);
  await expect(page).toHaveURL(/\/library$/);

  // The boot script restores it while the document loads, after the static tag.
  await page.reload({ waitUntil: 'commit' });
  await page.waitForFunction(() => document.getElementById('app-tab-icon') !== null);
  expect(await tabIcon()).toContain('#b0141c');
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  expect(await tabIcon()).toContain('#b0141c');
  await expect(page.locator('#app-tab-icon')).toHaveCount(1);
});

/** Every distinct screen painted since navigation started, sampled once per frame. */
async function recordLaunch(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { launchScreens: seen });
    const visible = (selector: string) =>
      [...document.querySelectorAll(selector)].some((element) => element.checkVisibility());
    const sample = () => {
      const screen = [
        visible('h1, input[type="email"]') && !visible('[data-app-shell]') ? 'landing' : '',
        visible('[data-launch-splash]') ? 'splash' : '',
        visible('[data-app-shell]') ? `app:${location.pathname}` : '',
        // The shell with nothing in it while the page's code is still on its way.
        visible('[data-app-shell] output[aria-label="Loading page"]') ? 'empty' : '',
      ]
        .filter(Boolean)
        .join('+');
      if (screen !== '' && seen.at(-1) !== screen) seen.push(screen);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  return () =>
    page.evaluate(() => (window as unknown as { launchScreens: string[] }).launchScreens);
}

test('Given a signed-in reader, When the installed app starts, Then only the splash shows before Discover', async ({
  page,
  mockMangaDex: _mockMangaDex,
}) => {
  await signInOnLanding(page);
  await finishOnboarding(page);
  await expect(page).toHaveURL(/\/library/);

  const screens = await recordLaunch(page);
  await page.goto('/');
  await expect(page).toHaveURL(/\/discover$/, { timeout: 30_000 });
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
  expect(await screens()).toEqual(['splash', 'app:/discover']);
});

test.describe('a start that hangs', () => {
  // The worker could answer with saved scripts, and nothing would hang.
  test.use({ serviceWorkers: 'block' });

  test('Given scripts that never arrive, When 8 seconds pass, Then Reload is offered and keeps the address', async ({
    page,
    mockMangaDex: _mockMangaDex,
  }, testInfo) => {
    await signInOnLanding(page);
    await finishOnboarding(page);
    await expect(page).toHaveURL(/\/library/);

    // Without scripts the prerendered frame stays up, on the entry and on a deep link.
    const mark = page.locator('[data-launch-splash] [data-slot="brand-mark"]');
    await page.route('**/assets/*.js', () => undefined);
    await page.goto('/', { waitUntil: 'commit' });
    await expect(mark).toBeVisible();
    await expect(page.getByRole('heading')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('launch-splash.png') });
    await page.goto('/search?q=frieren', { waitUntil: 'commit' });
    await expect(mark).toBeVisible();
    const reload = page.getByRole('link', { name: 'Reload' });
    await expect(reload).toHaveCount(0);
    // The stylesheet's own clock, moved to its end instead of waited for.
    const delay = await page.evaluate(() => {
      const clock = document
        .getAnimations()
        .find((animation) => (animation as CSSAnimation).animationName === 'launch-slow');
      const wait = clock?.effect?.getTiming().delay;
      clock?.finish();
      return wait;
    });
    expect(delay).toBe(8000);
    await expect(reload).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('launch-slow.png') });

    await page.unroute('**/assets/*.js');
    await reload.click();
    await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/search\?q=frieren$/);
  });
});

test('Given a first visit, When the site opens, Then the landing shows and never the splash', async ({
  page,
}) => {
  const screens = await recordLaunch(page);
  await page.goto('/');
  await expect(page.getByLabel('Email')).toBeVisible({ timeout: 30_000 });
  expect(await screens()).toEqual(['landing']);
});
