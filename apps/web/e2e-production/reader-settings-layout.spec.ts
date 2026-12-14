import { expect } from '@playwright/test';
import { MANGADEX_APP_MANGA_ID, settledBox, showReaderControls, test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

test('Given a phone width, the reader chrome is two bottom rows with 44px targets and accessible overflow', async ({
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

  // §7.6 phone chrome: row 1 is the rail with its counter; row 2 holds the five
  // 44px controls. The title back pill is a desktop/tablet affordance; on phones
  // the Chapters control exits, and the hidden-chrome round exit stays top-left.
  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  const controls = [
    toolbar.getByRole('button', { name: 'Previous chapter' }),
    toolbar.getByRole('button', { name: 'Settings', exact: true }),
    toolbar.getByRole('button', { name: 'Chapters' }),
    toolbar.getByRole('button', { name: 'More reader controls' }),
    toolbar.getByRole('button', { name: 'Next chapter' }),
    toolbar.getByRole('slider', { name: 'Page slider' }),
  ];
  const bounds = await Promise.all(controls.map(settledBox));
  for (const box of bounds) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  // The five buttons share one row; the rail row sits above them.
  const buttonCenters = bounds.slice(0, 5).map((box) => box.y + box.height / 2);
  expect(Math.max(...buttonCenters) - Math.min(...buttonCenters)).toBeLessThanOrEqual(1);
  expect(bounds[5]!.y).toBeLessThan(bounds[0]!.y);
  await expect(page.getByTestId('reader-phone-page-count')).toBeVisible();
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

test('Given a tablet width, the back pill keeps the full series and chapter label', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Ch\. 1 - The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await showReaderControls(page);

  const back = page
    .getByRole('toolbar', { name: 'Reader controls' })
    .getByRole('button', { description: 'Closes the reader' });
  await expect(back).toHaveAccessibleName(/ · Ch\. 1 - The Summoner$/);
  await expect(back.getByText(/ · Ch\. 1 - The Summoner$/)).toBeVisible();
  await expect(back.getByText(/^Ch\. 1 · /)).toBeHidden();
  const box = await settledBox(back);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: testInfo.outputPath('tablet-reader-back-pill.png') });
});
