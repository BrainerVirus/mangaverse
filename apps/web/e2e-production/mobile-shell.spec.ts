import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';

import {
  finishOnboarding,
  fixturesDir,
  MANGADEX_APP_MANGA_ID,
  settledBox,
  signInOnLanding,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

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

test('Given a fresh iPhone, When a signed-out visitor opens /library, Then the gate lands on the landing sign-in and, signed in, the onboarding bar, notice and footer keep their invariants', async ({
  page,
}, testInfo) => {
  await page.goto('/library', { waitUntil: 'domcontentloaded' });
  // The gate paints no app content for a signed-out deep link: the visitor gets the
  // landing, with the path kept for after sign-in.
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/' &&
      url.searchParams.get('signIn') === 'true' &&
      url.searchParams.get('redirect') === '/library',
    { timeout: 30_000 },
  );
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);

  // Signed in through the real form, the gate lands an unfinished profile on setup.
  await signInOnLanding(page);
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

  // H5: Focused Flow onboarding is chromeless: no bottom navigation, and the primary
  // action lives in the sticky full-bleed footer, which stays inside the viewport and
  // never covers the step content at the end of the scroll.
  await page.evaluate(() => {
    const main = document.querySelector('main');
    if (main !== null) main.scrollTop = main.scrollHeight;
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
  const footer = page.locator('[data-onboarding-footer]');
  await expect(footer).toBeVisible();
  const primary = page.getByRole('button', { name: /^(Get started|Continue)$/ });
  await expect(primary).toBeVisible();
  const onboardingGeometry = await page.evaluate(() => {
    const bar = document.querySelector('[data-onboarding-footer]');
    const barRect = bar?.getBoundingClientRect();
    const barStyle = bar === null ? null : getComputedStyle(bar);
    const buttons = [...(bar?.querySelectorAll('button') ?? [])];
    const primaryButton = buttons.find((button) =>
      /^(Get started|Continue)$/.test(button.textContent?.trim() ?? ''),
    );
    const buttonRect = primaryButton?.getBoundingClientRect();
    const content = document.querySelector('[data-onboarding-step-content]');
    const contentRect = content?.getBoundingClientRect();
    return {
      barTop: barRect?.top ?? Number.NaN,
      barBottom: barRect?.bottom ?? Number.NaN,
      barLeft: barRect?.left ?? Number.NaN,
      barRight: barRect?.right ?? Number.NaN,
      barRadius: barStyle?.borderBottomLeftRadius ?? '',
      buttonBottom: buttonRect?.bottom ?? Number.NaN,
      contentBottom: contentRect?.bottom ?? Number.NaN,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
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

  expect(onboardingGeometry.barLeft).toBe(0);
  expect(onboardingGeometry.barRight).toBe(onboardingGeometry.viewportWidth);
  expect(onboardingGeometry.barBottom).toBeLessThanOrEqual(onboardingGeometry.viewportHeight);
  expect(onboardingGeometry.barRadius).toBe('0px');
  expect(onboardingGeometry.buttonBottom).toBeLessThanOrEqual(
    onboardingGeometry.viewportHeight + 1,
  );
  expect(onboardingGeometry.contentBottom).toBeLessThanOrEqual(onboardingGeometry.barTop + 1);
  await expect(footer.getByRole('button', { name: /skip/i })).toHaveCount(0);

  // Leaving setup reaches the app shell; its bottom bar keeps the H5 square, full-width geometry.
  await finishOnboarding(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible({
    timeout: 30_000,
  });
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

/**
 * #490: the install-guidance banner read as a floating rounded card with a tall
 * void under its single action and five lines of storage mechanics. On a phone it
 * must be a full-bleed strip (square top corners, edges flush, one bottom
 * hairline) with short plain copy and one compact action row; the iOS primary
 * opens a sheet of three plain Home Screen steps. Desktop keeps the rounded card.
 */
test('Given an iPhone install banner, Then it is a flush compact strip and its Home Screen sheet has three plain steps', async ({
  page,
}, testInfo) => {
  await signInOnLanding(page);
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });

  const banner = page.locator('[data-alert]').filter({ hasText: 'Add MangaVerse' });
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(300);

  const measure = () =>
    banner.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const buttons = [...element.querySelectorAll('button')];
      const primary = buttons[0]?.getBoundingClientRect();
      const dismiss = buttons.at(-1)?.getBoundingClientRect();
      const actionBottom = Math.max(primary?.bottom ?? 0, dismiss?.bottom ?? 0);
      return {
        height: rect.height,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        radiusTopLeft: style.borderTopLeftRadius,
        radiusTopRight: style.borderTopRightRadius,
        radiusBottomLeft: style.borderBottomLeftRadius,
        borderTopWidth: style.borderTopWidth,
        borderBottomWidth: style.borderBottomWidth,
        backgroundColor: style.backgroundColor,
        bottomGap: rect.bottom - actionBottom,
        buttonsSameRow:
          primary !== undefined && dismiss !== undefined
            ? Math.abs(primary.y - dismiss.y) < 4
            : false,
        viewportWidth: window.innerWidth,
      };
    });

  const at390 = await measure();
  await page.screenshot({ path: testInfo.outputPath('iphone-install-strip-390.png') });

  // Copy is short and plain: one line under the title, then the actions.
  await expect(banner).toContainText(
    "So your library and progress aren't deleted after 7 days without a visit.",
  );
  await expect(banner.getByRole('button', { name: 'Add to Home Screen' })).toBeVisible();
  await expect(banner.getByRole('button', { name: 'Not now' })).toBeVisible();

  // Flush full-bleed strip: no side margin, square top corners, only a bottom hairline.
  expect(at390.left).toBe(0);
  expect(at390.right).toBe(at390.viewportWidth);
  expect(at390.top).toBeLessThanOrEqual(1);
  expect(at390.radiusTopLeft).toBe('0px');
  expect(at390.radiusTopRight).toBe('0px');
  expect(at390.radiusBottomLeft).toBe('0px');
  expect(at390.borderTopWidth).toBe('0px');
  expect(at390.borderBottomWidth).toBe('1px');
  expect(at390.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(at390.backgroundColor).not.toBe('transparent');

  // Compact: title + two-line body + one action row, no empty void under the buttons.
  // The pre-fix card was 226px tall at 390px; 25% of the viewport is the regression bound.
  expect(at390.height).toBeLessThan(844 * 0.25);
  expect(at390.bottomGap).toBeLessThanOrEqual(20);
  expect(at390.buttonsSameRow).toBe(true);

  // The strip belongs to the page and scrolls away with it.
  await page.evaluate(() => {
    const main = document.querySelector('main');
    if (main !== null) main.scrollTop = 300;
    window.scrollTo(0, 300);
  });
  const scrolledTop = await page
    .locator('[data-app-notices]')
    .evaluate((element) => element.getBoundingClientRect().top);
  await page.screenshot({ path: testInfo.outputPath('iphone-install-strip-scrolled.png') });
  expect(scrolledTop).toBeLessThan(0);
  await page.evaluate(() => {
    const main = document.querySelector('main');
    if (main !== null) main.scrollTop = 0;
    window.scrollTo(0, 0);
  });

  // At 320px the copy wraps but the strip stays flush and has no void under the actions.
  await page.setViewportSize({ width: 320, height: 844 });
  await page.waitForTimeout(250);
  const at320 = await measure();
  await page.screenshot({ path: testInfo.outputPath('iphone-install-strip-320.png') });
  expect(at320.left).toBe(0);
  expect(at320.right).toBe(320);
  expect(at320.radiusTopLeft).toBe('0px');
  expect(at320.borderBottomWidth).toBe('1px');
  expect(at320.height).toBeLessThan(844 * 0.25);
  expect(at320.bottomGap).toBeLessThanOrEqual(20);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);

  // The iOS primary opens a bottom sheet with three plain icon steps.
  await page.getByRole('button', { name: 'Add to Home Screen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add to Home Screen' });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('iphone-install-sheet.png') });
  const steps = dialog.getByRole('listitem');
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText('Tap the Share button');
  await expect(steps.nth(1)).toContainText('Choose "Add to Home Screen"');
  await expect(steps.nth(2)).toContainText('Open MangaVerse from your Home Screen');
  // The sheet is anchored to the bottom edge.
  const sheetBox = await dialog.boundingBox();
  expect(sheetBox).not.toBeNull();
  expect((sheetBox?.y ?? 0) + (sheetBox?.height ?? 0)).toBeCloseTo(844, 0);

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0, { timeout: 10_000 });
  await page.waitForTimeout(300);

  // It also closes from a press outside the sheet.
  await page.getByRole('button', { name: 'Add to Home Screen' }).click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(10, 10);
  await expect(dialog).toHaveCount(0, { timeout: 10_000 });

  // Onboarding copy is plain: no storage or browser-implementation jargon.
  const visibleText = await page
    .locator('main#main-content')
    .evaluate((element) => (element as HTMLElement).innerText);
  for (const term of ['SQLite', 'OPFS', 'WASM', 'service worker', 'Worker']) {
    expect(visibleText.toLowerCase()).not.toContain(term.toLowerCase());
  }
  expect(visibleText).toContain('stay on your device');
});

