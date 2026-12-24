import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

import { fixturesDir, test, waitForPingQuiet, forgetSavedResults } from './helpers.js';
import { observeLayoutShift, readShifts, sumShifts } from './loading-shift.js';
import { routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 180_000 });

/**
 * Discover loading is the real rail: a section skeleton is the one-row horizontal rail itself,
 * filled with cards in a loading state, so the previews land in slots of the same size and the
 * page does not move. Measured on the production build at phone, tablet and desktop widths;
 * touch swipe scrolls the rail horizontally and nearing its end prefetches the next page with
 * skeleton placeholders, appending without duplicates.
 */
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 834, height: 1112 },
  { width: 1440, height: 900 },
] as const;

/** The fixture's one title, repeated under distinct ids, so a preview fills a full rail page. */
function sixteenTitles(): string {
  return titlesPage(0, 16, 16);
}

interface RailMeasure {
  readonly visibleItems: number;
  readonly rows: number;
  readonly height: number;
  readonly top: number;
  readonly width: number;
}

async function measureFirstRail(page: Page, selector: string): Promise<RailMeasure> {
  return page
    .locator(selector)
    .first()
    .evaluate((rail) => {
      const items = Array.from(
        rail.querySelectorAll<HTMLElement>('[data-slot="rail-item"]'),
      ).filter(
        (item) =>
          getComputedStyle(item).display !== 'none' && item.getBoundingClientRect().width > 0,
      );
      const rows = new Set(items.map((item) => Math.round(item.getBoundingClientRect().top)));
      const box = rail.getBoundingClientRect();
      return {
        visibleItems: items.length,
        rows: rows.size,
        height: box.height,
        top: box.top + window.scrollY,
        width: box.width,
      };
    });
}

// A phone gives each section its own shape (discover-rhythm.spec.ts); trending is a rail everywhere.
const RAIL_SKELETON =
  'section:has(> [data-slot="section-header"] #discover-section-trending) [data-testid="discover-grid-skeleton"]';
const RAIL_LOADED = '[data-testid="discover-section-trending"]';
const SKELETON = '[data-testid="discover-grid-skeleton"]';
const LOADED = '[data-testid^="discover-section-"][data-discover-section-rail]';
/** The finished titles are a phone's own section. */
const sectionCount = (width: number) => (width < 600 ? 6 : 5);

for (const viewport of VIEWPORTS) {
  test(`Given ${viewport.width}px, When Discover loads, Then the skeleton is a horizontal rail and the previews land without a jump`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await routeMangaDex(page, 'search', async (route) => {
      await gate;
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: sixteenTitles(),
      });
    });

    await page.goto('/discover');
    const skeleton = page.locator(RAIL_SKELETON);
    await expect(skeleton).toBeVisible({ timeout: 30_000 });
    // The page's own title is real immediately; only the cards wait.
    await expect(page.getByRole('heading', { name: 'Discover', level: 1 })).toBeVisible();
    await page.waitForTimeout(250);
    const loading = await measureFirstRail(page, `${RAIL_SKELETON} [data-rail]`);
    await expect(page.locator(SKELETON)).toHaveCount(sectionCount(viewport.width));
    await expect(page.locator(RAIL_SKELETON).locator('[data-rail-viewport]')).toHaveClass(
      /overflow-x-auto/,
    );
    await expect(page.locator(RAIL_SKELETON).locator('[data-slot="rail-item"]')).toHaveCount(16);
    await page.screenshot({ path: testInfo.outputPath(`discover-loading-${viewport.width}.png`) });

    expect(loading.rows, `skeleton rail rows at ${viewport.width}px`).toBe(1);
    expect(loading.visibleItems).toBe(16);
    // One polite status for the whole page; the cards are decorative.
    await expect(page.getByTestId('discover-loading-status')).toHaveCount(1);
    await expect(page.getByTestId('discover-loading-status')).toContainText('Loading Discover');
    await expect(
      skeleton.locator('[data-manga-card-skeleton][aria-hidden="true"]').first(),
    ).toBeVisible();
    await expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    release();
    const loaded = page.locator(RAIL_LOADED);
    await expect(loaded.locator('[data-manga-card]').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(SKELETON)).toHaveCount(0);
    await expect(page.getByTestId('discover-loading-status')).toHaveCount(0);
    const final = await measureFirstRail(page, `${RAIL_LOADED} [data-rail]`);
    await page.screenshot({ path: testInfo.outputPath(`discover-loaded-${viewport.width}.png`) });

    expect(final.rows, `loaded rail rows at ${viewport.width}px`).toBe(1);
    expect(final.visibleItems).toBe(16);
    expect(Math.abs(final.width - loading.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(final.top - loading.top)).toBeLessThanOrEqual(1);
    // Same rail geometry and one row; the heights agree to a few px (no scroll jump).
    expect(
      Math.abs(final.height - loading.height),
      `loading ${loading.height}px vs loaded ${final.height}px at ${viewport.width}px`,
    ).toBeLessThanOrEqual(6);
    testInfo.annotations.push({
      type: 'discover-rail',
      description: `${viewport.width}px: loading ${Math.round(loading.height)}px, loaded ${Math.round(final.height)}px`,
    });
    expect(consoleErrors.filter((text) => !text.includes('#418'))).toEqual([]);
  });
}

