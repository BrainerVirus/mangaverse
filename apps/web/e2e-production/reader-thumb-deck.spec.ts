import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import {
  fixturesDir,
  grayscalePng,
  MANGADEX_APP_MANGA_ID,
  setAppContentLanguages,
  settledBox,
  switchToSpanish,
  test,
  waitForPingQuiet,
  throughViewSheet,
} from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

/**
 * #774 the reader's thumb deck and tap hint, in Spanish. `@webkit` tests also run in the engine
 * phones use.
 */
test.describe.configure({ timeout: 120_000 });

const CHAPTERS: Record<string, number> = { es: 3, en: 4 };

/** One title with a Spanish and an English feed; every chapter has the fixture's 37 pages. */
async function serveLanguages(page: Page) {
  await routeMangaDex(page, 'all', async (route, target) => {
    if (!/\/manga\/[^/?]+\/feed/.test(target)) return route.fallback();
    const asked = new URL(target).searchParams.getAll('translatedLanguage[]');
    const feed = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8')) as {
      total: number;
      data: { id: string; attributes: Record<string, unknown> }[];
    };
    const template = feed.data[0]!;
    feed.data = Object.entries(CHAPTERS)
      .filter(([tag]) => asked.length === 0 || asked.includes(tag))
      .flatMap(([tag, count]) =>
        Array.from({ length: count }, (_, index) => ({
          ...template,
          id: `${tag}-chapter-${index + 1}`,
          attributes: {
            ...template.attributes,
            translatedLanguage: tag,
            chapter: String(index + 1),
            title: `${tag.toUpperCase()} ${index + 1}`,
          },
        })),
      );
    feed.total = feed.data.length;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify(feed),
    });
  });
}

async function openSpanishTitle(page: Page) {
  await serveLanguages(page);
  // Spanish first: a chapter in both languages is one row, which opens the first one chosen.
  // The seeded English has to go before it can come second.
  await setAppContentLanguages(page, ['Spanish']);
  await setAppContentLanguages(page, ['Spanish', 'English']);
  await switchToSpanish(page);
  await waitForPingQuiet(page);
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
}

const openFirstChapter = (page: Page) => page.getByRole('button', { name: /ES 1/ }).first().click();

async function openSpanishReader(page: Page) {
  await openSpanishTitle(page);
  await openFirstChapter(page);
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
}

/** Settings → Reader, in English: the deck never hides. */
async function pinReaderChrome(page: Page) {
  await page.goto('/settings/reader');
  await page.getByRole('combobox', { name: 'Reader chrome', exact: true }).click();
  await page.getByRole('option', { name: 'Always visible', exact: true }).click();
  await waitForPingQuiet(page);
}

const hint = (page: Page) => page.getByTestId('reader-tap-hint');
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Controles del lector' });
const count = (page: Page) =>
  page.getByTestId('reader-hidden-page-count').or(page.getByTestId('reader-phone-page-count'));

async function tap(page: Page, x: number, y: number) {
  const box = (await page.getByTestId('reader-surface').boundingBox())!;
  await page.touchscreen.tap(box.x + box.width * x, box.y + box.height * y);
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 360, height: 740 },
  { width: 390, height: 844 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test(
      'Given a first open, When a drawn zone is tapped, Then the page turns, the hint goes, and the deck holds the rest',
      { tag: '@webkit' },
      async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
        await openSpanishReader(page);
        await expect(hint(page)).toBeVisible();
        const next = hint(page).locator('[data-hint-action="nextPage"]');
        await expect(next).toHaveText('Siguiente');
        await expect(hint(page).locator('[data-hint-action="prevPage"]')).toHaveText('Anterior');
        await page.screenshot({ path: testInfo.outputPath('hint.png') });

        // Tap the middle of the zone as it is drawn: the first tap already reads on.
        const zone = (await next.boundingBox())!;
        await page.touchscreen.tap(zone.x + zone.width / 2, zone.y + zone.height / 2);
        await expect(count(page)).toHaveText('2 / 37');
        await expect(hint(page)).toHaveCount(0);

        await tap(page, 0.5, 0.45);
        await expect(toolbar(page)).toBeVisible();
        await expect(page.getByTestId('reader-exit')).toHaveCount(0);
        await expect(page.getByTestId('reader-deck-title')).toContainText('ES');
        for (const button of await toolbar(page).locator('[data-reader-chrome-row] button').all()) {
          const box = await settledBox(button);
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
          // In thumb reach: the lower half of the phone.
          expect(box.y).toBeGreaterThan(viewport.height / 2);
        }
        const current = toolbar(page).getByRole('button', { name: 'Página 2', exact: true });
        await expect(current).toHaveAttribute('aria-current', 'page');
        await expect(current).toHaveCSS('outline-style', 'solid');
        // Saved pages show their picture; the rest stay numbered frames.
        await expect(current.locator('img')).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath('deck.png') });

        await toolbar(page).getByRole('button', { name: 'Página 4', exact: true }).click();
        await expect(count(page)).toHaveText('4 / 37');
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
        ).toBeLessThanOrEqual(0);

        // Seen once: opening the chapter again does not explain it again.
        await page.reload();
        await expect(count(page)).toHaveText(/ \/ 37/, { timeout: 30_000 });
        await expect(hint(page)).toHaveCount(0);
      },
    );
  });
}

