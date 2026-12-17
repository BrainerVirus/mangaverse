import { expect } from '@playwright/test';

import { openCommandPalette, test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

test('Given the shell, When a navigation command runs from the palette, Then the app navigates', async ({
  page,
  quickOnboarding,
}) => {
  await expect(page).toHaveURL(/\/library/);

  const palette = await openCommandPalette(page);

  await page.getByLabel('Search commands').fill('discover');
  await expect(palette.getByRole('option', { name: 'Go to Discover', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/discover/, { timeout: 20_000 });
  await expect(palette).toBeHidden();
});

test('Given the palette is open, When Escape is pressed, Then it closes without navigating', async ({
  page,
  quickOnboarding,
}) => {
  await expect(page).toHaveURL(/\/library/);

  const palette = await openCommandPalette(page);

  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(/\/library/);
});

test('Given the shell, When Mod+B is pressed, Then the sidebar toggles once and is ignored while the palette is open', async ({
  page,
  quickOnboarding,
}) => {
  await expect(page).toHaveURL(/\/library/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const sidebar = page.locator('aside:not([data-tablet-rail])');
  await expect(sidebar).toBeVisible();

  await page.keyboard.press('ControlOrMeta+b');
  await expect(sidebar).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+b');
  await expect(sidebar).toBeVisible();

  const palette = await openCommandPalette(page);
  await page.keyboard.press('ControlOrMeta+b');
  await expect(sidebar).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();

  await page.keyboard.press('ControlOrMeta+b');
  await expect(sidebar).toHaveCount(0);
});
