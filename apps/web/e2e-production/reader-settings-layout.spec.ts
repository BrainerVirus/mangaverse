import { expect } from '@playwright/test';
import { MANGADEX_APP_MANGA_ID, settledBox, showReaderControls, test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

test('Given a phone width, the reader has one toolbar row with 44px targets and accessible overflow', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Ch\. 1 - The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await showReaderControls(page);

  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  const controls = [
    toolbar.getByRole('button', { description: 'Closes the reader' }),
    toolbar.getByRole('button', { name: 'Settings', exact: true }),
    toolbar.getByRole('button', { name: 'More reader controls' }),
    toolbar.getByRole('slider', { name: 'Page slider' }),
  ];
  const bounds = await Promise.all(controls.map(settledBox));
  for (const box of bounds) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  const centers = bounds.map((box) => box.y + box.height / 2);
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('compact-reader-chrome.png') });

  const overflow = toolbar.getByRole('button', { name: 'More reader controls' });
  await overflow.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Chapter actions' });
  await expect(dialog.getByRole('button', { name: 'Maximize' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Mark chapter read' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Single', pressed: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('compact-reader-overflow.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(overflow).toBeFocused();
});
