import { expect, type Page } from '@playwright/test';

import {
  MANGADEX_APP_MANGA_ID,
  openOnboarding,
  seedLibrary,
  signInOnLanding,
  test,
} from './helpers.js';

test.describe.configure({ timeout: 90_000 });
// Short enough that the detail page overflows the main column, so it has edges to fade.
test.use({ viewport: { width: 1440, height: 520 } });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('Given a long description, Then it folds behind a fade and Show more grows it to full height', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 40_000 });
  // The header keeps two lines of it; the About tab has the whole text.
  await page.getByRole('tab', { name: 'About' }).click();
  const box = page.locator('.expandable-box');
  const height = async () => Math.round((await box.boundingBox())!.height);

  await expect(page.getByRole('button', { name: 'Show more' })).toBeVisible();
  const folded = await height();
  expect(folded).toBeLessThan(130);

  await page.getByRole('button', { name: 'Show more' }).click();
  await expect.poll(height).toBeGreaterThan(folded * 1.5);
  await page.getByRole('button', { name: 'Show less' }).click();
  await expect.poll(height).toBe(folded);
});

test('Given the main column overflows, Then each edge fades only while content is hidden past it', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.goto('/settings/reader');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 40_000 });

  // The page column draws its fade as sticky overlays (::before is the top edge, ::after the
  // bottom one) whose opacity follows the scroll position.
  const fadesAt = async (position: 'top' | 'middle' | 'end') => {
    await page.evaluate((at) => {
      const main = document.querySelector('main')!;
      const max = main.scrollHeight - main.clientHeight;
      main.scrollTop = at === 'top' ? 0 : at === 'end' ? max : max / 2;
    }, position);
    await page.waitForTimeout(250);
    return page.evaluate(() => {
      const main = document.querySelector('main')!;
      return {
        top: parseFloat(getComputedStyle(main, '::before').opacity),
        bottom: parseFloat(getComputedStyle(main, '::after').opacity),
      };
    });
  };

  expect(await fadesAt('top')).toEqual({ top: 0, bottom: 1 });
  const middle = await fadesAt('middle');
  expect(middle.top).toBe(1);
  expect(middle.bottom).toBe(1);
  expect(await fadesAt('end')).toEqual({ top: 1, bottom: 0 });
});

test('Given Search with its pinned bar, Then no shadow stands beside it at any width', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto('/search?q=kuro');
  await expect(page.getByTestId('search-bar')).toBeVisible({ timeout: 40_000 });
  for (const width of [390, 834, 1440, 2560]) {
    await page.setViewportSize({ width, height: 500 });
    await expect
      .poll(() =>
        page.evaluate(() => getComputedStyle(document.querySelector('main')!, '::before').display),
      )
      .toBe('none');
  }
});

test('Given the onboarding page with its sticky footer, Then the bottom fade is off and the top one still works', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 400 });
  await signInOnLanding(page);
  await openOnboarding(page);
  await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible({
    timeout: 40_000,
  });
  await expect(page.locator('[data-no-bottom-fade]')).toBeVisible();

  // The route outlet is its own stacking context, so the sticky footer cannot be raised above
  // the overlay; the page opts out of the bottom fade instead of being painted over.
  const overlays = await page.evaluate(() => {
    const main = document.querySelector('main')!;
    return {
      top: getComputedStyle(main, '::before').display,
      bottom: getComputedStyle(main, '::after').display,
      topBackground: getComputedStyle(main, '::before').backgroundImage,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
    };
  });
  expect(overlays.top).toBe('block');
  expect(overlays.bottom).toBe('none');
  // The onboarding top edge is the black cast shadow too, never the page background.
  expect(overlays.topBackground).not.toContain(overlays.bodyBackground);
  expect(overlays.topBackground).toMatch(/rgba?\(0, 0, 0|color\(srgb 0 0 0|#000000/);
});

interface OverlayReadout {
  topToken: string;
  topDisplay: string;
  bottomToken: string;
  topBg: string;
  bottomBg: string;
  topOpacity: number;
  bottomOpacity: number;
  topHeight: number;
  bottomHeight: number;
  bodyBg: string;
  navTop: number | null;
  mainContentBottom: number;
}

async function readScrollFades(page: Page) {
  return page.evaluate<OverlayReadout>(() => {
    const main = document.querySelector('main')!;
    const mainRect = main.getBoundingClientRect();
    const before = getComputedStyle(main, '::before');
    const after = getComputedStyle(main, '::after');
    const root = getComputedStyle(document.documentElement);
    const nav = document.querySelector('[data-mobile-bottom-nav]');
    const navRect = nav?.getBoundingClientRect();
    return {
      topToken: root.getPropertyValue('--scroll-fade-top-color').trim(),
      bottomToken: root.getPropertyValue('--scroll-fade-bottom-color').trim(),
      topDisplay: before.display,
      topBg: before.backgroundImage,
      bottomBg: after.backgroundImage,
      topOpacity: Number.parseFloat(before.opacity),
      bottomOpacity: Number.parseFloat(after.opacity),
      topHeight: Number.parseFloat(before.height),
      bottomHeight: Number.parseFloat(after.height),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      navTop: navRect && navRect.height > 0 ? navRect.top : null,
      mainContentBottom: mainRect.bottom - Number.parseFloat(getComputedStyle(main).paddingBottom),
    };
  });
}

async function scrollMainTo(page: Page, position: 'top' | 'middle' | 'end') {
  const apply = () =>
    page.evaluate((at) => {
      const main = document.querySelector('main')!;
      const max = main.scrollHeight - main.clientHeight;
      main.scrollTop = at === 'top' ? 0 : at === 'end' ? max : max / 2;
    }, position);
  await apply();
  await page.waitForTimeout(150);
  if (position === 'end') {
    // Re-apply after layout settles so the scrollport truly reaches its end.
    await apply();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const main = document.querySelector('main')!;
          return Math.round(main.scrollHeight - main.clientHeight - main.scrollTop);
        }),
      )
      .toBeLessThanOrEqual(1);
  }
  await page.waitForTimeout(250);
}

