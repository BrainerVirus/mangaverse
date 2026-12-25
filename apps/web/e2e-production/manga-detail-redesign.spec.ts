import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, stubCapableHardware, test, waitForPingQuiet } from './helpers.js';

// The title page's art header: geometry and surface
// probes on the production bundle at 390 / 834 / 1440 across a flat theme (Hanko Pop, light and
// dark), a frosted theme (Sumi Glass) and the mono theme (Mecha Draft, with a very long title).
test.describe.configure({ timeout: 180_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const TITLE = 'Kuro no Shoukanshi';
const LONG_TITLE =
  'The Extraordinarily Long Chronicle of the Wandering Brush-Swordsman Who Painted the Debts of the Dead Back Into the World';

const ALL_THEMES = [
  { name: 'Hanko Pop' },
  { name: 'Sumi & Tone' },
  { name: 'Sumi Glass' },
  { name: 'Gekiga' },
  { name: 'Shōjo Bloom' },
  { name: 'Neon Yatai' },
  { name: 'Mecha Draft' },
] as const;

interface Variant {
  readonly theme: 'Hanko Pop' | 'Sumi Glass' | 'Shōjo Bloom' | 'Mecha Draft';
  readonly mode: 'light' | 'dark';
}

const VARIANTS: readonly Variant[] = [
  { theme: 'Hanko Pop', mode: 'light' },
  { theme: 'Hanko Pop', mode: 'dark' },
  { theme: 'Sumi Glass', mode: 'light' },
  { theme: 'Shōjo Bloom', mode: 'dark' },
  { theme: 'Mecha Draft', mode: 'light' },
];

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 640 },
  { name: 'tablet', width: 834, height: 640 },
  { name: 'desktop', width: 1440, height: 560 },
] as const;

async function applyTheme(page: Page, variant: Variant): Promise<void> {
  await page.goto('/theme');
  if (variant.theme !== 'Hanko Pop') {
    const select = page.getByRole('button', { name: `Select ${variant.theme} theme` });
    await expect(select).toBeVisible({ timeout: 30_000 });
    await select.click();
    await waitForPingQuiet(page);
  }
  if (variant.mode === 'dark') {
    await page
      .getByRole('radiogroup', { name: 'Color mode' })
      .getByRole('radio', { name: 'Dark', exact: true })
      .click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await waitForPingQuiet(page);
  }
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect).not.toBeNull();
  return rect!;
}

async function scrollMain(page: Page, top: number): Promise<void> {
  await page.evaluate((position) => {
    const scroller = document.querySelector('main') ?? document.scrollingElement;
    scroller?.scrollTo(0, position);
  }, top);
}

