import { expect, type Locator, type Page } from '@playwright/test';
import {
  grayscalePng,
  MANGADEX_APP_MANGA_ID,
  showReaderControls,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDexImages } from './mangadex-route.js';

const HINT = 'Color behind the page, independent of the app theme.';

async function openChapter(page: Page, press: (target: Locator) => Promise<void>) {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await press(page.getByRole('button', { name: /Chapter 1 · The Summoner/ }));
  const stage = page.getByTestId('reader-surface');
  await expect(stage.locator('img').first()).toBeVisible({ timeout: 30_000 });
  return stage;
}

async function openSheet(page: Page, press: (target: Locator) => Promise<void>): Promise<Locator> {
  await showReaderControls(page);
  await press(
    page
      .getByRole('toolbar', { name: 'Reader controls' })
      .getByRole('button', { name: 'Settings', exact: true }),
  );
  const sheet = page.getByRole('dialog', { name: 'Reader settings' });
  await expect(sheet).toBeVisible();
  return sheet;
}

for (const mobile of [false, true]) {
  test.describe(mobile ? 'phone' : 'desktop', () => {
    test.use({
      viewport: mobile ? { width: 393, height: 852 } : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });

    test('Given a saved background, when a title changes it, the backdrop follows each layout and survives reload', async ({
      page,
      quickOnboarding,
      mockMangaDex,
    }, testInfo) => {
      test.setTimeout(90_000);
      const press = (target: Locator) => (mobile ? target.tap() : target.click());
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await routeMangaDexImages(page, 'pages', (route) =>
        route.fulfill({ contentType: 'image/png', body: grayscalePng(800, 1200) }),
      );

      // Settings → Reader: the global default persists across a reload.
      await page.goto('/settings/reader');
      const color = page
        .getByRole('radiogroup', { name: 'Background color' })
        .getByRole('radio', { name: 'Custom' });
      await expect(color).toHaveValue('#000000', { timeout: 30_000 });
      await expect(page.getByText(HINT)).toBeVisible();
      await color.fill('#808080');
      await expect(color).toHaveValue('#808080');
      await waitForPingQuiet(page);
      await page.reload();
      await expect(color).toHaveValue('#808080', { timeout: 30_000 });

      // The reader picks up the saved global colour as its stage backdrop.
      const stage = await openChapter(page, press);
      await expect(stage).toHaveCSS('background-color', 'rgb(128, 128, 128)');
      const sheet = page.getByRole('dialog', { name: 'Reader settings' });
      const group = sheet.getByRole('radiogroup', { name: 'Background color' });
      for (const [mode, swatch, hex, rgb, tone] of [
        ['Single', 'Black', '#000000', 'rgb(0, 0, 0)', 'dark'],
        ['Double', 'Graphite', '#2a2a2c', 'rgb(42, 42, 44)', 'dark'],
        ['Strip', 'Paper', '#efe9dd', 'rgb(239, 233, 221)', 'light'],
      ]) {
        await openSheet(page, press);
        await expect(sheet.getByText(HINT)).toBeVisible();
        const choice = sheet.getByRole('radio', { name: mode, exact: true });
        await press(choice);
        await expect(choice).toHaveAttribute('aria-checked', 'true');
        await press(group.locator('label', { hasText: swatch }));
        await expect(group.getByRole('radio', { name: swatch, exact: true })).toBeChecked();
        await expect(stage).toHaveCSS('background-color', rgb);
        await expect(stage).toHaveAttribute('data-stage-tone', tone);
        expect(
          await stage.evaluate((el) => el.style.getPropertyValue('--reader-stage-color')),
        ).toBe(hex);
        await page.screenshot({ path: testInfo.outputPath(`${mode}-sheet.png`) });
        await press(sheet.getByRole('button', { name: 'Done' }));
        await expect(sheet).toBeHidden();
        await expect(stage.locator('img').first()).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath(`${mode}.png`) });
      }

      // A custom colour paints its own swatch dot, not just the static rainbow.
      await openSheet(page, press);
      const custom = group.getByRole('radio', { name: 'Custom' });
      await custom.fill('#123456');
      await expect(custom).toHaveAttribute('aria-checked', 'true');
      await expect(stage).toHaveCSS('background-color', 'rgb(18, 52, 86)');
      await expect(stage).toHaveAttribute('data-stage-tone', 'dark');
      const customDot = sheet.locator('[data-reader-swatch="custom"]');
      await expect(customDot).toHaveCSS('background-color', 'rgb(18, 52, 86)');
      await expect(customDot).toHaveCSS('background-image', 'none');
      await page.screenshot({ path: testInfo.outputPath('Custom-sheet.png') });
      await press(sheet.getByRole('button', { name: 'Done' }));
      await expect(sheet).toBeHidden();
      await waitForPingQuiet(page);

      // The title override and the custom preview survive a reload and a reopen.
      await page.reload();
      await expect(page.getByTestId('reader-scroll-view')).toBeVisible({ timeout: 30_000 });
      await expect(stage).toHaveCSS('background-color', 'rgb(18, 52, 86)');
      await expect(stage).toHaveAttribute('data-stage-tone', 'dark');
      await expect(stage.locator('img').first()).toBeVisible({ timeout: 30_000 });
      await openSheet(page, press);
      await expect(custom).toHaveAttribute('aria-checked', 'true');
      await expect(customDot).toHaveCSS('background-color', 'rgb(18, 52, 86)');
      await expect(customDot).toHaveCSS('background-image', 'none');
      await page.screenshot({ path: testInfo.outputPath('Custom-reopen-sheet.png') });
      await press(sheet.getByRole('button', { name: 'Done' }));
      await expect(sheet).toBeHidden();

      // The global default was never overwritten by the title choice.
      await page.goto('/settings/reader');
      await expect(color).toHaveValue('#808080', { timeout: 30_000 });
    });
  });
}

test('Given a light theme and a black reader background, Then the page around the reader is black and Back restores the theme (#901)', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const chrome = () =>
    page.evaluate(() => [
      document.querySelector('meta[name="theme-color"]')!.getAttribute('content'),
      getComputedStyle(document.body).backgroundColor,
    ]);
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const start = page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
  await expect(start).toBeVisible({ timeout: 30_000 });
  const themed = await chrome();
  await start.click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  await showReaderControls(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const swatches = page.getByTestId('reader-background-swatches');
  await swatches.getByText('Black', { exact: true }).click();
  await expect.poll(chrome).toEqual(['#000000', 'rgb(0, 0, 0)']);
  await swatches.getByText('Paper', { exact: true }).click();
  await expect.poll(chrome).toEqual(['#efe9dd', 'rgb(239, 233, 221)']);
  await page.keyboard.press('Escape');
  await page.goBack();
  await expect(start).toBeVisible();
  await expect.poll(chrome).toEqual(themed);
});
