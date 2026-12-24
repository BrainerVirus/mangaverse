import { expect, type Page } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  settledBox,
  showReaderControls,
  stubCapableHardware,
  test,
  throughViewSheet,
} from './helpers.js';

/**
 * The reader is stage tier, never the app theme (§7.6): in every theme the two chrome plates and
 * the settings sheet keep the same 1px stage hairline and the same geometry, at the three
 * approved frames. Screenshots go to the test output for the design-book comparison.
 */
test.describe.configure({ timeout: 240_000 });

const THEMES = [
  'Hanko Pop',
  'Sumi & Tone',
  'Sumi Glass',
  'Gekiga',
  'Shōjo Bloom',
  'Neon Yatai',
  'Mecha Draft',
].flatMap((name) => [false, true].map((dark) => ({ name, dark })));

const WIDTHS = [
  { width: 390, height: 844 },
  { width: 834, height: 1112 },
  { width: 1440, height: 900 },
] as const;

async function applyTheme(page: Page, name: string, dark: boolean): Promise<void> {
  await page.goto('/theme');
  await page.getByRole('button', { name: `Select ${name} theme` }).click();
  const toggle = page
    .getByRole('radiogroup', { name: 'Color mode' })
    .getByRole('radio', { name: 'Dark', exact: true });
  if (((await toggle.getAttribute('aria-checked')) === 'true') !== dark) await toggle.click();
  if (dark) await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
}

for (const theme of THEMES) {
  test(`Given ${theme.name}${theme.dark ? ' dark' : ''}, Then the reader plates and sheet keep the stage hairline at 390, 834 and 1440`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await stubCapableHardware(page);
    await applyTheme(page, theme.name, theme.dark);
    const slug = `${theme.name.replaceAll(' ', '-')}-${theme.dark ? 'dark' : 'light'}`;

    for (const { width, height } of WIDTHS) {
      await page.setViewportSize({ width, height });
      await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
      await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
      await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
        timeout: 30_000,
      });
      await showReaderControls(page);
      const toolbar = page.getByRole('toolbar', { name: 'Reader controls' });
      const plates = toolbar.locator('[data-glass-tier="stage"]');
      await expect(plates).toHaveCount(width < 768 ? 1 : 2);
      for (const plate of await plates.all())
        await expect(plate).toHaveCSS('border-radius', '24px');
      if (width >= 768) {
        const top = await settledBox(page.getByTestId('reader-chrome-plate-top'));
        const bottom = await settledBox(page.getByTestId('reader-chrome-plate-bottom'));
        expect(top.y).toBeLessThan(24);
        expect(height - (bottom.y + bottom.height)).toBeLessThan(24);
        expect(bottom.y).toBeGreaterThan(top.y + top.height + 100);
      }
      await page.screenshot({ path: testInfo.outputPath(`chrome-${slug}-${width}.png`) });

      await toolbar.getByRole('button', { name: 'Settings', exact: true }).click();
      await throughViewSheet(page);
      const sheet = page.getByRole('dialog', { name: 'Reader settings' });
      await expect(sheet).toBeVisible();
      const panel = sheet.locator('[data-glass-tier="stage"]').first();
      await expect(panel).toHaveCSS('border-top-left-radius', width < 768 ? '22px' : '20px');
      await expect(panel).toHaveCSS('background-color', 'rgb(16, 16, 18)');
      await expect(panel).toHaveCSS('background-image', 'none');
      await expect(panel).toHaveCSS('backdrop-filter', 'none');
      // A 1px hairline on all four sides, the same in every theme: never the theme's edge.
      for (const side of ['top', 'right', 'bottom', 'left']) {
        await expect(panel).toHaveCSS(`border-${side}-width`, '1px');
      }
      const colors = await panel.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.borderTopColor, style.borderRightColor, style.borderBottomColor];
      });
      expect(new Set(colors).size).toBe(1);
      // White ink at 10%: the engine may serialize it as rgb, color(srgb) or oklab.
      expect(colors[0]).toMatch(/(, | \/ )0\.1\)$/);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
      await page.screenshot({ path: testInfo.outputPath(`sheet-${slug}-${width}.png`) });
      await sheet.getByRole('button', { name: 'Done' }).click();
      await expect(sheet).toBeHidden();
    }
    expect(errors).toEqual([]);
  });
}
