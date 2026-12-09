import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

/**
 * #485 mobile shell geometry (owner iPhone 14 Pro Safari):
 * - H5: the bottom bar was a floating rounded GlassSurface pill; it must be a
 *   flush, full-width tab bar with square bottom corners, its rendered height
 *   must equal the content bottom offset, and no content may hide behind it.
 * - H6: the default Alert has no fill, so the sticky notices stack showed
 *   transparent text over scrolling content; notices must be readable and must
 *   not pin a tall stack over the phone viewport.
 * - H7: closing the More sheet must not resize the shell or lose scroll.
 *
 * Emulation limits (Chromium mobile has no Safari toolbar): `spatial` numbers
 * are measurable; the actual Safari chrome reflow can only be proven on a
 * physical iPhone, which is the owner's post-merge retest.
 */
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

test.use({
  userAgent: IPHONE_UA,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});

interface ShellGeometry {
  barHeight: number;
  barWidth: number;
  barLeft: number;
  barRight: number;
  barBottom: number;
  barBottomLeftRadius: string;
  barBottomRightRadius: string;
  mainPaddingBottom: number;
  viewportWidth: number;
  viewportHeight: number;
}

async function shellGeometry(page: Page): Promise<ShellGeometry> {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Primary"]');
    const bar = nav?.parentElement ?? null;
    const main = document.querySelector('main');
    if (bar === null || main === null) throw new Error('bottom bar or main is missing');
    const rect = bar.getBoundingClientRect();
    const style = getComputedStyle(bar);
    return {
      barHeight: rect.height,
      barWidth: rect.width,
      barLeft: rect.left,
      barRight: rect.right,
      barBottom: rect.bottom,
      barBottomLeftRadius: style.borderBottomLeftRadius,
      barBottomRightRadius: style.borderBottomRightRadius,
      mainPaddingBottom: Number.parseFloat(getComputedStyle(main).paddingBottom),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  });
}

test('Given a fresh iPhone at /onboarding, Then the bar is flush, the offset matches, the notice is readable and scrolls away, and the footer clears the bar', async ({
  page,
}, testInfo) => {
  await page.goto('/library', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });

  const alert = page.locator('[data-alert]').filter({ hasText: 'Add MangaVerse' });
  await expect(alert).toBeVisible({ timeout: 30_000 });

  // Capture the measured states before asserting, so the red run keeps evidence.
  await page.screenshot({ path: testInfo.outputPath('iphone-onboarding-top.png') });
  const alertBackground = await alert.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  // H6: on a phone the notices belong in flow; a tall pinned stack wastes the viewport.
  const noticesPosition = await page
    .locator('[data-app-notices]')
    .evaluate((element) => getComputedStyle(element).position);

  // Scrolling past the notice must carry it out of the viewport, not pin it.
  // Depending on content height the scroller is `main` or the document.
  const scrollTop = (y: number) =>
    page.evaluate((offset) => {
      const main = document.querySelector('main');
      if (main !== null) main.scrollTop = offset;
      window.scrollTo(0, offset);
    }, y);
  await scrollTop(420);
  const noticesRect = await page.locator('[data-app-notices]').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  });
  await page.screenshot({ path: testInfo.outputPath('iphone-onboarding-scrolled.png') });

  // H5: at the end of the scroll, the sticky onboarding footer (and its
  // Continue control) must sit above the bar, never behind it.
  await page.evaluate(() => {
    const main = document.querySelector('main');
    if (main !== null) main.scrollTop = main.scrollHeight;
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  const continueButton = page.getByRole('button', { name: 'Continue', exact: true });
  await expect(continueButton).toBeVisible();
  const buttonBox = await continueButton.boundingBox();
  const barTop = await page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Primary"]');
    return nav?.parentElement?.getBoundingClientRect().top ?? Number.NaN;
  });
  await page.screenshot({ path: testInfo.outputPath('iphone-onboarding-scroll-end.png') });

  // H6: the default alert must paint a solid fill, not transparent text.
  expect(alertBackground).not.toBe('rgba(0, 0, 0, 0)');
  expect(alertBackground).not.toBe('transparent');

  // H6: a pinned stack is not acceptable on a phone.
  expect(noticesPosition).not.toBe('sticky');
  expect(noticesPosition).not.toBe('fixed');
  // The stack scrolls with the page instead of pinning to the phone viewport.
  expect(noticesRect.top).toBeLessThan(0);

  expect(buttonBox).not.toBeNull();
  expect((buttonBox?.y ?? 0) + (buttonBox?.height ?? 0)).toBeLessThanOrEqual(barTop + 1);

  const geometryAt390 = await shellGeometry(page);
  await page.setViewportSize({ width: 320, height: 844 });
  const geometryAt320 = await shellGeometry(page);
  await page.setViewportSize({ width: 390, height: 844 });

  for (const [width, geometry] of [
    [390, geometryAt390],
    [320, geometryAt320],
  ] as const) {
    // H5: square bottom corners and a background that reaches every edge.
    expect(geometry.barBottomLeftRadius, `bottom-left radius at ${width}px`).toBe('0px');
    expect(geometry.barBottomRightRadius, `bottom-right radius at ${width}px`).toBe('0px');
    expect(geometry.barLeft, `bar left at ${width}px`).toBe(0);
    expect(geometry.barRight, `bar right at ${width}px`).toBe(geometry.viewportWidth);
    expect(geometry.barBottom, `bar bottom at ${width}px`).toBe(geometry.viewportHeight);

    // The content reservation equals the actual rendered bar height.
    expect(
      Math.abs(geometry.mainPaddingBottom - geometry.barHeight),
      `main bottom offset ${geometry.mainPaddingBottom} vs bar height ${geometry.barHeight} at ${width}px`,
    ).toBeLessThanOrEqual(1);
  }
});

