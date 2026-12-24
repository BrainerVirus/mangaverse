import { expect, type Page } from '@playwright/test';
import {
  grayscalePng,
  MANGADEX_APP_MANGA_ID,
  showReaderControls,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDexImages } from './mangadex-route.js';

test.describe.configure({ timeout: 90_000 });

async function openQuickSettings(page: Page) {
  await showReaderControls(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  return page.getByRole('dialog', { name: 'Reader settings' });
}

test('Auto explains decoded page shape; changing or resetting each scope preserves the other', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await routeMangaDexImages(page, 'pages', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: grayscalePng(800, 4000),
    }),
  );
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
  await expect(page.getByTestId('reader-scroll-view')).toBeVisible({ timeout: 30_000 });
  const chapterUrl = page.url();

  const quick = await openQuickSettings(page);
  // The auto strip disables Layout as one dimmed group with its reason.
  await expect(quick.getByRole('radiogroup', { name: 'Page layout' })).toHaveCSS('opacity', '0.4');
  await expect(
    quick
      .getByRole('radiogroup', { name: 'Page layout' })
      .getByRole('radio', { name: 'Single', exact: true }),
  ).toBeDisabled();
  await quick.getByRole('link', { name: 'More settings' }).click();
  const mode = page.getByRole('group', { name: 'Reading mode values' });
  await expect(mode).toContainText('Stored global: Auto');
  await expect(mode).toContainText('Title override: Inherits global');
  await expect(mode).toContainText('Effective: Strip (page shape)');
  await expect(page.getByRole('group', { name: 'Page fit values' })).toContainText(
    'Effective: Fit width',
  );

  await page.getByRole('combobox', { name: 'Reading mode', exact: true }).click();
  await page.getByRole('option', { name: 'Left to right', exact: true }).click();
  await expect(mode).toContainText('Effective: Left to right (title override)');
  await waitForPingQuiet(page);
  await page.getByRole('link', { name: 'Back to chapter' }).click();
  await expect(page).toHaveURL(chapterUrl);
  await expect(page.getByTestId('reader-zoom-layer')).toBeVisible();
  const scoped = await openQuickSettings(page);
  const body = scoped.locator('[data-slot="sheet-body"]');
  const before = await body.boundingBox();
  await scoped.getByRole('radio', { name: 'All titles', exact: true }).click();
  expect(await body.boundingBox()).toEqual(before);
  // Left-to-right paged reading enables Layout again.
  await expect(scoped.getByRole('radiogroup', { name: 'Page layout' })).toHaveCSS('opacity', '1');
  await scoped.getByRole('radio', { name: 'Right to left', exact: true }).click();
  await scoped.getByRole('link', { name: 'More settings' }).click();
  await expect(mode).toContainText('Stored global: Right to left');
  await expect(mode).toContainText('Title override: Left to right');
  await expect(mode).toContainText('Effective: Left to right (title override)');
  await page.screenshot({ path: testInfo.outputPath('reader-three-settings-layers.png') });

  await page.getByRole('button', { name: 'Reset title settings' }).click();
  await expect(mode).toContainText('Title override: Inherits global');
  await expect(mode).toContainText('Stored global: Right to left');
  await expect(mode).toContainText('Effective: Strip (page shape)');
  await waitForPingQuiet(page);
  await page.reload();
  await expect(mode).toContainText('Effective: Strip (page shape)');

  await page.goto('/settings/reader');
  const globalMode = page.getByRole('combobox', { name: 'Reading mode' });
  // The trigger's text also holds its chevron glyph.
  await expect(globalMode).toContainText('Right to left');
  await page.getByRole('button', { name: 'Reset global settings' }).click();
  await expect(globalMode).toContainText('Auto');
  await waitForPingQuiet(page);
  await page.goto(chapterUrl);
  await expect(page.getByTestId('reader-scroll-view')).toBeVisible();
});

test('Given title and global choices, When the quick panel resets the title, Then a queued title edit is dropped and the defaults are kept', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });

  const quick = await openQuickSettings(page);
  await quick.getByRole('radio', { name: 'All titles', exact: true }).click();
  await expect(quick).toContainText(
    'Changes your defaults for every title. Title overrides still win.',
  );
  await expect(quick.getByRole('button', { name: /reset/i })).toHaveCount(0);
  await quick.getByRole('radio', { name: 'Fit height', exact: true }).click();
  await waitForPingQuiet(page);

  await quick.getByRole('radio', { name: 'This title', exact: true }).click();
  await quick.getByRole('radio', { name: 'Original size', exact: true }).click();
  // Pressed before the coalesced title write fires: the reset must drop it.
  await quick.getByRole('button', { name: 'Reset title settings' }).click();
  await expect(quick.getByRole('radio', { name: 'Fit height', checked: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('quick-title-reset.png') });
  await waitForPingQuiet(page);

  await quick.getByRole('link', { name: 'More settings' }).click();
  const fit = page.getByRole('group', { name: 'Page fit values' });
  await expect(fit).toContainText('Title override: Inherits global');
  await expect(fit).toContainText('Stored global: Fit height');
  await page.reload();
  await expect(fit).toContainText('Title override: Inherits global');
  await expect(fit).toContainText('Stored global: Fit height');
});

test('Given a queued global choice, When the quick panel resets the title, Then the screen shows the new global value', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });

  const quick = await openQuickSettings(page);
  // Durable values first: global Fit height, title Original size.
  await quick.getByRole('radio', { name: 'All titles', exact: true }).click();
  await quick.getByRole('radio', { name: 'Fit height', exact: true }).click();
  await waitForPingQuiet(page);
  await quick.getByRole('radio', { name: 'This title', exact: true }).click();
  await quick.getByRole('radio', { name: 'Original size', exact: true }).click();
  await waitForPingQuiet(page);

  // Queue a global change, then reset the title before the global write fires.
  await quick.getByRole('radio', { name: 'All titles', exact: true }).click();
  await quick.getByRole('radio', { name: 'Fit screen', exact: true }).click();
  await quick.getByRole('radio', { name: 'This title', exact: true }).click();
  await quick.getByRole('button', { name: 'Reset title settings' }).click();
  await waitForPingQuiet(page);

  // The reset flushes the global edit first: the screen must show Fit screen,
  // not the previous global Fit height that a racing refetch would paint.
  await expect(quick.getByRole('radio', { name: 'Fit screen', checked: true })).toBeVisible();
  await expect(quick.getByRole('radio', { name: 'Fit height', checked: true })).toHaveCount(0);

  await quick.getByRole('link', { name: 'More settings' }).click();
  const fit = page.getByRole('group', { name: 'Page fit values' });
  await expect(fit).toContainText('Title override: Inherits global');
  await expect(fit).toContainText('Stored global: Fit screen');
});
