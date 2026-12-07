import { expect } from '@playwright/test';
import { MANGADEX_APP_MANGA_ID, showReaderControls, stubCapableHardware, test } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

async function openReader(page: import('@playwright/test').Page) {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Ch\. 1 - The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await showReaderControls(page);
}

test('Given the reader chrome, Then it floats as inset 24px stage plates with neutral controls', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReader(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: testInfo.outputPath('reader-chrome-1440.png') });

  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  const stage = page.getByTestId('reader-surface');

  // The stage itself stays the reader's own setting: black here, independent of the app theme.
  await expect(stage).toHaveCSS('background-color', 'rgb(0, 0, 0)');

  // No ambient wash or cover glow inside the reader.
  await expect(page.locator('[data-ambient-backdrop]')).toHaveCount(0);
  await expect(page.locator('[data-cover-glow]')).toHaveCount(0);

  for (const testId of ['reader-chrome-stage', 'reader-chrome-plate-rail']) {
    const plate = page.getByTestId(testId);
    const surface = plate.locator('[data-glass-tier="stage"]');
    await expect(plate).toBeVisible();
    await expect(surface).toHaveCSS('border-radius', '24px');
    await expect(surface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.78)');
    await expect
      .poll(() => surface.evaluate((element) => getComputedStyle(element).backdropFilter))
      .not.toBe('none');
    // Inset: a floating plate, not the old full-bleed band.
    const box = await plate.boundingBox();
    if (box === null) throw new Error(`${testId} has no box`);
    expect(box.x).toBeGreaterThanOrEqual(16);
    expect(box.x + box.width).toBeLessThanOrEqual(1440 - 16);
  }
  // The two desktop plates do not span the whole viewport width.
  const topBox = await page.getByTestId('reader-chrome-stage').boundingBox();
  expect(topBox!.width).toBeLessThan(1440);

  // Neutral control hover: the dark stage plate fill, never a coral tint.
  const next = toolbar.getByRole('button', { name: 'Next page' });
  await next.hover();
  await expect
    .poll(() => next.evaluate((element) => getComputedStyle(element).backgroundColor))
    .toBe('rgba(20, 18, 16, 0.35)');

  // The progress rail keeps its neutral white fill and thumb.
  await expect(toolbar.getByTestId('reader-rail-fill')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  await expect(toolbar.getByTestId('reader-rail-thumb')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
});

test('Given a phone, Then the chrome keeps one inset stage plate and no coral', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openReader(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: testInfo.outputPath('reader-chrome-390.png') });

  const phonePlate = page.getByTestId('reader-chrome-plate-phone');
  const surface = phonePlate.locator('[data-glass-tier="stage"]');
  await expect(phonePlate).toBeVisible();
  await expect(surface).toHaveCSS('border-radius', '24px');
  const box = await phonePlate.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(16);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390 - 16);
  // The desktop split plates stay hidden at this width.
  await expect(page.getByTestId('reader-chrome-stage')).toBeHidden();
  await expect(page.getByTestId('reader-chrome-plate-rail')).toBeHidden();
});

test('Given reduced motion and solid transparency, Then the chrome still shows without coral', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReader(page);
  await page.evaluate(() => document.documentElement.setAttribute('data-transparency', 'solid'));

  const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
  await expect(toolbar).toHaveCSS('opacity', '1');
  const surface = page.getByTestId('reader-chrome-stage').locator('[data-glass-tier="stage"]');
  await expect(surface).toHaveCSS('border-radius', '24px');
  await expect
    .poll(() => surface.evaluate((element) => getComputedStyle(element).backdropFilter))
    .toBe('none');
  await expect
    .poll(() => surface.evaluate((element) => getComputedStyle(element).backgroundColor))
    .toBe('rgba(0, 0, 0, 0.88)');
  await expect(toolbar.getByRole('button', { name: 'Next page' })).toHaveCSS(
    'color',
    'rgb(255, 255, 255)',
  );
});
