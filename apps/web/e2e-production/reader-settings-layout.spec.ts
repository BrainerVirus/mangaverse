import { expect } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  settledBox,
  showReaderControls,
  switchToSpanish,
  test,
} from './helpers.js';

test.describe.configure({ timeout: 90_000 });

test('Given a phone width, the reader deck has 44px targets and one settings sheet for the rest', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await showReaderControls(page);

  // §7.6 phone layout: persistent top-left back pill + bottom thumb deck (chapters/settings,
  // filmstrip, and chapter steps).
  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  const exitPill = page.getByTestId('reader-exit').getByRole('button', {
    description: 'Closes the reader',
  });
  await expect(exitPill).toHaveAttribute('data-variant', 'pill');
  const controls = [
    toolbar.getByRole('button', { name: 'Previous chapter' }),
    toolbar.getByRole('button', { name: 'Settings', exact: true }),
    toolbar.getByRole('button', { name: 'Chapters and language' }),
    exitPill,
    toolbar.getByRole('button', { name: 'Next chapter' }),
    toolbar.getByRole('button', { name: 'Page 1', exact: true }),
  ];
  const bounds = await Promise.all(controls.map(settledBox));
  for (const box of bounds) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  const centre = (index: number) => bounds[index]!.y + bounds[index]!.height / 2;
  // Settings and chapters share the deck's top row; the chapter steps share the bottom one, and
  // the expanded back pill sits at the top-left of the stage.
  expect(Math.abs(centre(1) - centre(2))).toBeLessThanOrEqual(1);
  expect(centre(3)).toBeLessThan(centre(1));
  expect(Math.abs(centre(0) - centre(4))).toBeLessThanOrEqual(1);
  expect(centre(5)).toBeGreaterThan(centre(1));
  expect(centre(5)).toBeLessThan(centre(0));
  await expect(page.getByTestId('reader-phone-page-count')).toBeVisible();
  const plate = await settledBox(page.getByTestId('reader-chrome-plate-phone-deck'));
  expect(Math.abs(plate.x - (390 - plate.x - plate.width))).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('compact-reader-chrome.png') });

  const trigger = toolbar.getByRole('button', { name: 'Settings', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  // The gear opens the settings themselves, with no page or tap zone step before them.
  const dialog = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(dialog.getByRole('radio', { name: 'This title' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Show tap zones' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Maximize' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Mark chapter read' }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('button', { name: 'Mark chapter read' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('compact-reader-overflow.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('Given a tablet width, the title control shows the series over chapter, page and source', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await showReaderControls(page);

  const back = page.getByRole('button', { description: 'Closes the reader' });
  await expect(back).toHaveAccessibleName(/^.+ Ch\. 1 1 \/ 37 MangaDex$/);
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
  await page.getByRole('button', { name: /Capítulo 1 · The Summoner/ }).click();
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

for (const [device, viewport] of [
  ['phone', { width: 393, height: 852 }],
  ['tablet', { width: 834, height: 1112 }],
  ['desktop', { width: 1440, height: 900 }],
] as const) {
  test(`Given a ${device}, When settings open on a light and a dark background, Then the sheet keeps the reader's colors (#892)`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
    await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
    await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
      timeout: 30_000,
    });
    await showReaderControls(page);
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    await settings.click();
    const dialog = page.getByRole('dialog', { name: 'Reader settings' });
    const surface = dialog.locator('[data-sheet-surface="reader"]');
    const background = () => surface.evaluate((el) => getComputedStyle(el).backgroundColor);
    for (const name of ['Black', 'Stage', 'Graphite', 'Paper', 'White']) {
      await dialog
        .getByTestId('reader-background-swatches')
        .getByText(name, { exact: true })
        .click();
      await expect(dialog.getByRole('radio', { name, exact: true })).toBeChecked();
      // The stage fill, translucent or solid as the engine resolves the glass.
      expect(await background()).toMatch(/^rgba?\(16, 16, 18/);
    }
    await dialog.getByRole('radio', { name: 'White', exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`settings-${device}-white.png`) });
  });
}
