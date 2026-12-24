import { expect, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, test, waitForPingQuiet, ONE_TITLE_GRID } from './helpers.js';

/** Overflow actions render as a menu on a fine pointer and as sheet rows on a phone. */
function overflowAction(page: Page, name: string) {
  return page
    .getByRole('menuitem', { name, exact: true })
    .or(page.locator('[data-slot="action-menu-row"]').filter({ hasText: new RegExp(`^${name}$`) }));
}

async function openDetailMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: `More actions for ${TITLE}` }).click();
}

test.describe.configure({ timeout: 90_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const TITLE = 'Kuro no Shoukanshi';

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

for (const width of [390, 1440]) {
  test(`Given a detail page at ${width}px, Then provider, chapter, cover and shortcut controls work`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto(MANGA_PATH);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
    expect(mockMangaDex.count).toBeGreaterThan(0);

    // Providers: one attached mapping is both the default and the current view.
    await page.getByRole('tab', { name: 'Sources' }).click();
    const providers = page.getByRole('region', { name: 'Providers' });
    await expect(providers.getByText('MangaDex', { exact: true })).toBeVisible();
    await expect(providers.getByText('Default', { exact: true })).toBeVisible();
    await expect(providers.getByText('Viewing', { exact: true })).toBeVisible();
    await expect(providers.getByText(MANGADEX_APP_MANGA_ID.replace('dev-md-', ''))).toBeVisible();

    // Read state: mark the chapter read, then unread, and survive a reload.
    // (Read state lives in the chapter row's overflow menu now — two tab stops per row.)
    await page.getByRole('tab', { name: 'Chapters' }).click();
    await page
      .getByRole('button', { name: /^More actions for chapter/ })
      .first()
      .click();
    await overflowAction(page, 'Mark read').click();
    await expect(page.getByTestId('chapter-summary')).toHaveText('All chapters read.');
    await page
      .getByRole('button', { name: /^More actions for chapter/ })
      .first()
      .click();
    await expect(overflowAction(page, 'Mark unread')).toBeVisible();
    await page.keyboard.press('Escape');
    await waitForPingQuiet(page);

    await page.reload();
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
    await page
      .getByRole('button', { name: /^More actions for chapter/ })
      .first()
      .click();
    await expect(overflowAction(page, 'Mark unread')).toBeVisible();
    await overflowAction(page, 'Mark unread').click();
    await expect(page.getByTestId('chapter-summary')).toContainText('1 unread');
    await waitForPingQuiet(page);

    // Custom cover: set a real URL through the dialog, then reset it.
    const detailCover = page.locator(`img[alt="${TITLE}"]`).first();
    await expect(detailCover).toHaveAttribute('src', /^blob:/);
    const providerCoverSrc = await detailCover.getAttribute('src');
    await openDetailMenu(page);
    await overflowAction(page, 'Custom cover').click();
    // At phone width the overflow is a sheet whose closing dialog lingers a beat beside
    // the cover dialog: scope to the dialog that holds the cover field.
    const coverDialog = page
      .getByRole('dialog')
      .filter({ has: page.getByLabel('Cover image URL') });
    await expect(coverDialog).toBeVisible();
    await coverDialog.getByLabel('Cover image URL').fill('not-a-url');
    await coverDialog.getByRole('button', { name: 'Save cover' }).click();
    await expect(coverDialog.getByRole('alert')).toHaveText('Enter a valid cover image URL.');
    await coverDialog
      .getByLabel('Cover image URL')
      .fill('https://uploads.mangadex.org/covers/custom.jpg');
    await coverDialog.getByRole('button', { name: 'Save cover' }).click();
    await openDetailMenu(page);
    await expect(overflowAction(page, 'Change cover')).toBeVisible();
    await page.keyboard.press('Escape');
    // The custom blob must replace the provider blob, not just sit beside it.
    await expect(detailCover).not.toHaveAttribute('src', providerCoverSrc ?? '');
    await expect(detailCover).toHaveAttribute(
      'data-cover-url',
      'https://uploads.mangadex.org/covers/custom.jpg',
    );

    // The library card must paint the same override, not just the detail page.
    await page.getByRole('button', { name: 'Add to library' }).click();
    await expect(page.getByText('In library')).toBeVisible();
    await waitForPingQuiet(page);
    await page.goto(ONE_TITLE_GRID);
    const cardCover = page.locator('[data-manga-card] img[data-cover-url]').first();
    await expect(cardCover).toHaveAttribute('src', /^blob:/);
    await expect(cardCover).toHaveAttribute(
      'data-cover-url',
      'https://uploads.mangadex.org/covers/custom.jpg',
    );

    await page.goto(MANGA_PATH);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
    await openDetailMenu(page);
    await expect(overflowAction(page, 'Change cover')).toBeVisible();
    await page.keyboard.press('Escape');
    await waitForPingQuiet(page);
    await page.reload();
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
    await openDetailMenu(page);
    await expect(overflowAction(page, 'Change cover')).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    const reloadedCover = page.locator(`img[alt="${TITLE}"]`).first();
    await expect(reloadedCover).toHaveAttribute('src', /^blob:/);
    await expect(reloadedCover).toHaveAttribute(
      'data-cover-url',
      'https://uploads.mangadex.org/covers/custom.jpg',
    );
    await openDetailMenu(page);
    await overflowAction(page, 'Change cover').click();
    await page.getByRole('button', { name: 'Reset to provider cover' }).click();
    await openDetailMenu(page);
    await expect(overflowAction(page, 'Custom cover')).toBeVisible();
    await page.keyboard.press('Escape');

    // Shortcuts carry the context the destination pages need.
    await openDetailMenu(page);
    await overflowAction(page, 'Migrate').click();
    await expect(page).toHaveURL(/\/advanced\/migration\?/, { timeout: 20_000 });
    const migrationUrl = new URL(page.url());
    expect(migrationUrl.searchParams.get('ids')).toBe(JSON.stringify([MANGADEX_APP_MANGA_ID]));
    expect(migrationUrl.searchParams.get('source')).toBe('mangadex');
    await expect(page.getByLabel('Source provider')).toContainText(/MangaDex/i);
    // The hand-off binds this title. Candidates only render on the Titles step
    // after Continue, so the source step's selection summary is the proof here.
    await expect(page.getByText('1 selected title')).toBeVisible();

    await page.goto(MANGA_PATH);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
    await openDetailMenu(page);
    await overflowAction(page, 'Provider settings').click();
    await expect(page).toHaveURL(/\/extensions\/mangadex/);

    await page.goto(MANGA_PATH);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
    await openDetailMenu(page);
    await overflowAction(page, 'Reader settings').click();
    await expect(page).toHaveURL(new RegExp(`/settings/reader\\?title=${MANGADEX_APP_MANGA_ID}`));
    await expect(page.getByRole('button', { name: 'Reset title settings' })).toBeVisible();

    // The layout stays inside the viewport at both widths.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