test.describe('phone reader', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('Given a title in two languages, When English is picked in the reader, Then its chapters, next step and title follow', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await openSpanishReader(page);
    await tap(page, 0.5, 0.45);
    const opener = toolbar(page).getByRole('button', { name: 'Capítulos e idioma' });
    await opener.click();
    const sheet = page.getByRole('dialog', { name: 'Capítulos e idioma' });
    const chapters = sheet.getByRole('listbox', { name: 'Capítulos' }).getByRole('option');
    await expect(chapters).toHaveCount(7);
    await expect(sheet.locator('[aria-current="true"]')).toContainText('ES 1');
    // The saved languages leave room for the chapters; the source's others are one tap away.
    await expect(chapters.first()).toBeInViewport();
    await expect(sheet.getByRole('button', { name: 'Francés' })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('chapters.png') });
    await sheet.getByRole('button', { name: 'Cargar desde la fuente' }).click();
    await expect(sheet.getByRole('button', { name: 'Francés' })).toBeVisible();

    await sheet.getByRole('button', { name: /^Inglés/ }).click();
    await expect(chapters).toHaveCount(4);
    await expect(sheet.getByRole('button', { name: /^Inglés/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(opener).toBeFocused();

    await opener.click();
    await chapters.filter({ hasText: 'EN 2' }).click();
    await expect(page).toHaveURL(/en-chapter-2/);
    await expect(count(page)).toHaveText('1 / 37', { timeout: 30_000 });
    if (!(await toolbar(page).isVisible())) await tap(page, 0.5, 0.45);
    await expect(page.getByTestId('reader-deck-title')).toContainText('EN');
    await toolbar(page).getByRole('button', { name: 'Capítulo siguiente' }).click();
    await expect(page).toHaveURL(/en-chapter-3/);
  });

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
  ]) {
    test(
      `Given controls that are always visible at ${viewport.width}, Then no page or tap zone is under the deck`,
      { tag: '@webkit' },
      async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
        await page.setViewportSize(viewport);
        await pinReaderChrome(page);
        await openSpanishReader(page);

        const deck = await settledBox(page.getByTestId('reader-chrome-plate-phone-deck'));
        const image = page.getByTestId('reader-page-box').locator('img');
        await expect(image).toBeVisible();
        const art = await settledBox(page.getByTestId('reader-page-box'));
        expect(art.height).toBeGreaterThan(100);
        expect(art.y).toBeGreaterThanOrEqual(0);
        expect(art.y + art.height).toBeLessThanOrEqual(deck.y);

        const next = hint(page).locator('[data-hint-action="nextPage"]');
        await expect(next).toHaveText('Siguiente');
        const zone = (await next.boundingBox())!;
        expect(zone.y + zone.height).toBeLessThanOrEqual(deck.y);
        await page.screenshot({ path: testInfo.outputPath('always-visible.png') });
        // The zone's last row still turns the page.
        await page.touchscreen.tap(zone.x + zone.width / 2, zone.y + zone.height - 4);
        await expect(count(page)).toHaveText('2 / 37');
      },
    );
  }

  // Chromium only: CDP is the one way to give a page safe-area insets.
  for (const { name, viewport, css } of [
    { name: 'at 390', viewport: { width: 390, height: 844 }, css: undefined },
    { name: 'at 320', viewport: { width: 320, height: 568 }, css: undefined },
    {
      name: 'at 390 with a 20px root size',
      viewport: { width: 390, height: 844 },
      css: 'html{font-size:20px}',
    },
    {
      // Leaves the deck a fractional height, which has to be reserved rounded up.
      name: 'at 390 with a 21px root size',
      viewport: { width: 390, height: 844 },
      css: 'html{font-size:21px}',
    },
    {
      // Title lines taller than the 44px buttons beside them: only a measured height follows.
      name: 'at 390 with 24px title lines',
      viewport: { width: 390, height: 844 },
      css: '.type-stage-chrome-title,.type-meta{font-size:24px}',
    },
  ]) {
    test(`Given a notched phone and controls that are always visible ${name}, When the pages land, Then the page does not move`, async ({
      page,
      quickOnboarding,
      mockMangaDex,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } });
      // The placeholder's own 2:3 shape, so only the deck could move the page.
      await routeMangaDexImages(page, 'pages', (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: grayscalePng(800, 1200) }),
      );
      const pages = Promise.withResolvers<void>();
      await routeMangaDex(page, 'pages', async (route) => {
        await pages.promise;
        await route.fallback();
      });
      await pinReaderChrome(page);
      await openSpanishTitle(page);
      if (css !== undefined) await page.addStyleTag({ content: css });
      await openFirstChapter(page);

      const pending = page.getByTestId('reader-hydrating');
      await expect(pending).toBeVisible({ timeout: 30_000 });
      const placeholder = await settledBox(pending.getByTestId('reader-page-box'));
      const spacerHeights = await pending
        .getByTestId('reader-deck-spacer')
        .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
      await page.screenshot({ path: testInfo.outputPath('pending.png') });

      pages.resolve();
      const surface = page.getByTestId('reader-surface');
      await expect(surface).toBeVisible({ timeout: 30_000 });
      await expect(toolbar(page)).toBeVisible();
      const box = surface.getByTestId('reader-page-box');
      await expect
        .poll(() => box.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBe(800);
      const loaded = await settledBox(box);
      await page.screenshot({ path: testInfo.outputPath('loaded.png') });
      for (const side of ['x', 'y', 'width', 'height'] as const) {
        expect(Math.abs(loaded[side] - placeholder[side]), side).toBeLessThanOrEqual(0.5);
      }
      // The wrapper around the plate, which holds the safe-area padding.
      const deck = await settledBox(
        page.getByTestId('reader-chrome-plate-phone-deck').locator('xpath=../..'),
      );
      expect(loaded.y + loaded.height).toBeLessThanOrEqual(deck.y);
      expect(spacerHeights).toHaveLength(1);
      expect(Math.abs(spacerHeights[0]! - deck.height)).toBeLessThanOrEqual(0.5);
    });
  }

  for (const { theme, dark } of [
    { theme: 'Mecha Draft', dark: true },
    { theme: 'Shōjo Bloom', dark: false },
  ]) {
    test(`Given ${theme}, Then the filmstrip marks the current page in the theme's primary`, async ({
      page,
      quickOnboarding,
      mockMangaDex,
    }, testInfo) => {
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: dark ? 'dark' : 'light' });
      await page.goto('/theme');
      await page.getByRole('button', { name: `Select ${theme} theme` }).click();
      if (dark) {
        await page
          .getByRole('radiogroup', { name: 'Color mode' })
          .getByRole('radio', { name: 'Dark', exact: true })
          .click();
      }
      await waitForPingQuiet(page);
      await openSpanishReader(page);
      await tap(page, 0.5, 0.45);
      await expect(toolbar(page)).toBeVisible();
      const current = toolbar(page).locator('[data-film-page][aria-current="page"]');
      // The browser resolves the token, so both sides are written the same way.
      const primary = await page.evaluate(() => {
        const probe = document.createElement('i');
        probe.style.color = 'var(--primary)';
        document.documentElement.append(probe);
        const { color } = getComputedStyle(probe);
        probe.remove();
        return color;
      });
      await expect(current).toHaveCSS('outline-color', primary);
      await expect(current).toHaveCSS('outline-width', '3px');
      await page.screenshot({ path: testInfo.outputPath('deck.png') });
    });
  }

  test('Given the reader settings, When the strip is chosen or the zones asked for, Then the hint explains that layout', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openSpanishReader(page);
    await tap(page, 0.5, 0.45);
    await expect(hint(page)).toHaveCount(0);

    const settings = toolbar(page).getByRole('button', { name: 'Ajustes', exact: true });
    await settings.click();
    const view = page.getByRole('dialog', { name: 'Vista' });
    await expect(view).toHaveCSS('opacity', '1');
    await page.screenshot({ path: testInfo.outputPath('vista.png') });
    await view.getByRole('button', { name: 'Mostrar zonas de toque' }).click();
    await expect(view).toHaveCount(0);
    await expect(toolbar(page)).toHaveCount(0);
    await expect(hint(page).locator('[data-hint-action="toggleChrome"]')).toHaveText('Controles');
    // It leaves on its own.
    await expect(hint(page)).toHaveCount(0, { timeout: 6_000 });

    await tap(page, 0.5, 0.45);
    await settings.click();
    await throughViewSheet(page);
    const sheet = page.getByRole('dialog', { name: 'Ajustes del lector' });
    await sheet
      .getByRole('radio', { name: /vertical|tira|webtoon/i })
      .first()
      .click();
    await sheet.getByRole('button', { name: 'Listo' }).click();
    await expect(hint(page)).toHaveText('Desliza para leer · toca el centro');
    const words = (await hint(page).locator('span').boundingBox())!;
    const deck = (await page.getByTestId('reader-chrome-plate-phone-deck').boundingBox())!;
    expect(words.y + words.height).toBeLessThan(deck.y);
    await page.screenshot({ path: testInfo.outputPath('hint-strip.png') });
  });
});
