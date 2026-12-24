import { expect, type Page } from '@playwright/test';

import {
  ONE_TITLE_GRID,
  openLibraryFilters,
  setLibraryLayout,
  test,
  waitForPingQuiet,
} from './helpers.js';

const MANGA_PATH = '/manga/dev-md-dc332d04-d3b0-413c-a767-70f5e451b031';

// Chromium cannot report env(safe-area-inset-*) from a desktop viewport, so the
// 44 px left/right hardware insets are emulated on the shell.
const SAFE_AREA_44 = '[data-app-shell]{padding-inline:44px}';

// One unbreakable word, no spaces to wrap at: the worst case for a localized title.
const LONG_TITLE = 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen';

test.describe.configure({ timeout: 120_000 });

async function saveFixtureTitle(page: Page): Promise<void> {
  await page.goto(MANGA_PATH);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library', { exact: true })).toBeVisible();
  await waitForPingQuiet(page);
}

/** The title's line, measured with the real title and with one that could never fit. */
async function measureTitleLine(page: Page, longTitle: string) {
  return page.evaluate((text) => {
    const heading = document.querySelector<HTMLElement>('[data-page-header] h1')!;
    const line = heading.parentElement!;
    const main = document.querySelector('main')!;
    const original = heading.textContent;
    const height = line.getBoundingClientRect().height;
    heading.textContent = text;
    const buttons = [...line.querySelectorAll('button')]
      .filter((b) => b.offsetParent !== null)
      .map((b) => b.getBoundingClientRect());
    const title = heading.getBoundingClientRect();
    const result = {
      grew: line.getBoundingClientRect().height - height,
      overflow: Math.max(
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
        main.scrollWidth - main.clientWidth,
      ),
      buttons: buttons.length,
      small: buttons.filter((b) => b.width < 44 || b.height < 44).length,
      outside: buttons.filter((b) => b.left < 0 || b.right > window.innerWidth).length,
      covered: buttons.filter((b) => b.left < title.right - 0.5 && b.right > title.left + 0.5)
        .length,
    };
    heading.textContent = original;
    return result;
  }, longTitle);
}

test('Given a title too long for any screen, When the width or direction changes, Then its icons stay whole on its line', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await saveFixtureTitle(page);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
  await page.addStyleTag({ content: SAFE_AREA_44 });
  for (const dir of ['ltr', 'rtl']) {
    await page.evaluate((value) => (document.documentElement.dir = value), dir);
    for (const [width, height] of [
      [320, 640],
      [390, 844],
      [844, 390],
      [1100, 900],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      const line = await measureTitleLine(page, LONG_TITLE);
      expect(line, `${dir} at ${width}px`).toEqual({
        grew: 0,
        overflow: 0,
        // A phone pulls to check for updates; wider screens have an icon for it.
        buttons: width < 600 ? 2 : 3,
        small: 0,
        outside: 0,
        covered: 0,
      });
    }
  }
});

test('Given the Filters sheet, When the order and layout change, Then neither counts as a filter and the layout holds', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await saveFixtureTitle(page);
  await page.goto('/library');
  await setLibraryLayout(page, 'Compact');
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toBeVisible();
  await expect(page.locator('[data-library-card]')).toHaveCount(1);
  await openLibraryFilters(page);
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Filters, 1 active' })).toBeVisible();
});

test('Given a library card, When hovered, Then it never lifts or shifts', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(MANGA_PATH);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library', { exact: true })).toBeVisible();
  await waitForPingQuiet(page);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(ONE_TITLE_GRID);
  const card = page.locator('[data-library-card] [data-manga-card] button').first();
  await expect(card).toBeVisible({ timeout: 20_000 });

  const identity = /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/;
  await card.hover();
  // Wait past any hover transition so an identity read cannot race an animation.
  await page.waitForTimeout(350);
  const normalHover = await card.evaluate((element) => getComputedStyle(element).transform);
  expect(normalHover).toMatch(identity);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(0, 0);
  await card.hover();
  await page.waitForTimeout(250);
  const hovered = await card.evaluate((element) => getComputedStyle(element).transform);
  expect(hovered).toMatch(identity);
});

test('Given reading progress, When the library renders, Then Continue reading shows it on the cover beside one clear action', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await saveFixtureTitle(page);
  await page.goto(MANGA_PATH);
  const chapter = page.getByRole('button', { name: /^Open Chapter 1\b/ }).first();
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 20_000 });
  await waitForPingQuiet(page);

  await page.goto('/library');
  const card = page.getByRole('region', { name: 'Continue reading' });
  // The stored page list gives the count, so the line names the page as well as the chapter.
  await expect(card).toContainText(/Chapter 1 · 1 \/ \d+/);
  const progress = card.getByRole('progressbar', { name: /reading progress/ });
  await expect(progress).toHaveCSS('height', '4px');
  const resume = card.getByRole('button', { name: /^Continue reading/ });
  await expect(resume).toHaveCSS('border-radius', '14px');
  await expect(resume).toHaveCSS('background-color', 'rgb(200, 38, 27)');
  expect((await resume.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