for (const viewport of VIEWPORTS) {
  test(`Given short sections at ${viewport.width}px, When a single title arrives, Then the next heading stays in place`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await routeMangaDex(page, 'search', async (route) => {
      await gate;
      await route.fallback();
    });
    await page.goto('/discover');
    const headings = page.locator('h2[id^="discover-section-"]');
    // A phone's genre tiles have a heading and nothing to load.
    const sections = sectionCount(viewport.width);
    await expect(headings).toHaveCount(viewport.width < 600 ? sections + 1 : sections);
    await page.evaluate(() => document.fonts.ready);
    const tops = () =>
      headings.evaluateAll((items) => items.map((el) => el.getBoundingClientRect().top));
    const before = await tops();
    release();
    await expect(page.locator(LOADED)).toHaveCount(sections);
    await expect(page.locator(RAIL_LOADED).locator('[data-slot="rail-item"]')).toHaveCount(1);
    await expect(page.locator(RAIL_LOADED).locator('[data-manga-card]')).toHaveCount(1);
    const after = await tops();
    for (const [index, top] of before.entries())
      expect(Math.abs(top - after[index]!)).toBeLessThanOrEqual(1);
  });
}

test('Given each theme and width, When Discover loads from its skeletons, Then the measured layout shift stays near zero', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await observeLayoutShift(page);
  const themes = [
    { name: 'Hanko Pop', font: 'dela-gothic-one' },
    { name: 'Sumi & Tone', font: 'shippori-mincho' },
    { name: 'Sumi Glass', font: 'cormorant-garamond' },
    { name: 'Gekiga', font: 'anton' },
    { name: 'Shōjo Bloom', font: 'zen-maru-gothic' },
    { name: 'Neon Yatai', font: 'chakra-petch' },
    { name: 'Mecha Draft', font: 'jetbrains-mono' },
  ] as const;
  const measured: { theme: string; width: number; shift: number }[] = [];
  for (const theme of themes) {
    await page.goto('/theme');
    await page.getByRole('button', { name: `Select ${theme.name} theme` }).click();
    await expect(page.locator('html')).toHaveAttribute('data-display-font', theme.font);
    await waitForPingQuiet(page);
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const remove = await routeMangaDex(page, 'search', async (route) => {
        await gate;
        await route.fulfill({
          status: 200,
          headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
          body: sixteenTitles(),
        });
      });
      // Titles saved on the previous pass would paint instead of the skeleton.
      await forgetSavedResults(page);
      await page.goto('/discover');
      await expect(page.locator(SKELETON).first()).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(150);
      release();
      await expect(page.locator(LOADED).first().locator('[data-manga-card]').first()).toBeVisible({
        timeout: 30_000,
      });
      await page.waitForTimeout(400);
      const shifts = await readShifts(page);
      const shift = sumShifts(shifts);
      measured.push({ theme: theme.name, width: viewport.width, shift });
      expect(
        shift,
        `${theme.name} at ${viewport.width}px: ${JSON.stringify(shifts)}`,
      ).toBeLessThanOrEqual(0.02);
      await remove();
    }
  }
  testInfo.annotations.push({ type: 'discover-cls-themes', description: JSON.stringify(measured) });
});

