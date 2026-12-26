import { expect, type Page } from '@playwright/test';

import { openLibraryFilters, test, waitForPingQuiet, startLibrarySelection } from './helpers.js';
import { seedShelves, seedTitle } from './library-seed.js';
import { observeLayoutShift, readShifts, sumShifts } from './loading-shift.js';

/**
 * Library smart shelves (#773): one title to read, up to three with new chapters, then all saved.
 * A shelf with nothing in it is not there, no title is in both of the first two, and nothing moves
 * once it has painted.
 */

test.describe.configure({ timeout: 180_000 });

/** Saves a frame when LIBRARY_SHOT_DIR is set; the suite itself does not depend on the files. */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.LIBRARY_SHOT_DIR;
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png` });
}

/** Opens the library in a fresh document with the shift observer on, and lets it settle. */
async function openLibrary(page: Page, titles: number): Promise<void> {
  await page.goto('/library');
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible({
    timeout: 30_000,
  });
  if (titles > 0) {
    await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
  }
  await page.waitForTimeout(1_200);
}

const headings = (page: Page) => page.locator('main h2:visible').allTextContents();
const lead = (page: Page) => page.getByRole('region', { name: /^(Continue|Start) reading$/ });
const fresh = (page: Page) => page.getByRole('region', { name: 'New chapters', exact: true });

/** Records where the first shelf's cover is held while the rows load, before anything is loaded. */
async function watchPlaceholder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const look = () => {
      const cover = document.querySelector('[data-library-loading] .aspect-2\\/3');
      if (cover !== null)
        Object.assign(window, { placeholderTop: cover.getBoundingClientRect().top });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

async function expectFits(page: Page): Promise<void> {
  const wide = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    const main = document.querySelector('main');
    return Math.max(
      document.documentElement.scrollWidth - limit,
      (main?.scrollWidth ?? 0) - (main?.clientWidth ?? 0),
    );
  });
  expect(wide).toBeLessThanOrEqual(0);
}

const WIDTHS = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 834, height: 1112 },
  { width: 1440, height: 900 },
] as const;

const CASES = [
  { titles: 1, reading: 1, shelves: ['Continue reading', 'You might like'] },
  { titles: 1, reading: 0, shelves: ['You might like'] },
  { titles: 5, reading: 2, shelves: ['Continue reading', 'New chapters', 'All saved'] },
  { titles: 200, reading: 3, shelves: ['Continue reading', 'New chapters', 'All saved'] },
] as const;

for (const plan of CASES) {
  test(`Given ${plan.titles} saved titles with ${plan.reading} in progress, When the library opens, Then only the shelves with titles show, none repeats a title and nothing moves`, async ({
    page,
    localQuickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedShelves(page, plan);
    await observeLayoutShift(page);
    await watchPlaceholder(page);

    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      await openLibrary(page, plan.titles);
      await shot(page, `${plan.titles}-${plan.reading}-${size.width}`);

      await expect.poll(() => headings(page)).toEqual(plan.shelves);
      // One title to read, and none of the new-chapter rows repeats it.
      await expect(lead(page)).toContainText(seedTitle(0));
      if (plan.titles > 1) {
        await expect(fresh(page).getByRole('listitem')).toHaveCount(3);
        await expect(fresh(page)).not.toContainText(seedTitle(0));
      } else {
        await expect(page.getByRole('region', { name: 'Library titles' })).toHaveCount(0);
      }
      await expect(
        lead(page).getByRole('button', { name: /^(Continue|Start) reading/ }),
      ).toBeInViewport({ ratio: 1 });
      await expectFits(page);

      // The placeholder's first cover waits where the loaded one lands. A title of two lines beside
      // a wrapped button (320px) makes the card a little taller, and its cover is centred.
      const [held, landed] = await page.evaluate(() => [
        (window as { placeholderTop?: number }).placeholderTop,
        document.querySelector('main section[aria-label] .aspect-2\\/3')?.getBoundingClientRect()
          .top,
      ]);
      test.info().annotations.push({
        type: 'placeholder',
        description: `${plan.titles}-${plan.reading} ${size.width}: ${held} -> ${landed}`,
      });
      if (held !== undefined && landed !== undefined && plan.reading > 0) {
        expect(Math.abs(held - landed)).toBeLessThanOrEqual(2);
      }

      const shifts = await readShifts(page);
      const moved = sumShifts(shifts);
      test.info().annotations.push({ type: 'library-cls', description: `${size.width}: ${moved}` });
      expect(moved, JSON.stringify(shifts)).toBe(0);
    }
  });
}

test('Given an empty library, When it opens, Then no shelf, search or filter shows and one action leads to Discover', async ({
  page,
  localQuickOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await observeLayoutShift(page);
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    await openLibrary(page, 0);
    await expect(page.getByRole('button', { name: 'Go to Discover' })).toBeInViewport();
    await shot(page, `0-${size.width}`);
    for (const name of ['Continue reading', 'Start reading', 'New chapters']) {
      await expect(page.getByRole('region', { name, exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole('heading', { name: 'All saved', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Search library' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Filters/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Check for updates/ })).toHaveCount(0);
    await expectFits(page);
    const shifts = await readShifts(page);
    expect(sumShifts(shifts), JSON.stringify(shifts)).toBe(0);
  }
});

test('Given a phone, When search, filters, selection and a card menu are used, Then each works from its icon', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await seedShelves(page, { titles: 5, reading: 0 });
  await openLibrary(page, 5);
  const cards = page.locator('[data-library-card]');
  await expect(cards).toHaveCount(5);

  // Search opens under the title with the keyboard ready, and closing it brings the titles back.
  const search = page.getByRole('button', { name: 'Search library' });
  await search.click();
  const field = page.getByRole('searchbox', { name: 'Search library' });
  await expect(field).toBeFocused();
  await field.fill('Seed Title 003');
  await expect(cards).toHaveCount(1);
  await shot(page, 'phone-search');
  await search.click();
  await expect(field).toHaveCount(0);
  await expect(cards).toHaveCount(5);

  // Order and layout live in the filter sheet.
  await openLibraryFilters(page);
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await shot(page, 'phone-filters');
  await sheet.getByRole('radio', { name: 'List', exact: true }).click();
  await expect(sheet.getByRole('combobox', { name: 'Sort library' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Save view' })).toBeVisible();
  await sheet.getByRole('radio', { name: 'Grid', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  // Covers in All saved show their chapter count and use 8px phone margins (F8, F9).
  await expect(cards.first()).toContainText('3 ch.');
  const firstCardBox = await cards.first().boundingBox();
  expect(firstCardBox).not.toBeNull();
  expect(firstCardBox!.x).toBeGreaterThanOrEqual(7);
  expect(firstCardBox!.x).toBeLessThanOrEqual(9);

  // "Select titles" from the filter sheet, and held-title plain five-row list on a saved card.
  await startLibrarySelection(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Bulk edit' })).toHaveCount(0);
  await cards
    .first()
    .getByRole('button', { name: /^More actions for/ })
    .click();
  await shot(page, 'phone-card-menu');
  const cardSheet = page.getByRole('dialog');
  await expect(cardSheet.locator('[data-slot="action-menu-peek"]')).toHaveCount(0);
  await expect(cardSheet.locator('[data-slot="action-menu-tile"]')).toHaveCount(0);
  await expect(cardSheet.locator('[data-slot="action-menu-row"]')).toHaveText([
    'Continue reading',
    'Download',
    'Mark as read',
    'Share',
    'Remove from library',
  ]);
  await cardSheet
    .locator('[data-slot="action-menu-row"]')
    .filter({ hasText: 'Mark as read' })
    .click();
  await expect(cardSheet).toHaveCount(0);
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: 'Marked as read' }),
  ).toBeVisible({
    timeout: 10_000,
  });

  // Starting a title opens its first unread chapter in the reader.
  await page
    .getByRole('region', { name: 'Start reading' })
    .getByRole('button', { name: /^Start reading Seed/ })
    .click();
  await expect(page).toHaveURL(/\/reader\/seed-ch-/, { timeout: 20_000 });
});

/** The languages with the longest labels, each in a different theme. */
const LOOKS = [
  { locale: 'de', themeId: 'hanko-pop', dark: false },
  { locale: 'es', themeId: 'sumi-tone', dark: true },
  { locale: 'fr', themeId: 'gekiga', dark: true },
  { locale: 'id', themeId: 'mecha-draft', dark: true },
  // The widest title in the widest display face.
  { locale: 'id', themeId: 'hanko-pop', dark: false },
] as const;

test.describe('on a small touch phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  for (const look of LOOKS) {
    test(`Given ${look.locale} in ${look.themeId}, When the last check was a while ago, Then every label fits at 320px`, async ({
      page,
      localQuickOnboarding,
      mockMangaDex,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await seedShelves(page, { titles: 5, reading: 1, look });
      await page.goto('/library');
      await expect(page.locator('html')).toHaveAttribute('lang', look.locale, { timeout: 30_000 });
      await expect(page.locator('main h2:visible')).toHaveCount(3, { timeout: 30_000 });

      // The phone's check, without a pull, is at the end of the filter sheet.
      const sheet = page.getByRole('dialog');
      const openSheet = () => page.locator('main button:has(svg.lucide-funnel)').tap();
      await openSheet();
      await sheet.locator('button:has(svg.lucide-rotate-cw)').tap();
      await expect(sheet).toHaveCount(0);
      await expect(page.locator('[data-sonner-toast]')).toBeVisible({ timeout: 60_000 });
      await waitForPingQuiet(page);
      await page.clock.setFixedTime(Date.now() + 23 * 3_600_000);
      await page.reload();
      await expect(page.locator('main h2:visible')).toHaveCount(3, { timeout: 30_000 });
      await shot(page, `look-${look.locale}-${look.themeId}`);

      const clipped = () =>
        page.evaluate(() => {
          const labels = document.querySelectorAll<HTMLElement>(
            'main h1, main h2, main button, main button .truncate:not(li *), [role="dialog"] button',
          );
          return [...labels]
            .filter(
              (label) =>
                label.offsetParent !== null && label.closest('ul, [data-library-card]') === null,
            )
            .filter((label) => label.scrollWidth > label.clientWidth + 1)
            .map((label) => label.textContent);
        });
      expect(await clipped()).toEqual([]);
      await expectFits(page);
      await openSheet();
      await expect(sheet.getByText(/23/)).toBeVisible();
      await sheet.getByText(/23/).scrollIntoViewIfNeeded();
      await shot(page, `look-sheet-${look.locale}-${look.themeId}`);
      expect(await clipped()).toEqual([]);
    });
  }
});
