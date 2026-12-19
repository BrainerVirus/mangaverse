import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import { reloadDurable, setAppContentLanguages, test, waitForPingQuiet } from './helpers.js';

/**
 * Settings → Theme appearance (Light/Dark/System) and the theme-pet override picker, plus the
 * shared content-language picker in Settings → App, on the real production build at phone,
 * tablet and desktop widths in light and dark. Screenshots land in SETTINGS_SHOT_DIR when set
 * (scratch in worker runs); nothing is committed.
 */
test.describe.configure({ timeout: 120_000 });

const SHOT_DIR = process.env.SETTINGS_SHOT_DIR;
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });

async function shot(page: Page, name: string) {
  if (SHOT_DIR) await page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: true });
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

async function expectNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${label}: horizontal overflow`).toBeLessThanOrEqual(1);
  // Every pet card's text stays inside its card.
  const escapes = await page.evaluate(() =>
    [...document.querySelectorAll('[role="radiogroup"] label')]
      .filter((card) => card.scrollWidth > card.clientWidth + 1)
      .map((card) => card.textContent),
  );
  expect(escapes, `${label}: card content escapes its box`).toEqual([]);
}

async function expectTileAlignment(page: Page, where: string) {
  const alignment = await page.evaluate(() =>
    [...document.querySelectorAll('button[aria-label^="Select "]')].map((button) => {
      const preview = button.querySelector('[data-theme-preview]');
      const title = button.querySelector('[data-theme-tile-name]');
      if (!preview || !title) return { name: button.getAttribute('aria-label'), delta: 99 };
      const previewBox = preview.getBoundingClientRect();
      const titleBox = title.getBoundingClientRect();
      return {
        name: button.getAttribute('aria-label'),
        delta: Math.abs(previewBox.left - titleBox.left),
      };
    }),
  );
  expect(alignment.length, `${where}: theme tiles present`).toBeGreaterThanOrEqual(17);
  for (const item of alignment) {
    expect(item.delta, `${where}: ${item.name} preview/title left alignment`).toBeLessThanOrEqual(
      0.5,
    );
  }
}

const VIEWPORTS = [
  { name: 'phone-390', width: 390, height: 844, mode: 'Light' },
  { name: 'tablet-834', width: 834, height: 1112, mode: 'Dark' },
  { name: 'desktop-1440', width: 1440, height: 900, mode: 'Dark' },
] as const;

for (const viewport of VIEWPORTS) {
  test(`Given Settings → Theme at ${viewport.width}px, When the color mode and a pet are chosen, Then they apply, persist and stay inside their boxes`, async ({
    page,
    quickOnboarding,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const errors = collectErrors(page);
    await page.goto('/theme');
    await expect(page.getByRole('heading', { level: 1, name: 'Theme' })).toBeVisible({
      timeout: 30_000,
    });

    const html = page.locator('html');
    await expectTileAlignment(page, `${viewport.name} default`);
    const mode = page.getByRole('radiogroup', { name: 'Color mode' });
    await expect(mode).toBeVisible();
    for (const [name, description] of [
      ['Light', 'Bright pages, dark ink'],
      ['Dark', 'Low-glare surfaces for night reading'],
      ['System', "Follows your device's light or dark setting"],
    ] as const) {
      const radio = mode.getByRole('radio', { name, exact: true });
      await expect(radio).toBeVisible();
      await expect(radio).toContainText(description);
      await expect(radio.locator('[data-appearance-swatch]')).toBeVisible();
      const rowBox = await radio.boundingBox();
      expect(rowBox?.height ?? 0).toBeGreaterThanOrEqual(60);
    }
    await expect(mode.getByRole('radio', { name: viewport.mode })).toBeVisible();
    await mode.getByRole('radio', { name: viewport.mode }).click();
    await expect(html).toHaveClass(viewport.mode === 'Dark' ? /\bdark\b/ : /\blight\b/);

    // Default: the pet follows the theme (Hanko Pop → Pon).
    const follow = page.getByRole('radio', { name: /Follow theme/ });
    await expect(follow).toBeChecked();
    await expect(html).toHaveAttribute('data-pet', 'pon');
    await expect(page.getByText('Now Pon')).toBeVisible();
    for (const pet of ['pon', 'sumi', 'kiri', 'onimaru', 'momo', 'kon', 'kiko']) {
      await expect(
        page.locator(`[data-slot="theme-pet"][data-pet="${pet}"]`).first(),
      ).toBeVisible();
    }
    await expectNoOverflow(page, `${viewport.name} default`);
    await shot(page, `${viewport.name}-${viewport.mode.toLowerCase()}-default`);

    // An explicit pet overrides the theme everywhere the root resolves it.
    await page.getByRole('radio', { name: /Kiko/ }).click();
    await expect(html).toHaveAttribute('data-pet', 'kiko');
    await expectNoOverflow(page, `${viewport.name} kiko`);
    await shot(page, `${viewport.name}-${viewport.mode.toLowerCase()}-kiko`);

    // It survives a reload (database + local paint snapshot).
    await waitForPingQuiet(page);
    await reloadDurable(page);
    await expect(page.getByRole('radio', { name: /Kiko/ })).toBeChecked();
    await expect(html).toHaveAttribute('data-pet', 'kiko');
    await expect(mode.getByRole('radio', { name: viewport.mode })).toBeChecked();

    // Changing the theme leaves the pinned pet; Follow theme hands control back to the theme.
    await page.getByRole('button', { name: 'Select Neon Yatai theme' }).click();
    await expect(html).toHaveAttribute('data-pet', 'kiko');
    await page.getByRole('radio', { name: /Follow theme/ }).click();
    await expect(html).toHaveAttribute('data-pet', 'kon');
    await expect(page.getByText('Now Kon')).toBeVisible();

    expect(errors, 'console and page errors').toEqual([]);
  });
}

test('Given Settings → Theme, When the Color mode radio rows and another theme are chosen, Then keyboard selection works and theme tiles keep their geometry with the Inner Seal inside the preview', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/theme');
  await expect(page.getByRole('heading', { level: 1, name: 'Theme' })).toBeVisible({
    timeout: 30_000,
  });

  const mode = page.getByRole('radiogroup', { name: 'Color mode' });
  await expect(mode).toBeVisible();
  const lightRow = mode.getByRole('radio', { name: 'Light', exact: true });
  const darkRow = mode.getByRole('radio', { name: 'Dark', exact: true });
  await lightRow.focus();
  await page.keyboard.press('ArrowRight');
  await expect(darkRow).toBeFocused();
  await expect(darkRow).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await expect(mode).not.toHaveAttribute('aria-disabled', 'true', { timeout: 10_000 });
  await page.keyboard.press('ArrowLeft');
  await expect(lightRow).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('html')).toHaveClass(/\blight\b/);

  const tiles = page.getByRole('button', { name: /^Select .+ theme$/ });
  await expect(tiles.first()).toBeVisible();
  const boxes = () =>
    tiles.evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        const grid = node.parentElement?.parentElement?.getBoundingClientRect();
        return {
          name: node.getAttribute('aria-label'),
          x: box.x - (grid?.x ?? 0),
          y: box.y - (grid?.y ?? 0),
          width: box.width,
          height: box.height,
        };
      }),
    );
  const before = await boxes();
  await page.getByRole('button', { name: 'Select Neon Yatai theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-pet', 'kon');
  await expectTileAlignment(page, '390 selected');
  const after = await boxes();
  for (let index = 0; index < before.length; index += 1) {
    const a = before[index]!;
    const b = after[index]!;
    expect(Math.abs(b.x - a.x), `${a.name} x delta`).toBeLessThanOrEqual(0.01);
    expect(Math.abs(b.y - a.y), `${a.name} y delta`).toBeLessThanOrEqual(0.01);
    expect(Math.abs(b.width - a.width), `${a.name} width delta`).toBeLessThanOrEqual(0.01);
    expect(Math.abs(b.height - a.height), `${a.name} height delta`).toBeLessThanOrEqual(0.01);
  }
  const tile = page.getByRole('button', { name: 'Select Neon Yatai theme' });
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await expect(tile.locator('[data-selected-check]')).toHaveCount(1);
  const geometry = await page.evaluate(() => {
    const check = document.querySelector('[data-selected-check]');
    const button = check?.closest('button');
    const preview = button?.querySelector('[data-theme-preview]');
    if (!check || !button || !preview) return null;
    const checkBox = check.getBoundingClientRect();
    const previewBox = preview.getBoundingClientRect();
    const style = getComputedStyle(button);
    return {
      width: checkBox.width,
      height: checkBox.height,
      insidePreview:
        checkBox.left >= previewBox.left &&
        checkBox.right <= previewBox.right &&
        checkBox.top >= previewBox.top &&
        checkBox.bottom <= previewBox.bottom,
      boxShadow: style.boxShadow,
      outlineStyle: style.outlineStyle,
    };
  });
  expect(geometry).not.toBeNull();
  expect(geometry!.width).toBeGreaterThanOrEqual(20);
  expect(geometry!.width).toBeLessThanOrEqual(24);
  expect(geometry!.height).toBeGreaterThanOrEqual(20);
  expect(geometry!.height).toBeLessThanOrEqual(24);
  expect(geometry!.insidePreview).toBe(true);
  expect(geometry!.boxShadow).toContain('inset');
  expect(geometry!.outlineStyle).not.toBe('solid');
});

test('Given the System color mode, When chosen, Then it follows the device preference', async ({
  page,
  quickOnboarding,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/theme');
  const mode = page.getByRole('radiogroup', { name: 'Color mode' });
  await expect(mode).toBeVisible({ timeout: 30_000 });
  await mode.getByRole('radio', { name: 'System' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveClass(/\blight\b/);
});

for (const viewport of VIEWPORTS) {
  test(`Given Settings → App at ${viewport.width}px, When content languages are chosen with the shared picker, Then they save, persist and stay inside their boxes`, async ({
    page,
    quickOnboarding,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const errors = collectErrors(page);
    await page.goto('/theme');
    await page
      .getByRole('radiogroup', { name: 'Color mode' })
      .getByRole('radio', { name: viewport.mode })
      .click();

    await setAppContentLanguages(page, ['Spanish', 'Japanese']);
    await expect(page.getByRole('button', { name: 'Remove English' })).toHaveCount(0);
    await expect(page.getByText('2 of 32 selected')).toBeVisible();
    await expectNoOverflow(page, `${viewport.name} languages`);
    await shot(page, `${viewport.name}-${viewport.mode.toLowerCase()}-languages`);

    await reloadDurable(page);
    await expect(page.getByRole('radio', { name: /Only these languages/ })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Remove Spanish' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Japanese' })).toBeVisible();

    // An empty list is refused inline and never saved; All languages is saved at once.
    await page.getByRole('button', { name: 'Remove Spanish' }).click();
    await page.getByRole('button', { name: 'Remove Japanese' }).click();
    await expect(page.getByRole('alert')).toContainText('Choose at least one language');
    await page.getByRole('radio', { name: /All languages/ }).click();
    await expect(page.getByRole('combobox', { name: 'Add a language' })).toHaveCount(0);
    await waitForPingQuiet(page);
    await reloadDurable(page);
    await expect(page.getByRole('radio', { name: /All languages/ })).toBeChecked();

    expect(errors, 'console and page errors').toEqual([]);
  });
}