test.describe('desktop notice control', () => {
  test.use({ viewport: { width: 900, height: 900 } });

  test('Given a wide viewport, Then the install notice stays a rounded sticky card', async ({
    page,
  }) => {
    await signInOnLanding(page);
    await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });

    const banner = page.locator('[data-alert]').filter({ hasText: 'Add MangaVerse' });
    await expect(banner).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(300);

    const desktop = await banner.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        radiusTopLeft: style.borderTopLeftRadius,
        borderTopWidth: style.borderTopWidth,
        borderBottomWidth: style.borderBottomWidth,
      };
    });
    expect(desktop.radiusTopLeft).not.toBe('0px');
    // Above the notice reset breakpoint the banner wears the Alert's theme edge
    // frame (3px in the default Hanko Pop theme), not the old 1px hairline.
    expect(desktop.borderTopWidth).toBe('3px');
    expect(desktop.borderBottomWidth).toBe('3px');
    expect(
      await page
        .locator('[data-app-notices]')
        .evaluate((element) => getComputedStyle(element).position),
    ).toBe('sticky');
  });
});

test.describe('More sheet', () => {
  test('Given the More sheet on an iPhone, When it closes, Then the shell height and the scroll position survive and the sheet fits the small viewport', async ({
    page,
    quickOnboarding,
  }, testInfo) => {
    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible({
      timeout: 30_000,
    });

    // The iOS guidance banner appears after hydration; it also makes the page taller
    // than the viewport, which is what gives the scroll check something to preserve.
    await expect(page.getByText('Add MangaVerse to your Home Screen')).toBeVisible({
      timeout: 30_000,
    });

    // The settings page is long enough to scroll (main or document).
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

/**
 * #767 phone layout, in the engine phones use (`@webkit` also runs in `webkit-mobile`): long
 * translations, long titles and the no-blur glass fallback must not break the layout.
 */
const PHONE_WIDTHS = [320, 360, 390] as const;
const TITLE_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const LONG_TITLE =
  'The Extraordinarily Long Chronicle of the Reluctant Summoner Who Only Wanted a Quiet Life but Was Dragged Across Nine Kingdoms by His Beasts';

/** `en-XA` ships in development builds only, so production pages get its shape: +40% and brackets. */
function pseudoLocalizeTabs(page: Page) {
  return page.getByRole('tablist').evaluate((list) => {
    for (const tab of list.querySelectorAll('[role="tab"]')) {
      const label = [...tab.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
      if (label === undefined) throw new Error('a tab has no text label');
      const text = label.textContent ?? '';
      label.textContent = `⟦${text}${'~'.repeat(Math.ceil(text.length * 0.4))}⟧`;
    }
  });
}

/** Serves the recorded MangaDex titles under one long name. */
async function serveLongTitle(page: Page) {
  await routeMangaDex(page, 'manga', async (route, target) => {
    if (/\/feed(\?|$)/.test(target)) return route.fallback();
    const detail = /\/manga\/[^/?]+(\?|$)/.test(target);
    const body = JSON.parse(
      readFileSync(`${fixturesDir}/${detail ? 'detail' : 'search'}.json`, 'utf8'),
    ) as { data: MangaDexTitle | MangaDexTitle[] };
    for (const manga of [body.data].flat()) manga.attributes.title = { en: LONG_TITLE };
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  });
}

interface MangaDexTitle {
  attributes: { title: Record<string, string> };
}

for (const { code, name } of [
  { code: 'es', name: 'Spanish' },
  { code: 'de', name: 'German' },
  { code: 'fr', name: 'French' },
  { code: 'en-XA', name: undefined },
] as const) {
  test(
    `Given ${code} labels at phone widths, Then the title page never widens and every tab is reachable`,
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
      if (name !== undefined) {
        await page.goto('/settings/app');
        await page.getByRole('combobox', { name: 'Locale' }).click();
        await page.getByRole('option', { name, exact: true }).click();
        await expect(page.locator('html')).toHaveAttribute('lang', code);
        await waitForPingQuiet(page);
      }
      await page.goto(TITLE_PATH);
      await expect(page.locator('h1')).toHaveText('Kuro no Shoukanshi', { timeout: 30_000 });
      const tabs = page.getByRole('tablist').getByRole('tab');
      await expect(tabs).toHaveCount(4);
      if (name === undefined) await pseudoLocalizeTabs(page);

      /** The tab is selected and wholly inside the row, which is inside the screen. */
      const expectShown = async (index: number, width: number, how: string) => {
        const tab = tabs.nth(index);
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await expect
          .poll(
            () =>
              tab.evaluate((element) => {
                const row = element.closest('[data-slot="scroll-tabs-scroller"]');
                const frame = row?.getBoundingClientRect();
                const box = element.getBoundingClientRect();
                return (
                  box.left >= Math.max(frame?.left ?? 0, 0) - 1 &&
                  box.right <= Math.min(frame?.right ?? Infinity, window.innerWidth) + 1
                );
              }),
            { message: `tab ${index} by ${how} at ${width}px` },
          )
          .toBe(true);
      };

      for (const width of PHONE_WIDTHS) {
        await page.setViewportSize({ width, height: 844 });
        expect(await pageOverflow(page), `page overflow at ${width}px`).toBeLessThanOrEqual(0);
        await tabs.first().tap();
        await expectShown(0, width, 'touch');
        await page.screenshot({ path: testInfo.outputPath(`tabs-${code}-${width}.png`) });
        for (let index = 1; index < 4; index += 1) {
          await page.keyboard.press('ArrowRight');
          await expectShown(index, width, 'keyboard');
          expect(await pageOverflow(page), `page overflow at ${width}px`).toBeLessThanOrEqual(0);
        }
        for (const index of [2, 1, 0, 3]) {
          await tabs.nth(index).tap();
          await expectShown(index, width, 'touch');
        }
        // The underline settles under the last tab, inside the scrolled row.
        const underline = page.getByRole('tablist').locator(':scope > [aria-hidden="true"]');
        await expect
          .poll(async () => {
            const [line, tab] = [await settledBox(underline), await settledBox(tabs.nth(3))];
            return Math.max(Math.abs(line.x - tab.x), Math.abs(line.width - tab.width));
          })
          .toBeLessThanOrEqual(1);
        await page.screenshot({ path: testInfo.outputPath(`tabs-${code}-${width}-end.png`) });
      }
    },
  );
}

/** How far the document or the app's scroller is wider than its viewport. */
function pageOverflow(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('main');
    return Math.max(
      document.documentElement.scrollWidth - window.innerWidth,
      main === null ? 0 : main.scrollWidth - main.clientWidth,
    );
  });
}

test(
  'Given a 140-character title at phone widths, Then the primary buttons stay on the first screen',
  { tag: '@webkit' },
  async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
    expect(LONG_TITLE).toHaveLength(140);
    await serveLongTitle(page);
    // The visible height of each phone in Safari with its toolbars showing.
    const phones = [
      { width: 320, height: 568 },
      { width: 360, height: 640 },
      { width: 390, height: 664 },
    ];

    await page.goto('/discover');
    const spotlight = page.getByTestId('discover-spotlight');
    await expect(spotlight).toContainText(LONG_TITLE, { timeout: 30_000 });
    const checkSpotlight = async (phone: (typeof phones)[number], shot: string) => {
      await page.setViewportSize(phone);
      await page.screenshot({ path: testInfo.outputPath(`discover-${shot}-${phone.width}.png`) });
      for (const name of ['Read ch. 1', /^Save to library/]) {
        await expectAboveNav(page, spotlight.getByRole('button', { name }).first(), phone.width);
      }
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    };
    // The one-time install strip takes a third of a 320x568 screen, so that size is checked
    // once the strip is gone; the larger phones keep the buttons in view under it as well.
    for (const phone of phones.slice(1)) await checkSpotlight(phone, 'long-with-strip');
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page.getByText('Add MangaVerse to your Home Screen')).toHaveCount(0);
    for (const phone of phones) await checkSpotlight(phone, 'long');

    await page.goto(TITLE_PATH);
    await expect(page.locator('h1')).toHaveText(LONG_TITLE, { timeout: 30_000 });
    for (const phone of phones) {
      await page.setViewportSize(phone);
      await page.screenshot({ path: testInfo.outputPath(`detail-long-${phone.width}.png`) });
      await expectAboveNav(page, page.getByRole('button', { name: 'Start reading' }), phone.width);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    }
  },
);

