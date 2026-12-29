import { expect } from '@playwright/test';
import { reloadDurable, test, waitForPingQuiet } from './helpers.js';

test('Given the space for covers, When the slider moves, Then it steps through real sizes and stays saved', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/settings/app');
  const space = page.getByRole('slider', { name: 'Space for covers and pages' });
  await expect(space).toHaveAttribute('aria-valuetext', '500 MB', { timeout: 30_000 });
  await expect(page.getByText(/ in use$/)).toBeVisible();
  await space.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(space).toHaveAttribute('aria-valuetext', '250 MB');
  await page.keyboard.press('End');
  await expect(space).toHaveAttribute('aria-valuetext', '10 GB');
  await page.keyboard.press('ArrowLeft');
  await expect(space).toHaveAttribute('aria-valuetext', '5 GB');
  await waitForPingQuiet(page);
  await reloadDurable(page);
  await expect(space).toHaveAttribute('aria-valuetext', '5 GB');
});
