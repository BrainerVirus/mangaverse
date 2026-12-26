import { expect, type Page } from '@playwright/test';

import { test, waitForPingQuiet } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

interface MutedMeasurement {
  muted: string;
  background: string;
  ratio: number;
}

/**
 * Reads the applied `--muted-foreground` and `--background` from the document root
 * and computes their WCAG 2 contrast ratio. Polls until the theme layer has painted
 * the expected muted value instead of assuming the effect already ran.
 */
async function expectMutedContrast(page: Page, expectedMuted: string): Promise<MutedMeasurement> {
  const measure = () =>
    page.evaluate<MutedMeasurement>(() => {
      const style = getComputedStyle(document.documentElement);
      const read = (name: string) => style.getPropertyValue(name).trim();
      const muted = read('--muted-foreground');
      const background = read('--background');
      const channel = (value: number) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      const luminance = (hex: string) => {
        const rgb = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16));
        return 0.2126 * channel(rgb[0]!) + 0.7152 * channel(rgb[1]!) + 0.0722 * channel(rgb[2]!);
      };
      const first = luminance(muted);
      const second = luminance(background);
      const high = Math.max(first, second);
      const low = Math.min(first, second);
      return { muted, background, ratio: (high + 0.05) / (low + 0.05) };
    });

  await expect.poll(async () => (await measure()).muted).toBe(expectedMuted);
  const measurement = await measure();
  expect(
    measurement.ratio,
    `${measurement.muted} on ${measurement.background}`,
  ).toBeGreaterThanOrEqual(4.5);
  return measurement;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('Given the theme editor, When a custom theme is saved, duplicated and deleted, Then every change survives a reload', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/theme/editor');
  await expect(page.getByRole('heading', { name: 'Theme editor' })).toBeVisible({
    timeout: 30_000,
  });

  const name = page.getByLabel('Theme name');
  await expect(name).toBeEditable();
  await name.fill('E2E Custom');

  await expect(page.getByRole('tab', { name: 'Guided' })).toBeVisible();
  await page.getByRole('tab', { name: 'Advanced' }).click();
  await expect(page.getByTestId('theme-advanced-editor')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('tab', { name: 'Guided' }).click();

  await page.evaluate(() => {
    const target = window as unknown as { __savingFlashed?: boolean };
    target.__savingFlashed = false;
    const observer = new MutationObserver(() => {
      if (document.body.innerText.includes('Saving…')) target.__savingFlashed = true;
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    window.setTimeout(() => observer.disconnect(), 1_500);
  });
  await page.getByRole('button', { name: 'Save theme' }).click();
  await page.waitForTimeout(250);
  const flashed = await page.evaluate(
    () => (window as unknown as { __savingFlashed?: boolean }).__savingFlashed === true,
  );
  expect(flashed).toBe(false);
  await expect(page.getByRole('button', { name: 'Delete E2E Custom' })).toBeVisible({
    timeout: 20_000,
  });
  await waitForPingQuiet(page);

  // The gallery reads the themes table, so a card after reload proves the row
  // outlived the in-memory draft.
  await page.goto('/theme');
  await expect(page.getByRole('button', { name: 'Select E2E Custom theme' })).toBeVisible({
    timeout: 20_000,
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Select E2E Custom theme' })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole('button', { name: 'Edit E2E Custom theme' }).click();
  await expect(page.getByRole('heading', { name: 'Theme editor' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByLabel('Theme name')).toHaveValue('E2E Custom');

  await page.getByRole('button', { name: 'Duplicate E2E Custom' }).click();
  await expect(page.getByLabel('Theme name')).toHaveValue('E2E Custom copy');
  await expect(page.getByRole('button', { name: 'Delete E2E Custom', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Save theme' }).click();
  await expect(page.getByRole('button', { name: 'Delete E2E Custom copy' })).toBeVisible({
    timeout: 20_000,
  });
  await waitForPingQuiet(page);

  await page.goto('/theme');
  await expect(page.getByRole('button', { name: 'Select E2E Custom copy theme' })).toBeVisible({
    timeout: 20_000,
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Select E2E Custom copy theme' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('button', { name: 'Select E2E Custom theme' })).toBeVisible();

  await page.getByRole('button', { name: 'Delete E2E Custom copy theme' }).click();
  await page.getByRole('button', { name: 'Delete theme', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Select E2E Custom copy theme' })).toHaveCount(0, {
    timeout: 20_000,
  });
  await waitForPingQuiet(page);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Select E2E Custom copy theme' })).toHaveCount(0, {
    timeout: 20_000,
  });
  await expect(page.getByRole('button', { name: 'Select E2E Custom theme' })).toBeVisible();
});

test('Given the theme gallery, When descriptions differ in length, Then the previews and names align', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/theme');
  // The first gallery row (xl: three columns) starts with the manga themes; their
  // descriptions differ in length, which is what this alignment check needs.
  const names = ['Hanko Pop', 'Sumi & Tone', 'Sumi Glass'] as const;
  const previews = page.locator('[data-theme-preview]');
  await expect(previews.first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Select Minimal theme' })).toBeVisible();

  const heights = await previews.evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().height),
  );
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);

  const tops = await Promise.all(
    names.map(async (name) => {
      const box = await page
        .getByRole('button', { name: `Select ${name} theme` })
        .locator('[data-theme-tile-name]')
        .boundingBox();
      return box?.y ?? 0;
    }),
  );
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
});

// #440: the shared #71717a muted neutral only reached 4.32:1 on Cyberpunk's canvas
// and 4.06:1 on Warm Paper's. Each preset now tints its own muted text just enough
// to clear body-text contrast, in light and dark, on the gallery and a live route.
async function applyAndVerifyPreset(page: Page, name: string, muted: string): Promise<void> {
  await page.goto('/theme');
  await page.getByRole('button', { name: `Select ${name} theme` }).click();
  await waitForPingQuiet(page);

  const gallery = await expectMutedContrast(page, muted);
  expect(gallery.muted).toBe(muted);

  await page.goto('/library');
  await expectMutedContrast(page, muted);
}

test('Given Cyberpunk and Warm Paper, When applied in both appearances, Then muted text clears 4.5:1 on the theme page and /library', async ({
  page,
  quickOnboarding,
}) => {
  await applyAndVerifyPreset(page, 'Cyberpunk', '#6b6480');
  await applyAndVerifyPreset(page, 'Warm Paper', '#6f5f49');

  await page.goto('/theme');
  await page
    .getByRole('radiogroup', { name: 'Color mode' })
    .getByRole('radio', { name: 'Dark', exact: true })
    .click();
  await waitForPingQuiet(page);

  // Dark keeps the shared neutral; it already clears body-text contrast on both canvases.
  await applyAndVerifyPreset(page, 'Cyberpunk', '#a1a1aa');
  await applyAndVerifyPreset(page, 'Warm Paper', '#a1a1aa');
});

// #871: on phone widths the header buttons must stack below the description rather than
// squeezing the description into a column a few letters wide.
for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 834, height: 1112 },
  { width: 1440, height: 900 },
] as const) {
  test(`Given the theme editor at ${viewport.width}x${viewport.height}, Then the description keeps readable width and never overlaps the header buttons (#871)`, async ({
    page,
    quickOnboarding,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/theme/editor');
    await expect(page.getByRole('heading', { name: 'Theme editor' })).toBeVisible({
      timeout: 30_000,
    });

    const header = page.locator('[data-page-header]').first();
    const description = header.locator('p').first();
    const saveButton = header.getByRole('button', { name: 'Save theme' });
    await expect(description).toBeVisible();
    await expect(saveButton).toBeVisible();

    const [headerBox, descBox, saveBox] = await Promise.all([
      header.boundingBox(),
      description.boundingBox(),
      saveButton.boundingBox(),
    ]);
    expect(headerBox).not.toBeNull();
    expect(descBox).not.toBeNull();
    expect(saveBox).not.toBeNull();

    if (viewport.width < 600) {
      // On phones the description spans the header width and actions sit below it.
      expect(descBox!.width).toBeGreaterThanOrEqual(headerBox!.width * 0.85);
      expect(saveBox!.y).toBeGreaterThanOrEqual(descBox!.y + descBox!.height);
    } else {
      // On wider viewports the description still never narrows below a readable measure.
      expect(descBox!.width).toBeGreaterThanOrEqual(240);
    }

    // No overlap between description and any header button.
    const overlaps = await header.evaluate((el) => {
      const p = el.querySelector('p')?.getBoundingClientRect();
      if (p === undefined) return false;
      return [...el.querySelectorAll('button')].some((btn) => {
        const b = btn.getBoundingClientRect();
        return p.left < b.right && p.right > b.left && p.top < b.bottom && p.bottom > b.top;
      });
    });
    expect(overlaps).toBe(false);
  });
}
