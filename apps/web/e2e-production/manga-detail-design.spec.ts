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
  await page.getByRole('switch', { name: 'Dark mode' }).click();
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

    // §2.2/§2.4 — the cover reads as a lifted object with the specular inset ring.
    const cover = page.locator('[data-detail-cover]');
    await expect(cover).toHaveCSS('border-radius', '20px');
    const coverShadow = await cover.evaluate((element) => getComputedStyle(element).boxShadow);
    expect(coverShadow).not.toBe('none');
    expect(coverShadow).toContain('inset');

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

    // §3.5 — text sits on a solid plate, so the glow cannot drop it below AA.
    const plate = page.locator('[data-detail-summary-plate]');
    await expect(plate).toHaveCSS('background-color', theme.background);
    const title = page.getByRole('heading', { name: TITLE });
    const description = page
      .locator('[data-detail-summary]')
      .locator('p.text-muted-foreground')
      .first();
    const plateColor = await plate.evaluate((element) => getComputedStyle(element).backgroundColor);
    const titleColor = await title.evaluate((element) => getComputedStyle(element).color);
    const descriptionColor = await description.evaluate(
      (element) => getComputedStyle(element).color,
    );
    expect(contrast(titleColor, plateColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(descriptionColor, plateColor)).toBeGreaterThanOrEqual(4.5);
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
