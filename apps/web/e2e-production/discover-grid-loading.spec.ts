import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

import { fixturesDir, test, waitForPingQuiet } from './helpers.js';
import { observeLayoutShift, readShifts, sumShifts } from './loading-shift.js';

test.describe.configure({ timeout: 180_000 });

/**
 * Discover loading is the real grid (Option A, Exact-geometry Grid): a section skeleton is the
 * browse grid itself, filled with cards in a loading state and clamped to two rows, so the
 * previews land in cells of the same template and the page does not move. Measured on the
 * production build at the three screen classes: 2 columns at 390, 3 at 834 (the 168px minimum
 * track is kept, cards are never shrunk to force a fourth column) and 6 at 1440.
 */
const VIEWPORTS = [
  { width: 390, height: 844, columns: 2 },
  { width: 834, height: 1112, columns: 3 },
  { width: 1440, height: 900, columns: 6 },
] as const;

interface SearchFixture {
  data: { id: string }[];
  [key: string]: unknown;
}

/** The fixture's one title, repeated under distinct ids, so a preview fills two full rows. */
function sixteenTitles(): string {
  const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as SearchFixture;
  const first = base.data[0];
  if (first === undefined) throw new Error('search fixture has no title');
  const data = Array.from({ length: 16 }, (_, index) => ({
    ...first,
    id: `e2e0${String(index).padStart(4, '0')}-0000-4000-8000-000000000000`,
  }));
  return JSON.stringify({ ...base, data, limit: 16, total: 16 });
}

interface GridMeasure {
  readonly columns: number;
  readonly visibleCells: number;
  readonly height: number;
  readonly top: number;
  readonly width: number;
}

async function measureFirstGrid(page: Page, selector: string): Promise<GridMeasure> {
  return page
    .locator(selector)
    .first()
    .evaluate((grid) => {
      const visible = Array.from(grid.children).filter(
        (child) => getComputedStyle(child).display !== 'none',
      );
      const box = grid.getBoundingClientRect();
      return {
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length,
        visibleCells: visible.length,
        height: box.height,
        top: box.top + window.scrollY,
        width: box.width,
      };
    });
}

const SKELETON = '[data-testid="discover-grid-skeleton"]';
const LOADED = '[data-testid^="discover-section-"][class*="cover-grid-browse-clamp"]';

for (const viewport of VIEWPORTS) {
  test(`Given ${viewport.width}px, When Discover loads, Then the skeleton is the real ${viewport.columns}-column two-row grid and the previews land without a jump`, async ({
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
    await page.route('**/api.mangadex.org/manga?**', async (route) => {
      await gate;
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: sixteenTitles(),
      });
    });

    await page.goto('/discover');
    const skeleton = page.locator(SKELETON).first();
    await expect(skeleton).toBeVisible({ timeout: 30_000 });
    // The page's own title is real immediately; only the cards wait.
    await expect(page.getByRole('heading', { name: 'Discover', level: 1 })).toBeVisible();
    await page.waitForTimeout(250);
    const loading = await measureFirstGrid(page, SKELETON);
    await expect(page.locator(SKELETON)).toHaveCount(5);
    await page.screenshot({ path: testInfo.outputPath(`discover-loading-${viewport.width}.png`) });

    expect(loading.columns, `skeleton columns at ${viewport.width}px`).toBe(viewport.columns);
    expect(loading.visibleCells, 'two rows of cells').toBe(viewport.columns * 2);
    // One polite status for the whole page; the cards are decorative.
    await expect(page.getByTestId('discover-loading-status')).toHaveCount(1);
    await expect(page.getByTestId('discover-loading-status')).toContainText('Loading Discover');
    await expect(
      page.locator('[data-manga-card-skeleton][aria-hidden="true"]').first(),
    ).toBeVisible();
    await expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    release();
    const loaded = page.locator(LOADED).first();
    await expect(loaded.locator('[data-manga-card]').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(SKELETON)).toHaveCount(0);
    await expect(page.getByTestId('discover-loading-status')).toHaveCount(0);
    const final = await measureFirstGrid(page, LOADED);
    await page.screenshot({ path: testInfo.outputPath(`discover-loaded-${viewport.width}.png`) });

    expect(final.columns, `loaded columns at ${viewport.width}px`).toBe(viewport.columns);
    expect(final.visibleCells).toBe(viewport.columns * 2);
    expect(Math.abs(final.width - loading.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(final.top - loading.top)).toBeLessThanOrEqual(1);
    // Same template, same cell count; the heights agree to a few px (no scroll jump).
    expect(
      Math.abs(final.height - loading.height),
      `loading ${loading.height}px vs loaded ${final.height}px at ${viewport.width}px`,
    ).toBeLessThanOrEqual(6);
    testInfo.annotations.push({
      type: 'discover-grid',
      description: `${viewport.width}px: ${loading.columns} cols, loading ${Math.round(loading.height)}px, loaded ${Math.round(final.height)}px`,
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
    await page.route('**/api.mangadex.org/manga?**', async (route) => {
      await gate;
      await route.fallback();
    });
    await page.goto('/discover');
    const headings = page.locator('h2[id^="discover-section-"]');
    await expect(headings).toHaveCount(5);
    await page.evaluate(() => document.fonts.ready);
    const tops = () =>
      headings.evaluateAll((items) => items.map((el) => el.getBoundingClientRect().top));
    const before = await tops();
    release();
    await expect(page.locator(LOADED)).toHaveCount(5);
    await expect(page.locator(LOADED).first().locator('[data-manga-card]')).toHaveCount(1);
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
      await page.route('**/api.mangadex.org/manga?**', async (route) => {
        await gate;
        await route.fulfill({
          status: 200,
          headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
          body: sixteenTitles(),
        });
      });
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
      await page.unroute('**/api.mangadex.org/manga?**');
    }
  }
  testInfo.annotations.push({ type: 'discover-cls-themes', description: JSON.stringify(measured) });
});

test('Given every provider call fails, When Discover settles, Then one page-level error shows and the grids are gone', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.route('**/api.mangadex.org/manga?**', (route) =>
    route.fulfill({ status: 503, body: 'down' }),
  );
  await page.goto('/discover');
  await expect(page.getByTestId('discover-all-sections-error')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator('[data-testid$="-error"]')).toHaveCount(1);
  await expect(page.locator(SKELETON)).toHaveCount(0);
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
  await page.route('**/api.mangadex.org/manga?**', async (route) => {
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
  // One real section loaded while its siblings still show the clamped Grid skeleton.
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
  await page.route('**/api.mangadex.org/manga?**', async (route) => {
    await gate;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: sixteenTitles(),
    });
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/discover');
  const pulse = page.locator(SKELETON).first().locator('.animate-pulse').first();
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
