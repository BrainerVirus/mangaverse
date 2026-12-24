import { expect, type Page } from '@playwright/test';

import { test, waitForPingQuiet, ONE_TITLE_GRID } from './helpers.js';

/** Remove now lives in the hero overflow menu (proposal §3.5) — a menu on a fine pointer,
 * a bottom sheet of rows on a coarse/phone one. Both presentations share the row marker. */
async function openDetailMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: `More actions for ${TITLE}` }).click();
}

function overflowAction(page: Page, name: string) {
  return page
    .getByRole('menuitem', { name, exact: true })
    .or(page.locator('[data-slot="action-menu-row"]').filter({ hasText: new RegExp(`^${name}$`) }));
}

test.describe.configure({ timeout: 90_000 });

const MANGA_PATH = '/manga/dev-md-dc332d04-d3b0-413c-a767-70f5e451b031';
const TITLE = 'Kuro no Shoukanshi';

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('Given a provider manga, When it is added, favorited and removed, Then every change survives a reload', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible();
  await openDetailMenu(page);
  await expect(overflowAction(page, 'Remove from library')).toBeVisible();
  await page.keyboard.press('Escape');
  await waitForPingQuiet(page);

  await page.reload();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('In library')).toBeVisible();
  await openDetailMenu(page);
  await expect(overflowAction(page, 'Remove from library')).toBeVisible();
  await page.keyboard.press('Escape');

  const favorite = page.getByRole('button', { name: 'Favorite', exact: true });
  await favorite.click();
  await expect(page.getByRole('button', { name: 'Favorited', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await waitForPingQuiet(page);

  await page.goto(ONE_TITLE_GRID);
  // The first shelf also names the title; target the grid card itself.
  const card = page
    .locator('[data-library-card] [data-manga-card]')
    .filter({ hasText: TITLE })
    .first();
  await expect(card.getByRole('button').first()).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(
    page
      .locator('[data-library-card] [data-manga-card]')
      .filter({ hasText: TITLE })
      .first()
      .getByRole('button')
      .first(),
  ).toBeVisible({ timeout: 20_000 });

  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  await openDetailMenu(page);
  await expect(overflowAction(page, 'Remove from library')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Favorited', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await openDetailMenu(page);
  await overflowAction(page, 'Remove from library').click();
  await expect(page.getByText(`Remove “${TITLE}” from your library?`)).toBeVisible();
  await page.getByRole('button', { name: 'Keep in library' }).click();
  await expect(page.getByText('In library', { exact: true })).toBeVisible();

  await openDetailMenu(page);
  await overflowAction(page, 'Remove from library').click();
  await page.getByRole('button', { name: 'Remove title' }).click();
  await expect(page.getByRole('button', { name: 'Add to library' })).toBeVisible();
  await waitForPingQuiet(page);

  await page.reload();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Add to library' })).toBeVisible();
  await expect(page.getByText('In library')).toHaveCount(0);

  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Your shelf is empty' })).toBeVisible({
    timeout: 20_000,
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Your shelf is empty' })).toBeVisible({
    timeout: 20_000,
  });
});