test('Given every provider call fails, When Discover settles, Then the placeholders stay with one calm note and no error', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await routeMangaDex(page, 'search', (route) => route.fulfill({ status: 503, body: 'down' }));
  await page.goto('/discover');
  await expect(page.getByTestId('discover-quiet-note')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator('[data-testid$="-error"]')).toHaveCount(0);
  await expect(page.locator(SKELETON)).toHaveCount(5);
});

test('Given one section still loads while another arrives, Then the real titles stay and only the settling section keeps its skeleton and one polite status', async ({
  page,
  quickOnboarding,
}) => {
  let releaseSlow: () => void = () => undefined;
  const slowGate = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });
  let requests = 0;
  await routeMangaDex(page, 'search', async (route) => {
    requests += 1;
    if (requests === 1) {
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: sixteenTitles(),
      });
      return;
    }
    await slowGate;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: sixteenTitles(),
    });
  });
  await page.goto('/discover');
  await expect(page.getByRole('heading', { name: 'Discover', level: 1 })).toBeVisible();
  // One real section loaded while its siblings still show the rail skeleton.
  await expect(page.locator(LOADED).first()).toBeVisible({ timeout: 30_000 });
  const skeleton = page.locator(SKELETON).first();
  await expect(skeleton).toBeVisible();
  // The section headings are real, never skeletons.
  await expect(page.getByRole('heading', { name: 'Trending this month' })).toBeVisible();
  await expect(page.getByTestId('discover-loading-status')).toHaveCount(1);
  await expect(page.getByTestId('discover-loading-status')).toContainText('MangaDex');
  await expect(page.getByTestId('discover-all-sections-error')).toHaveCount(0);
  releaseSlow();
  await expect(page.locator(SKELETON)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('discover-loading-status')).toHaveCount(0);
  await expect(page.locator(LOADED)).toHaveCount(5);
});

test('Given reduced motion off, Then the skeleton pulses on opacity only at 1.6s and stops under reduced motion', async ({
  page,
  quickOnboarding,
}) => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await routeMangaDex(page, 'search', async (route) => {
    await gate;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: sixteenTitles(),
    });
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/discover');
  const pulse = page.locator(RAIL_SKELETON).locator('.animate-pulse').first();
  await expect(pulse).toBeVisible({ timeout: 30_000 });
  // A skeleton can be replaced while providers settle; poll so a detached node's empty
  // computed style is not mistaken for a missing animation.
  await expect
    .poll(
      async () =>
        pulse.evaluate((node) => {
          const style = getComputedStyle(node);
          return style.animationName.includes('pulse') && style.animationDuration === '1.6s';
        }),
      { timeout: 15_000 },
    )
    .toBe(true);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect
    .poll(
      async () =>
        pulse.evaluate((node) => {
          const style = getComputedStyle(node);
          return style.animationName === 'none' || Number.parseFloat(style.animationDuration) === 0;
        }),
      { timeout: 15_000 },
    )
    .toBe(true);
  release();
  await expect(page.locator(LOADED).first()).toBeVisible({ timeout: 30_000 });
});

interface SearchFixture {
  data: { id: string; attributes?: Record<string, unknown> }[];
  [key: string]: unknown;
}

/** A page of distinct titles for a MangaDex `/manga` response, so rail pages never duplicate. */
function titlesPage(offset: number, count: number, total: number): string {
  const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as SearchFixture;
  const first = base.data[0];
  if (first === undefined) throw new Error('search fixture has no title');
  const data = Array.from({ length: count }, (_, index) => {
    const number = offset + index;
    const attributes = first.attributes ?? {};
    const title = { en: `Rail Title ${number}` };
    return {
      ...first,
      id: `e2e0${String(number).padStart(4, '0')}-0000-4000-8000-000000000000`,
      // Finished, so a phone's wall keeps its place.
      attributes: { ...attributes, title, status: 'completed' },
    };
  });
  return JSON.stringify({ ...base, data, limit: 16, total });
}