/** The control is on the first screen: inside the viewport and not behind the bottom bar. */
async function expectAboveNav(page: Page, control: Locator, width: number) {
  await expect(control).toBeVisible();
  const box = await settledBox(control);
  const nav = await settledBox(page.getByRole('navigation', { name: 'Primary' }));
  expect(box.y, `top at ${width}px`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `bottom at ${width}px`).toBeLessThanOrEqual(nav.y);
}

test(
  'Given Reduce Transparency on a phone, Then the Library toolbar keeps its glass outline to itself',
  { tag: '@webkit' },
  async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
    await page.goto('/settings/app');
    await page.locator('#reduce-transparency').click();
    await expect(page.locator('html')).toHaveAttribute('data-transparency', 'solid');
    await waitForPingQuiet(page);
    await page.goto(TITLE_PATH);
    await page.getByRole('button', { name: 'Add to library' }).click();
    await expect(page.getByText('In library')).toBeVisible();
    await waitForPingQuiet(page);

    await page.goto('/library');
    const toolbar = page.getByTestId('library-toolbar');
    await expect(toolbar).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('html')).toHaveAttribute('data-transparency', 'solid');
    for (const width of PHONE_WIDTHS) {
      await page.setViewportSize({ width, height: 664 });
      const bar = await settledBox(toolbar);
      const layer = await settledBox(toolbar.locator('.glass-refraction'));
      await page.screenshot({ path: testInfo.outputPath(`library-solid-${width}.png`) });
      expect(layer.height, `glass layer height at ${width}px`).toBeLessThanOrEqual(bar.height);
      expect(layer.width, `glass layer width at ${width}px`).toBeLessThanOrEqual(bar.width);
      expect(Math.abs(layer.y - bar.y)).toBeLessThanOrEqual(4);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    }
  },
);