test.describe('More sheet', () => {
  test('Given the More sheet on an iPhone, When it closes, Then the shell height and the scroll position survive and the sheet fits the small viewport', async ({
    page,
    quickOnboarding,
  }, testInfo) => {
    await page.goto('/onboarding', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible({
      timeout: 30_000,
    });

    // The iOS guidance banner appears after hydration; it also makes the page taller
    // than the viewport, which is what gives the scroll check something to preserve.
    await expect(page.getByText('Add MangaVerse to your Home Screen')).toBeVisible({
      timeout: 30_000,
    });

    // The onboarding replay page is long enough to scroll (main or document).
    await page.evaluate(() => {
      const main = document.querySelector('main');
      if (main !== null) main.scrollTop = 160;
      window.scrollTo(0, 160);
    });

    const readShell = () =>
      page.evaluate(() => {
        const shell = document.querySelector('[data-app-shell]');
        const main = document.querySelector('main');
        const outlet = main?.lastElementChild ?? null;
        const heading = document.querySelector('h1');
        return {
          shellHeight: shell?.getBoundingClientRect().height ?? 0,
          mainScrollTop: main?.scrollTop ?? 0,
          scrollY: window.scrollY,
          outletOpacity: outlet === null ? '' : getComputedStyle(outlet).opacity,
          outletTransform: outlet === null ? '' : getComputedStyle(outlet).transform,
          headingTop: heading?.getBoundingClientRect().top ?? 0,
        };
      });

    const before = await readShell();
    // Prove there is scroll to preserve, so the check cannot pass trivially.
    expect(before.mainScrollTop + before.scrollY).toBeGreaterThan(0);
    await page.screenshot({ path: testInfo.outputPath('iphone-sheet-before.png') });

    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    const dialog = page.getByRole('dialog', { name: 'More' });
    await expect(dialog).toBeVisible();
    // Let the 300 ms slide-in settle before measuring geometry.
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('iphone-sheet-open.png') });

    // The sheet must be capped by the small viewport and its last item reachable.
    const sheet = await page.evaluate(() => {
      const popup = document.querySelector('[role="dialog"]');
      const rect = popup?.getBoundingClientRect() ?? null;
      const items = [...document.querySelectorAll('[role="dialog"] a')];
      const last = items.at(-1)?.getBoundingClientRect() ?? null;
      return {
        popupBottom: rect?.bottom ?? Number.NaN,
        popupHeight: rect?.height ?? Number.NaN,
        scrollHeight: popup?.scrollHeight ?? Number.NaN,
        lastItemBottom: last?.bottom ?? Number.NaN,
        lastItemTop: last?.top ?? Number.NaN,
        viewportHeight: window.innerHeight,
      };
    });
    expect(sheet.popupBottom).toBeLessThanOrEqual(sheet.viewportHeight + 1);
    expect(sheet.popupHeight).toBeLessThanOrEqual(sheet.viewportHeight);

    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0, { timeout: 10_000 });
    // Let the 200 ms slide-out and any scroll-lock release settle.
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('iphone-sheet-closed.png') });

    const after = await readShell();
    expect(after.shellHeight, 'shell height before vs after close').toBeCloseTo(
      before.shellHeight,
      0,
    );
    expect(after.scrollY, 'document scroll position before vs after close').toBeCloseTo(
      before.scrollY,
      0,
    );
    expect(after.mainScrollTop, 'main scroll position before vs after close').toBeCloseTo(
      before.mainScrollTop,
      0,
    );
    expect(after.headingTop, 'page heading before vs after close').toBeCloseTo(
      before.headingTop,
      0,
    );
    // Closing a sheet is not a navigation: the route enter must not replay.
    expect(after.outletOpacity).toBe('1');
  });
});