async function installPaginatedMangaDex(page: Page) {
  const offsets: number[] = [];
  let releaseSecondPage: () => void = () => {};
  const secondPageGate = new Promise<void>((resolve) => {
    releaseSecondPage = resolve;
  });
  await routeMangaDex(page, 'search', async (route, target) => {
    const url = new URL(target);
    const offset = Number(url.searchParams.get('offset') ?? '0');
    offsets.push(offset);
    if (offset === 0) {
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: titlesPage(0, 16, 20),
      });
      return;
    }
    await secondPageGate;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: titlesPage(16, 4, 20),
    });
  });
  return { offsets, releaseSecondPage };
}

async function verifyRailInfinite(page: Page, options: { swipe: boolean }): Promise<void> {
  const controls = await installPaginatedMangaDex(page);
  try {
    await page.goto('/discover');
    const section = page.locator(RAIL_LOADED);
    await expect(section.locator('[data-manga-card]').first()).toBeVisible({ timeout: 30_000 });
    await expect(section.locator('[data-manga-card]')).toHaveCount(16);
    const viewport = section.locator('[data-rail-viewport]');
    await expect(viewport).toHaveCSS('overflow-x', 'auto');
    await expect(viewport).toHaveCSS('overscroll-behavior-x', 'contain');
    const scrollable = await viewport.evaluate((element) => ({
      overflow: element.scrollWidth - element.clientWidth,
      scrollLeft: element.scrollLeft,
    }));
    expect(scrollable.overflow).toBeGreaterThan(300);
    expect(scrollable.scrollLeft).toBe(0);

    if (options.swipe) {
      await viewport.scrollIntoViewIfNeeded();
      const box = await viewport.boundingBox();
      if (box === null) throw new Error('rail viewport has no box');
      const client = await page.context().newCDPSession(page);
      const y = Math.round(box.y + box.height / 2);
      const startX = Math.round(box.x + Math.min(box.width * 0.82, box.width - 24));
      const endX = Math.round(box.x + Math.max(box.width * 0.2, 24));
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: startX, y }],
      });
      for (let step = 1; step <= 6; step += 1) {
        const x = Math.round(startX + ((endX - startX) * step) / 6);
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x, y }],
        });
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect
        .poll(() => viewport.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(0);
    } else {
      await viewport.evaluate((element) => {
        element.scrollLeft = 300;
      });
      await expect
        .poll(() => viewport.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(0);
    }

    // Nearing the end prefetches the next page: skeleton placeholders appear while it loads.
    await viewport.evaluate((element) => {
      element.scrollLeft = element.scrollWidth - element.clientWidth - 40;
    });
    await expect.poll(() => controls.offsets.filter((offset) => offset === 16).length).toBe(1);
    const skeletons = section.locator('[data-manga-card-skeleton]');
    await expect(skeletons).toHaveCount(4);
    await expect(section).toHaveAttribute('aria-busy', 'true');
    expect(await section.locator('[data-manga-card]').count()).toBe(16);

    controls.releaseSecondPage();
    await expect(section.locator('[data-manga-card]')).toHaveCount(20, { timeout: 30_000 });
    await expect(skeletons).toHaveCount(0);
    await expect(section).not.toHaveAttribute('aria-busy', 'true');
    const titles = await section.locator('[data-manga-card-title]').allTextContents();
    expect(titles).toHaveLength(20);
    expect(new Set(titles).size).toBe(20);
    expect(titles).toContain('Rail Title 16');
  } finally {
    controls.releaseSecondPage();
  }
}

test.describe('Discover rail infinite loading at 393x852 touch', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('Given a touch phone, When the rail is swiped and nears its end, Then it scrolls horizontally and prefetches the next page with skeleton placeholders', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await verifyRailInfinite(page, { swipe: true });
  });
});

test('Given a desktop viewport, When a Discover rail nears its end, Then it prefetches the next page with skeleton placeholders', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await verifyRailInfinite(page, { swipe: false });
});
