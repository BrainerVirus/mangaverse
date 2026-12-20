import { expect } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  settledBox,
  showReaderControls,
  switchToSpanish,
  test,
} from './helpers.js';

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
  // 44px controls. The title control is a tablet/desktop affordance; on phones
  // the floating round exit stays top-left while the chrome shows, too.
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
  await expect(
    page.getByTestId('reader-exit').getByRole('button', { name: 'Close reader' }),
  ).toBeVisible();
  // Symmetric inset plates: the same gap to both screen edges.
  for (const testId of ['reader-chrome-plate-phone-rail', 'reader-chrome-plate-phone-actions']) {
    const plate = await settledBox(page.getByTestId(testId));
    expect(Math.abs(plate.x - (390 - plate.x - plate.width))).toBeLessThanOrEqual(1);
  }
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

test('Given a tablet width, the title control shows the series over chapter, page and source', async ({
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
  await expect(back).toHaveAccessibleName(/^.+ Ch\. 1 · 1 \/ 37 · MangaDex$/);
  await expect(back.getByText('Ch. 1', { exact: true })).toBeVisible();
  await expect(back.getByTestId('reader-page-number')).toHaveText('1 / 37');
  await expect(back.getByTestId('reader-source')).toHaveText('MangaDex');
  // A plain control on the bar's plate: no nested glass, no chip.
  await expect(back.locator('xpath=ancestor-or-self::*[@data-glass-tier]')).toHaveCount(0);
  const box = await settledBox(back);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: testInfo.outputPath('tablet-reader-title.png') });
});

test('Given Spanish at 393x852, When the quick settings open, Then the reading mode tiles wrap their full labels without truncation', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 393, height: 852 });
  await switchToSpanish(page);
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Ch\. 1 - The Summoner/ }).click();
  // The chapter title is provider data and stays as stored.
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await page.keyboard.press('h');
  const toolbar = page.getByRole('toolbar', { name: 'Controles del lector' });
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Ajustes del lector' });
  await expect(sheet).toBeVisible();
  const modeGroup = sheet.getByRole('radiogroup', { name: 'Modo de lectura' });
  for (const name of ['De derecha a izquierda', 'De izquierda a derecha']) {
    const radio = modeGroup.getByRole('radio', { name });
    await expect(radio).toBeVisible();
    const label = radio.locator('span');
    await expect(label).toHaveText(name);
    const metrics = await label.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      whiteSpace: getComputedStyle(element).whiteSpace,
    }));
    expect(metrics.whiteSpace).toBe('normal');
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
  }
  await page.screenshot({ path: testInfo.outputPath('spanish-reading-mode.png') });
});
