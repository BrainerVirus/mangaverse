import { expect } from '@playwright/test';
import { MANGADEX_APP_MANGA_ID, stubCapableHardware, test, waitForPingQuiet } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

const themes = [
  {
    name: 'light',
    coral: 'rgb(255, 90, 60)',
    washes: [
      'rgb(255, 214, 194)',
      'rgb(217, 207, 253)',
      'rgb(201, 236, 217)',
      'rgb(255, 233, 184)',
    ],
    opacity: '1',
  },
  {
    name: 'dark',
    coral: 'rgb(255, 122, 92)',
    washes: ['rgb(90, 43, 63)', 'rgb(42, 47, 122)', 'rgb(29, 74, 82)', 'rgb(91, 58, 26)'],
    opacity: '0.95',
  },
] as const;

for (const theme of themes) {
  test(`paints the approved primary and shape scale over the ${theme.name} shell wash`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await stubCapableHardware(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    // §2.3 — the approved wash ships with the Minimal palette (`default`) only. Hanko Pop
    // is the shipped default now, so this wash-and-scale test selects Minimal explicitly.
    await page.goto('/theme');
    await page.getByRole('button', { name: 'Select Minimal theme' }).click();
    await waitForPingQuiet(page);
    await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
    await page.getByRole('button', { name: 'Add to library' }).click();
    await waitForPingQuiet(page);

    if (theme.name === 'dark') {
      await page.goto('/theme');
      await page
        .getByRole('radiogroup', { name: 'Color mode' })
        .getByRole('radio', { name: 'Dark', exact: true })
        .click();
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      await waitForPingQuiet(page);
    }

    await page.goto('/library');
    await expect(page.locator('[data-library-card]')).toHaveCount(1);
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'full');
    await expect(page.locator('html')).toHaveAttribute('data-wash', 'on');
    const wash = page.locator('[data-ambient-backdrop]');
    await expect(wash).toBeVisible();
    await expect(wash).toHaveCSS('opacity', '1');
    const paint = await wash.evaluate((element) => {
      const pseudo = getComputedStyle(element, '::before');
      return { image: pseudo.backgroundImage, opacity: pseudo.opacity };
    });
    expect(paint.image.match(/radial-gradient\(/g)).toHaveLength(4);
    for (const color of theme.washes) expect(paint.image).toContain(color);
    expect(paint.opacity).toBe(theme.opacity);
    await expect(page.getByRole('main')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    if (process.env.DESIGN_FOUNDATION_SCREENSHOTS) {
      await page.screenshot({ path: testInfo.outputPath(`library-${theme.name}.png`) });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`shell-mobile-${theme.name}.png`) });
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    await page.goto('/design-system');
    const button = page.getByTestId('button-default');
    await expect(button).toHaveCSS('background-color', theme.coral);
    await expect(button).toHaveCSS('color', 'rgb(26, 13, 9)');
    await expect(button).toHaveCSS('border-radius', '9999px');
    await expect(page.getByTestId('input')).toHaveCSS('border-radius', '12px');
    await expect(page.getByTestId('badge-default')).toHaveCSS('color', 'rgb(26, 13, 9)');
    await expect(page.getByTestId('glass-full-tier-thick-light')).toHaveCSS(
      'border-radius',
      '24px',
    );
    const tabs = page.getByRole('tablist', { name: 'Sample content' });
    await expect(tabs).toHaveCSS('border-radius', '12px');
    await expect(tabs).toHaveCSS('overflow', 'visible');
    if (process.env.DESIGN_FOUNDATION_SCREENSHOTS) {
      await button.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`design-system-${theme.name}.png`) });
    }
    await page.getByTestId('tabs-trigger-reading').focus();
    await page.keyboard.press('ArrowRight');
    const details = page.getByTestId('tabs-trigger-details');
    await expect(details).toBeFocused();
    await expect(details).not.toHaveCSS('box-shadow', 'none');
  });
}

test('Given a non-default theme, Then the shell keeps its own canvas and no wash', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/theme');
  await page.getByRole('button', { name: 'Select Sakura theme' }).click();
  await waitForPingQuiet(page);

  await page.goto('/library');
  await expect(page.locator('html')).toHaveAttribute('data-wash', 'off');
  await expect(page.locator('[data-ambient-backdrop]')).toBeHidden();
  await expect(page.getByRole('main')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  // The theme paints its own canvas; the wash never dilutes its text or focus.
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 247, 249)');
});
