import { expect } from '@playwright/test';

import {
  MANGADEX_APP_MANGA_ID,
  currentPing,
  openCommandPalette,
  test,
  waitForNewPing,
} from './helpers.js';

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

test('Given single-key shortcuts are suspended from App settings, When shell and reader keys are pressed, Then character shortcuts stop while Mod+K, Mod+B, arrows and persisted restore work', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto('/settings/app');
  await expect(page.getByRole('heading', { name: 'App settings', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const toggle = page.getByRole('switch', { name: 'Suspend single-key shortcuts' });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole('heading', { name: 'Accessibility', level: 2 })).toBeVisible();
  const beforeOn = await currentPing(page);
  await toggle.click();
  await expect(toggle).toBeChecked();
  await waitForNewPing(page, beforeOn);

  // Character shortcuts are suspended across the shell.
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
  await page.keyboard.press('/');
  await expect(page).toHaveURL(/\/settings\/app$/);
  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(page).toHaveURL(/\/settings\/app$/);

  // Modified chords keep working.
  const palette = await openCommandPalette(page);
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  const sidebar = page.locator('aside:not([data-tablet-rail])');
  await expect(sidebar).toBeVisible();
  await page.keyboard.press('ControlOrMeta+b');
  await expect(sidebar).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+b');
  await expect(sidebar).toBeVisible();

  // Reader character bindings are suspended; arrows still navigate.
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  await page.keyboard.press('h');
  await expect(toolbar).toHaveCount(0);
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
  await page.keyboard.press(' ');
  await expect(page.getByText('1 / 37')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('2 / 37')).toBeVisible();

  // A document load keeps the persisted value; turning it off restores shortcuts live.
  await page.goto('/settings/app');
  const persisted = page.getByRole('switch', { name: 'Suspend single-key shortcuts' });
  await expect(persisted).toBeChecked({ timeout: 30_000 });
  const beforeOff = await currentPing(page);
  await persisted.click();
  await expect(persisted).not.toBeChecked();
  await waitForNewPing(page, beforeOff);
  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(page).toHaveURL(/\/library$/, { timeout: 20_000 });
  await page.keyboard.press('?');
  const shortcutsHelp = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(shortcutsHelp).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(shortcutsHelp).toBeHidden();
});