for (const variant of VARIANTS) {
  for (const viewport of VIEWPORTS) {
    test(`Given ${variant.theme} ${variant.mode} at ${viewport.width}px, Then the art stands behind the title and the line-tab bar gets a solid fill only while stuck`, async ({
      page,
      quickOnboarding,
      mockMangaDex,
    }) => {
      const consoleErrors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('pageerror', (error) => consoleErrors.push(error.message));

      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await stubCapableHardware(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await applyTheme(page, variant);
      await page.goto(MANGA_PATH);
      const heading = page.locator('h1');
      await expect(heading).toHaveText(TITLE, { timeout: 30_000 });
      await waitForPingQuiet(page);

      if (variant.theme === 'Mecha Draft') {
        await heading.evaluate((element, text) => {
          element.textContent = text;
        }, LONG_TITLE);
      }

      // The hero sits on the canvas: no summary plate, no heading card behind the title.
      await expect(page.locator('[data-detail-summary-plate]')).toHaveCount(0);
      const summaryFill = await page
        .locator('[data-detail-summary]')
        .evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(summaryFill).toBe('rgba(0, 0, 0, 0)');

      // Back and the menu float over the art, outside the title block.
      const cover = page.locator('[data-detail-cover]');
      await expect(
        page.locator('[data-page-header]').getByRole('button', { name: 'Back' }),
      ).toHaveCount(0);

      // No repeated "Chapters" h2 above the toolbar; the panel is named by its region.
      await expect(page.getByRole('heading', { level: 2, name: 'Chapters' })).toHaveCount(0);

      // Full-bleed art, not an object on the page: across a phone, the right four fifths above.
      const coverBox = await box(cover);
      const mainWidth = (await box(page.locator('main'))).width;
      const artWidth = viewport.name === 'phone' ? viewport.width : mainWidth * 0.8;
      expect(Math.abs(coverBox.width - artWidth)).toBeLessThanOrEqual(20);
      expect(Math.abs(coverBox.x + coverBox.width - viewport.width)).toBeLessThanOrEqual(16);
      await expect(cover).toHaveCSS('box-shadow', 'none');
      await expect(cover).toHaveCSS('border-top-width', '0px');

      // One row under the title: the reading action, then the heart. The menu is on the art.
      const primary = page.getByRole('button', { name: /^(Continue Ch\. \d+|Start reading)$/ });
      const primaryBox = await box(primary);
      const titleBlock = await box(page.locator('[data-detail-summary]'));
      expect(primaryBox.y).toBeGreaterThan(Math.max(titleBlock.y + titleBlock.height - 1, 0));
      const toggle = await box(page.getByRole('button', { name: 'Add to library' }));
      const more = await box(page.getByRole('button', { name: /^More actions for/ }).first());
      expect(toggle.width).toBe(48);
      expect(Math.abs(toggle.y - primaryBox.y)).toBeLessThanOrEqual(1);
      expect(toggle.x).toBeGreaterThanOrEqual(primaryBox.x + primaryBox.width);
      expect(more.y + more.height).toBeLessThan(titleBlock.y);
      if (viewport.name === 'phone') {
        expect(primaryBox.width).toBeGreaterThan(viewport.width / 2);
      }

      // The long title wraps and is never truncated.
      const headingBox = await box(heading);
      const overflow = await heading.evaluate((element) => ({
        clipped: element.scrollWidth > element.clientWidth + 1,
        overflow: getComputedStyle(element).textOverflow,
      }));
      expect(overflow.clipped).toBe(false);
      expect(overflow.overflow).not.toBe('ellipsis');
      expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(viewport.width);

      // The tab bar is transparent at rest: no band, no track.
      const bar = page.locator('[data-detail-tabs-bar]');
      const surface = page.locator('[data-detail-stuck-surface]');
      await expect(bar).not.toHaveAttribute('data-stuck', '');
      expect(await bar.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
        'rgba(0, 0, 0, 0)',
      );
      await expect(surface).toHaveCSS('opacity', '0');
      const tablist = page.getByRole('tablist', { name: 'Manga details' });
      expect(await tablist.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
        'rgba(0, 0, 0, 0)',
      );
      expect(
        Number.parseFloat(await tablist.evaluate((el) => getComputedStyle(el).borderBottomWidth)),
      ).toBeGreaterThan(0);
      await expect(page.getByRole('tab', { name: 'Chapters' })).toHaveAttribute(
        'aria-selected',
        'true',
      );

      // The chapters toolbar is matched controls (36px on a fine pointer): the language, Sort and
      // Download on one row, with the filter under it on a phone and beside it from the tablet.
      const controls = page.locator('[data-chapter-controls]');
      await expect(controls).toBeVisible();
      const language = await box(controls.locator('[data-chapter-language]'));
      const sort = await box(page.getByRole('button', { name: /^Sort chapters/ }));
      const download = await box(page.getByRole('button', { name: 'Download chapters' }));
      const filter = await box(page.getByRole('radiogroup', { name: 'Filter chapters' }));
      for (const part of [language, sort, download, filter]) {
        expect(Math.abs(part.height - 36)).toBeLessThanOrEqual(1.5);
      }
      for (const part of [sort, download]) {
        expect(Math.abs(part.y - language.y)).toBeLessThanOrEqual(1.5);
      }
      if (viewport.name === 'phone') {
        expect(filter.y).toBeGreaterThanOrEqual(language.y + language.height);
      } else {
        expect(Math.abs(filter.y - language.y)).toBeLessThanOrEqual(1.5);
      }
      if (viewport.name === 'phone') {
        // Phone: the toolbar scrolls with the list, not the tab bar.
        await expect(bar.locator('[data-chapter-controls]')).toHaveCount(0);
      } else {
        await expect(bar.locator('[data-chapter-controls]')).toHaveCount(1);
      }

      // Page-level: no horizontal overflow.
      const widths = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }));
      expect(widths.scroll).toBeLessThanOrEqual(widths.inner + 1);

      const shots = process.env.DETAIL_REDESIGN_SHOTS_DIR;
      const shotName = `${variant.theme.replaceAll(' ', '-')}-${variant.mode}-${viewport.width}`;
      if (shots !== undefined) {
        await mkdir(shots, { recursive: true });
        await page.screenshot({ path: join(shots, `${shotName}-top.png`) });
      }

      // Scrolled: a solid canvas surface appears behind the stuck bar. The fixture has one
      // chapter, so the chapters panel is stretched to give the bar room to stick in.
      await page.evaluate(() => {
        const panel = document.querySelector<HTMLElement>('[role="tabpanel"]');
        if (panel !== null) panel.style.minHeight = '2400px';
      });
      await scrollMain(page, 1200);
      await expect(bar).toHaveAttribute('data-stuck', '', { timeout: 10_000 });
      await expect(surface).toHaveCSS('opacity', '1');
      const canvas = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      await expect(surface).toHaveCSS('background-color', canvas);
      const surfaceBox = await box(surface);
      const barBox = await box(bar);
      expect(surfaceBox.width).toBeGreaterThanOrEqual(barBox.width);
      // Pinned at the top of the scroller, under the 56px title bar.
      const mainBox = await box(page.locator('main'));
      const pinned = mainBox.y + 56;
      expect(Math.abs(barBox.y - pinned)).toBeLessThanOrEqual(1.5);
      // The hero's reading action is off screen, so the floating one stands in for it.
      await expect(page.locator('[data-detail-sticky-cta]')).toBeVisible();
      if (shots !== undefined) {
        await page.screenshot({ path: join(shots, `${shotName}-stuck.png`) });
      }
      await scrollMain(page, 0);
      await expect(bar).not.toHaveAttribute('data-stuck', '', { timeout: 10_000 });
      await expect(surface).toHaveCSS('opacity', '0');

      expect(
        consoleErrors.filter((message) => !/favicon|Failed to load resource/i.test(message)),
      ).toEqual([]);
    });
  }
}

