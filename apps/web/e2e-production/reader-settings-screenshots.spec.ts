import { expect } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  settledBox,
  showReaderControls,
  test,
  waitForPingQuiet,
  throughViewSheet,
} from './helpers.js';

for (const { width, height } of [
  { width: 390, height: 844 },
  { width: 834, height: 1112 },
  { width: 1440, height: 900 },
]) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const motion of ['no-preference', 'reduce'] as const) {
      test(`Reader settings screenshots: ${width}px, ${scheme}, motion ${motion}`, async ({
        page,
        quickOnboarding,
        mockMangaDex,
      }, testInfo) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: motion, colorScheme: scheme });
        await page.goto('/theme');
        await page
          .getByRole('button', {
            name: scheme === 'light' ? 'Select Minimal Light theme' : 'Select Minimal Dark theme',
          })
          .click();
        await waitForPingQuiet(page);
        await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
        await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
        await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
          timeout: 30_000,
        });
        await expect(page.locator('html')).toHaveClass(scheme);
        const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
        await expect(toolbar).toHaveCount(0);
        await showReaderControls(page);
        if (width >= 768) {
          await expect(
            toolbar.getByRole('button', { name: /Single|Double/, pressed: true }),
          ).toHaveCount(1);
        }
        const trigger = toolbar.getByRole('button', { name: 'Settings', exact: true });
        await settledBox(trigger);
        await page.screenshot({ path: testInfo.outputPath('chrome.png') });

        await trigger.click();
        await throughViewSheet(page);
        const quick = page.getByRole('dialog', { name: 'Reader settings' });
        await expect(quick.getByRole('radio', { name: 'This title', checked: true })).toBeVisible();
        await settledBox(quick);
        await expect(quick).toHaveCSS('opacity', '1');
        await expect(quick.locator('[data-sheet-surface="reader"]')).toHaveCSS(
          'background-color',
          motion === 'reduce' ? 'rgb(16, 16, 18)' : /rgba?\(16, 16, 18(, 0\.94)?\)/,
        );
        await page.screenshot({ path: testInfo.outputPath('quick-settings.png') });
        // Paged reading: the strip gap is offered only while the strip shows (Split Plates).
        await expect(quick.getByRole('slider', { name: 'Strip gap', exact: true })).toHaveCount(0);
        await expect(quick.getByRole('radiogroup', { name: 'Background color' })).toBeVisible();
        await quick.getByRole('link', { name: 'More settings' }).click();

        await expect(
          page.getByRole('heading', { name: 'Reader settings', level: 1 }),
        ).toBeVisible();
        await expect(page.getByRole('group', { name: 'Reading mode values' })).toContainText(
          'Stored global: Auto',
        );
        await expect(page.getByRole('link', { name: 'Back to chapter' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Advanced', exact: true })).toHaveAttribute(
          'aria-expanded',
          'false',
        );
        await page.screenshot({ path: testInfo.outputPath('title-settings.png') });
        const titleGap = page.getByRole('slider', { name: 'Strip gap', exact: true });
        await expect(titleGap).toHaveAttribute('aria-valuetext', '0px');
        await titleGap
          .locator('xpath=ancestor::*[@data-slot="slider"]')
          .screenshot({ path: testInfo.outputPath('title-strip-gap.png') });
      });
    }
  }
}
