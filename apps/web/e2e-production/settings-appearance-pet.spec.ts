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
    const mode = page.getByRole('radiogroup', { name: 'Color mode' });
    await expect(mode).toBeVisible();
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