test('Given all seven themes in light and dark, Then the detail hero stays on the canvas with flat, edgeless art', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));

  for (const theme of ALL_THEMES) {
    for (const mode of ['light', 'dark'] as const) {
      const label = `${theme.name} ${mode}`;
      await page.goto('/theme');
      const select = page.getByRole('button', { name: `Select ${theme.name} theme` });
      await expect(select).toBeVisible({ timeout: 30_000 });
      await select.click();
      const root = page.locator('html');
      const isDark = await root.evaluate((element) => element.classList.contains('dark'));
      if (isDark !== (mode === 'dark')) {
        await page
          .getByRole('radiogroup', { name: 'Color mode' })
          .getByRole('radio', { name: mode === 'dark' ? 'Dark' : 'Light', exact: true })
          .click();
      }
      if (mode === 'dark') await expect(root).toHaveClass(/\bdark\b/);
      else await expect(root).not.toHaveClass(/\bdark\b/);

      await page.goto(MANGA_PATH);
      await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible({
        timeout: 30_000,
      });
      await waitForPingQuiet(page);

      await expect(root).toHaveAttribute('data-glass', 'full');

      const summaryFill = await page
        .locator('[data-detail-summary]')
        .evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(summaryFill, `${label} summary fill`).toBe('rgba(0, 0, 0, 0)');
      const cover = await page.locator('[data-detail-cover]').evaluate((element) => {
        const style = getComputedStyle(element);
        return { border: Number.parseFloat(style.borderTopWidth), shadow: style.boxShadow };
      });
      expect(cover.border, `${label} art edge`).toBe(0);
      expect(cover.shadow, `${label} art elevation`).toBe('none');
      expect(
        await page
          .locator('[data-detail-tabs-bar]')
          .evaluate((element) => getComputedStyle(element).backgroundColor),
        `${label} tab bar fill`,
      ).toBe('rgba(0, 0, 0, 0)');
      await expect(page.locator('[data-detail-stuck-surface]')).toHaveCSS('opacity', '0');

      const widths = await page.evaluate(() => {
        const main = document.querySelector('main');
        return {
          scroll: document.documentElement.scrollWidth,
          inner: window.innerWidth,
          mainOverflow: main === null ? 0 : main.scrollWidth - main.clientWidth,
        };
      });
      expect(widths.scroll, `${label} document overflow`).toBeLessThanOrEqual(widths.inner + 1);
      expect(widths.mainOverflow, `${label} main overflow`).toBeLessThanOrEqual(1);
      expect(
        consoleErrors.filter((message) => !/favicon|Failed to load resource/i.test(message)),
        `${label} console errors`,
      ).toEqual([]);
    }
  }
  expect(mockMangaDex.count).toBeGreaterThan(0);
});
