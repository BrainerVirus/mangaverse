import { expect, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, stubCapableHardware, test, waitForPingQuiet } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const TITLE = 'Kuro no Shoukanshi';

const tokens = {
  light: {
    coral: 'rgb(200, 38, 27)',
    onCoral: 'rgb(255, 250, 240)',
    background: 'rgb(255, 246, 229)',
    card: 'rgb(255, 255, 255)',
    surface: 'rgb(255, 255, 255)',
  },
  dark: {
    coral: 'rgb(255, 90, 71)',
    onCoral: 'rgb(22, 17, 14)',
    background: 'rgb(22, 17, 14)',
    card: 'rgb(33, 26, 22)',
    surface: 'rgb(33, 26, 22)',
  },
} as const;

function channels(color: string): readonly [number, number, number] {
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  if (match === null) throw new Error(`no rgb() colour in ${color}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function luminance(color: string): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = channels(color);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

async function setDarkMode(page: Page): Promise<void> {
  await page.goto('/theme');
  await page
    .getByRole('radiogroup', { name: 'Color mode' })
    .getByRole('radio', { name: 'Dark', exact: true })
    .click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await waitForPingQuiet(page);
}

for (const themeName of ['light', 'dark'] as const) {
  test(`Given the ${themeName} detail page, Then the art, actions and panels render on the canvas`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    const theme = tokens[themeName];
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await stubCapableHardware(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(MANGA_PATH);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'full');

    if (themeName === 'dark') {
      await setDarkMode(page);
      await page.goto(MANGA_PATH);
      await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    }

    // The cover is art behind the title: no edge, no elevation, faded into the canvas.
    const cover = page.locator('[data-detail-cover]');
    await expect(cover).toHaveCSS('box-shadow', 'none');
    await expect(cover).toHaveCSS('border-top-width', '0px');
    await expect(page.locator('[data-detail-art-fade]')).toBeVisible();

    // The primary reading action carries the theme's stamp ink and button radius.
    // (Proposal §3.5 renames it "Continue Ch. N" / "Start reading" — superseded assertion.)
    const primary = page.getByRole('button', { name: /^(Continue Ch\. \d+|Start reading)$/ });
    await expect(primary).toHaveCSS('background-color', theme.coral);
    await expect(primary).toHaveCSS('color', theme.onCoral);
    await expect(primary).toHaveCSS('border-radius', '14px');
    await expect(primary.locator('svg')).toHaveCount(1);

    // Secondary actions stay outline controls on the surface fill, never the primary fill.
    const secondary = page.getByRole('button', { name: 'Add to library' });
    await expect(secondary).toHaveCSS('background-color', theme.surface);
    await expect(secondary).not.toHaveCSS('background-color', theme.coral);

    // §7.3 — providers and chapters stay solid card surfaces, not glass.
    // (Providers now live on the Sources tab — proposal §3.5 tab supersedes the stacked card.)
    await page.getByRole('tab', { name: 'Sources' }).click();
    const providers = page
      .getByRole('region', { name: 'Providers' })
      .locator('[data-providers-panel]');
    await expect(providers).toBeVisible();
    await expect(providers).toHaveCSS('background-color', theme.card);
    await expect(providers).toHaveCSS('backdrop-filter', 'none');
    await page.getByRole('tab', { name: 'Chapters' }).click();
    const chapters = page.locator('ol[aria-label="Chapters"]');
    await expect(chapters).toHaveCSS('background-color', theme.card);
    await expect(chapters).toHaveCSS('backdrop-filter', 'none');

    // §3.5 — the hero sits on the canvas: no summary plate behind the title or synopsis, so
    // contrast is measured against the page background.
    await expect(page.locator('[data-detail-summary-plate]')).toHaveCount(0);
    const summary = page.locator('[data-detail-summary]');
    expect(await summary.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
      'rgba(0, 0, 0, 0)',
    );
    const title = page.getByRole('heading', { name: TITLE });
    const description = page.locator('[data-detail-synopsis] p').first();
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).toBe(theme.background);
    const titleColor = await title.evaluate((element) => getComputedStyle(element).color);
    const descriptionColor = await description.evaluate(
      (element) => getComputedStyle(element).color,
    );
    expect(contrast(titleColor, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(descriptionColor, background)).toBeGreaterThanOrEqual(4.5);
    await page.getByRole('tab', { name: 'Sources' }).click();
    const providerName = providers.getByText('MangaDex', { exact: true }).first();
    const panelTextColor = await providerName.evaluate(
      (element) => getComputedStyle(element).color,
    );
    expect(contrast(panelTextColor, theme.card)).toBeGreaterThanOrEqual(4.5);

    if (process.env.DESIGN_DETAIL_SCREENSHOTS) {
      await page.screenshot({ path: testInfo.outputPath(`detail-${themeName}-1440.png`) });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(primary).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`detail-${themeName}-390.png`) });
    }
  });
}