test('Given a populated Library on a phone, Then both scroll fades are 24px neutral black cast shadows that track the edges in light and dark', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedLibrary(page, 24);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });

  const scrollable = await page.evaluate(() => {
    const main = document.querySelector('main')!;
    return main.scrollHeight - main.clientHeight;
  });
  expect(scrollable).toBeGreaterThan(200);

  const lightTop = await readScrollFades(page);
  expect(lightTop.topToken).toMatch(/rgb\(0 0 0 \/ 0\.2(?:0)?\)|#00000033|#0003/);
  expect(lightTop.bottomToken).toMatch(/rgb\(0 0 0 \/ 0\.2(?:0)?\)|#00000033|#0003/);
  // The fade is the same 24px cast on both edges on every screen class: the page column's
  // `data-app-nav-offset` padding clears the phone bar, so the overlay no longer reserves it.
  expect(lightTop.topHeight).toBe(24);
  expect(lightTop.bottomHeight).toBe(lightTop.topHeight);
  // The sticky bottom overlay clamps at the main content box, above the bottom nav's top edge.
  expect(lightTop.navTop).not.toBeNull();
  const navTop = lightTop.navTop ?? 0;
  expect(lightTop.mainContentBottom).toBeLessThanOrEqual(navTop + 1);
  expect(lightTop.mainContentBottom - lightTop.bottomHeight).toBeLessThan(navTop);
  for (const bg of [lightTop.topBg, lightTop.bottomBg]) {
    expect(bg).not.toContain(lightTop.bodyBg);
    expect(bg).toMatch(/rgba?\(0, 0, 0|color\(srgb 0 0 0|#000000/);
  }
  expect(lightTop.topOpacity).toBe(0);
  expect(lightTop.bottomOpacity).toBe(1);
  await scrollMainTo(page, 'middle');
  const lightMiddle = await readScrollFades(page);
  expect(lightMiddle.topOpacity).toBe(1);
  expect(lightMiddle.bottomOpacity).toBe(1);
  await scrollMainTo(page, 'end');
  const lightEnd = await readScrollFades(page);
  expect(lightEnd.topOpacity).toBe(1);
  expect(lightEnd.bottomOpacity).toBe(0);

  // Dark mode keeps the same black shadow with the stronger dark alpha.
  await page.goto('/theme');
  await page
    .getByRole('radiogroup', { name: 'Color mode' })
    .getByRole('radio', { name: 'Dark', exact: true })
    .click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
  await scrollMainTo(page, 'top');
  const darkTop = await readScrollFades(page);
  expect(darkTop.topToken).toMatch(/rgb\(0 0 0 \/ 0\.4(?:0)?\)|#00000066|#0006/);
  expect(darkTop.bottomToken).toMatch(/rgb\(0 0 0 \/ 0\.4(?:0)?\)|#00000066|#0006/);
  expect(darkTop.topHeight).toBe(24);
  expect(darkTop.bottomHeight).toBe(darkTop.topHeight);
  for (const bg of [darkTop.topBg, darkTop.bottomBg]) {
    expect(bg).not.toContain(darkTop.bodyBg);
    expect(bg).toMatch(/rgba?\(0, 0, 0|color\(srgb 0 0 0|#000000/);
  }
  await scrollMainTo(page, 'middle');
  const darkMiddle = await readScrollFades(page);
  expect(darkMiddle.topOpacity).toBe(1);
  expect(darkMiddle.bottomOpacity).toBe(1);
  await scrollMainTo(page, 'end');
  const darkEnd = await readScrollFades(page);
  expect(darkEnd.topOpacity).toBe(1);
  expect(darkEnd.bottomOpacity).toBe(0);
});

test('Given tablet and desktop scrollers, Then the overlays are 24px black shadows with no phone bar reservation', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const viewport of [
    { width: 834, height: 520 },
    { width: 1440, height: 520 },
  ] as const) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/settings/reader');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 40_000 });
    const overflow = await page.evaluate(() => {
      const main = document.querySelector('main')!;
      return main.scrollHeight - main.clientHeight;
    });
    expect(overflow, `${viewport.width}px main overflows`).toBeGreaterThan(50);
    const readout = await readScrollFades(page);
    expect(readout.topDisplay).toBe('block');
    expect(readout.topHeight).toBe(24);
    expect(readout.bottomHeight).toBe(24);
    expect(readout.topBg).not.toContain(readout.bodyBg);
    expect(readout.bottomBg).not.toContain(readout.bodyBg);
    expect(readout.topBg).toMatch(/rgba?\(0, 0, 0|color\(srgb 0 0 0|#000000/);
    expect(readout.bottomBg).toMatch(/rgba?\(0, 0, 0|color\(srgb 0 0 0|#000000/);
  }
});
