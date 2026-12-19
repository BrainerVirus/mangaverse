import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

/**
 * #485: on an iPhone, the install guidance read `navigator.userAgent` and
 * localStorage while its module was imported, so the client's first render
 * disagreed with the server's (kind=none / dismissed=false) and React threw
 * #418 and discarded the server tree. The guidance must stay server-identical
 * until after hydration, then resolve and appear. The first and second loads
 * (dismissed) both have to hydrate without a page error, and a desktop browser
 * must stay clean and never show the iOS guidance.
 *
 * Since the account gate (owner decision 6d1280f9) every web app route belongs
 * to a signed-in session: a signed-out deep link is handed to the landing, which
 * has no shell and therefore no install notices. The banner invariants are
 * asserted on the library document a signed-in profile loads, and the gate
 * itself is asserted on the genuinely signed-out visit below.
 */
declare global {
  interface Window {
    mvBannerFrames?: number;
  }
}

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

/** Waits until the shell is on screen, then lets hydration finish before asserting. */
async function waitForShell(page: Page): Promise<void> {
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main#main-content')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
}

test.describe('iPhone Safari hydration', () => {
  test.use({
    userAgent: IPHONE_UA,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });

  test('Given a signed-out iPhone profile, When /library loads, Then the gate hands the deep link to the landing and hydration is clean', async ({
    page,
  }, testInfo) => {
    const errors = collectPageErrors(page);

    await page.goto('/library', { waitUntil: 'domcontentloaded' });

    // The gate preserves the deep link on the landing, so signing in can return to it.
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
    // Signed out means no app surface at all: no shell, and no install notice
    // that would imply one (the landing has none).
    expect(await page.locator('[data-app-shell]').count()).toBe(0);
    await expect(page.getByText('Add MangaVerse to your Home Screen')).toHaveCount(0);

    await page.waitForTimeout(500);
    await testInfo.attach('iphone-signed-out-landing-errors', {
      body: errors.join('\n'),
      contentType: 'text/plain',
    });
    await page.screenshot({ path: testInfo.outputPath('iphone-signed-out-landing.png') });
    expect(errors).toEqual([]);
  });

  test('Given a fresh iPhone profile, When /library loads, Then hydration is clean and the guidance appears after mount', async ({
    page,
    quickOnboarding,
  }, testInfo) => {
    const errors = collectPageErrors(page);

    // `quickOnboarding` signs in and finishes setup, so the library document is
    // served to a session the gate will accept (the landing first paint resolves
    // to the shell without a hydration error).
    await page.goto('/library', { waitUntil: 'domcontentloaded' });
    await waitForShell(page);

    // The guidance is a client fact (iOS UA): it may only render after hydration.
    const guidance = page.getByText('Add MangaVerse to your Home Screen');
    await expect(guidance).toBeVisible({ timeout: 30_000 });

    // Let any late hydration error surface before asserting a clean run.
    await page.waitForTimeout(500);
    await testInfo.attach('iphone-first-load-errors', {
      body: errors.join('\n'),
      contentType: 'text/plain',
    });
    await page.screenshot({ path: testInfo.outputPath('iphone-first-load.png') });
    expect(errors).toEqual([]);
  });

  test('Given a returning iPhone profile, When the dismissed page reloads, Then hydration is clean and no guidance renders', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/library', { waitUntil: 'domcontentloaded' });
    await waitForShell(page);
    await expect(page.getByText('Add MangaVerse to your Home Screen')).toBeVisible({
      timeout: 30_000,
    });

    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page.getByText('Add MangaVerse to your Home Screen')).toHaveCount(0);

    const errors = collectPageErrors(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForShell(page);
    await page.waitForTimeout(500);

    expect(
      await page.evaluate(() => localStorage.getItem('mangaverse.install-guidance.dismissed')),
    ).toBe('1');
    await expect(page.getByText('Add MangaVerse to your Home Screen')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test.describe('iPhone install guidance sheet', () => {
  test.use({
    userAgent: IPHONE_UA,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });

  test('Given the iOS banner, When the steps sheet opens and closes, Then the banner settles once and Not now keeps it gone across routes', async ({
    page,
    quickOnboarding,
  }) => {
    await waitForShell(page);
    const banner = page.getByText('Add MangaVerse to your Home Screen');
    await expect(banner).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Add to Home Screen' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add to Home Screen' });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(banner).toBeVisible();

    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(banner).toHaveCount(0);
    // Count banner frames from here: a client-side route change must not repaint it.
    await page.evaluate(() => {
      window.mvBannerFrames = 0;
      const sample = () => {
        if (document.body.textContent.includes('Add MangaVerse to your Home Screen')) {
          window.mvBannerFrames = (window.mvBannerFrames ?? 0) + 1;
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.evaluate(() => {
      history.pushState({}, '', '/settings');
      dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page).toHaveURL(/\/settings/);
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.mvBannerFrames)).toBe(0);
  });
});

test.describe('Chromium install prompt', () => {
  test.use({ viewport: { width: 412, height: 839 }, isMobile: true, hasTouch: true });

  test('Given the browser offers an install prompt, When it is dismissed and offered again, Then the banner stays dismissed for the launch', async ({
    page,
    quickOnboarding,
  }) => {
    const errors = collectPageErrors(page);
    await page.goto('/library', { waitUntil: 'domcontentloaded' });
    await waitForShell(page);

    const offerPrompt = () =>
      page.evaluate(() => {
        const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
          prompt: () => Promise.resolve(),
        });
        dispatchEvent(event);
      });

    await offerPrompt();
    const banner = page.getByText('Install MangaVerse');
    await expect(banner).toBeVisible();
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(banner).toHaveCount(0);

    await offerPrompt();
    await page.waitForTimeout(500);
    await expect(banner).toHaveCount(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForShell(page);
    await offerPrompt();
    await page.waitForTimeout(500);
    await expect(banner).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test.describe('desktop hydration', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Given a fresh desktop profile, When /library loads, Then hydration is clean and no iOS guidance renders', async ({
    page,
    quickOnboarding,
  }) => {
    const errors = collectPageErrors(page);

    await page.goto('/library', { waitUntil: 'domcontentloaded' });
    await waitForShell(page);
    await page.waitForTimeout(500);

    await expect(page.getByText('Add MangaVerse to your Home Screen')).toHaveCount(0);
    // Desktop keeps the sticky notices stack (only phones go in-flow).
    expect(
      await page
        .locator('[data-app-notices]')
        .evaluate((element) => getComputedStyle(element).position),
    ).toBe('sticky');
    expect(errors).toEqual([]);
  });
});
