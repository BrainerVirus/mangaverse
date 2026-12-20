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

async function selectTheme(page: Page, name: string): Promise<void> {
  await page.goto('/theme');
  const select = page.getByRole('button', { name: `Select ${name} theme` });
  await expect(select).toBeVisible({ timeout: 30_000 });
  await select.click();
  await waitForPingQuiet(page);
}

for (const themeName of ['light', 'dark'] as const) {
  test(`Given the ${themeName} detail page, Then flat themes hide the cover glow, frosted themes show it, and cover/actions/panels render`, async ({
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

    // The default theme (Hanko Pop) is flat/opaque: the glow element stays in the DOM
    // behind the header, but the theme flag hides it with `display: none`.
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-theme-cover-glow', 'off');
    const glow = page.locator('[data-cover-glow]');
    await expect(glow).toHaveCount(1);
    await expect(glow).toBeHidden();
    await expect(glow).toHaveCSS('display', 'none');
    await expect(glow).toHaveAttribute('aria-hidden', 'true');
    await expect(glow).toHaveCSS('pointer-events', 'none');
    await expect(glow).toHaveCSS('overflow', 'hidden');
    await expect(glow.locator('img.cover-glow')).toHaveCount(1);

    // §2.2/§2.4 — the cover is a lifted object with the theme's edge and elevation on the canvas,
    // never a glass inset ring.
    const cover = page.locator('[data-detail-cover]');
    await expect(cover).toHaveCSS('border-radius', '20px');
    const coverStyle = await cover.evaluate((element) => {
      const styles = getComputedStyle(element);
      return { shadow: styles.boxShadow, border: styles.borderTopWidth };
    });
    expect(coverStyle.shadow).not.toBe('none');
    expect(coverStyle.shadow).not.toContain('inset');
    expect(Number.parseFloat(coverStyle.border)).toBeGreaterThan(0);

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

    // A frosted theme (Sumi Glass) shows the glow, in both light and dark.
    await selectTheme(page, 'Sumi Glass');
    await expect(root).toHaveAttribute('data-theme-cover-glow', 'on');
    if (themeName === 'dark') await expect(root).toHaveClass(/\bdark\b/);
    await page.goto(MANGA_PATH);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
    await expect(root).toHaveAttribute('data-theme-cover-glow', 'on');
    await expect(glow).toHaveCount(1);
    await expect(glow).toBeVisible({ timeout: 20_000 });
    await expect(glow).toHaveAttribute('aria-hidden', 'true');
    await expect(glow).toHaveCSS('pointer-events', 'none');
    await expect(glow).toHaveCSS('overflow', 'hidden');
    const glowImage = glow.locator('img.cover-glow');
    await expect(glowImage).toHaveCount(1);
    const glowStyle = await glowImage.evaluate((element) => {
      const styles = getComputedStyle(element);
      return { filter: styles.filter, opacity: styles.opacity, objectFit: styles.objectFit };
    });
    expect(glowStyle.filter).toContain('blur(70px)');
    expect(glowStyle.filter).toContain('saturate');
    expect(glowStyle.opacity).toBe('0.55');
    expect(glowStyle.objectFit).toBe('cover');

    // Behind the cover column only: the halo never reaches the title block.
    const halo = page.locator('[data-detail-cover-halo]');
    await expect(halo).toBeVisible();
    const haloBox = await halo.boundingBox();
    const summaryBox = await summary.boundingBox();
    expect(haloBox).not.toBeNull();
    expect(summaryBox).not.toBeNull();
    expect(haloBox!.x + haloBox!.width).toBeLessThanOrEqual(summaryBox!.x + 1);
    // The cover column carries the 300px desktop width.
    expect(Math.abs((await cover.boundingBox())!.width - 300)).toBeLessThanOrEqual(1.5);

    // §2.5 — the glow resolves away with the wash under the low-end and reduced profiles.
    await page.evaluate(() => {
      document.documentElement.dataset.glass = 'cheap';
    });
    await expect(glow).toBeHidden();
    await page.evaluate(() => {
      document.documentElement.dataset.glass = 'full';
    });
    await expect(glow).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.dataset.transparency = 'solid';
    });
    await expect(glow).toBeHidden();
    await page.evaluate(() => {
      delete document.documentElement.dataset.transparency;
    });
    await expect(glow).toBeVisible();

    // prefers-reduced-transparency hides only the glow element; <html> stays visible.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });
    await expect(page.locator('html')).toBeVisible();
    await expect(glow).toBeHidden();
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'no-preference' }],
    });
    await expect(page.locator('html')).toBeVisible();
    await expect(glow).toBeVisible();
    await cdp.detach();

    if (process.env.DESIGN_DETAIL_SCREENSHOTS) {
      await page.screenshot({ path: testInfo.outputPath(`detail-${themeName}-1440.png`) });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(primary).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`detail-${themeName}-390.png`) });
    }
  });
}
