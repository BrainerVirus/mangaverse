import { expect, type Locator, type Page } from '@playwright/test';

import { test, stubCapableHardware } from './helpers.js';

/**
 * Glass character (mobile-ux-round3). The shell's glass chrome must read as stacked
 * depth — blur, a hairline/top bevel, an inner tint and a rim — not one flat
 * translucent fill, in both themes, while the documented fallbacks and the round-2
 * frame cleanliness still hold.
 *
 * The file runs on the Chromium project. The iPhone block emulates the WebKit phone
 * profile (UA, touch, 390x844, DPR 3) that the shell-round2 WebKit run uses, so the
 * same assertions exercise the profile's layout contract.
 */

test.describe.configure({ timeout: 150_000 });

const PHONE = { width: 390, height: 844 } as const;
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const TIERS = ['thin', 'regular', 'thick', 'stage'] as const;
const BLUR = { thin: 12, regular: 20, thick: 32, stage: 24 } as const;

interface GlassStyles {
  tier: string | null;
  backdrop: string;
  fill: string;
  tint: string;
  image: string;
  shadow: string;
  borderWidth: string;
}

/** The composited layer styles a glass surface actually paints with. */
async function glassStyles(surface: Locator): Promise<GlassStyles> {
  return surface.evaluate((element) => {
    const layer = element.querySelector<HTMLElement>(
      '[data-refraction="sheen"], [data-refraction="displacement"]',
    );
    const computed = getComputedStyle(element);
    const light = layer === null ? null : getComputedStyle(layer);
    return {
      tier: element.getAttribute('data-glass-tier'),
      backdrop:
        computed.backdropFilter || computed.getPropertyValue('-webkit-backdrop-filter').trim(),
      fill: computed.backgroundColor,
      tint: light?.backgroundColor ?? '',
      image: light?.backgroundImage ?? '',
      shadow: light?.boxShadow ?? '',
      borderWidth: light?.borderTopWidth ?? '',
    };
  });
}

/** The alpha channel of an `rgb()`/`rgba()` computed colour. */
function alpha(colour: string): number {
  const match = /^rgba?\(([^)]+)\)$/.exec(colour);
  if (match === null) return 1;
  const parts = match[1].split(',').map((part) => part.trim());
  return parts.length === 4 ? Number(parts[3]) : 1;
}

/** Numbers inside the computed `backdrop-filter`, e.g. blur(32px) -> 32. */
function blurAmount(filter: string): number {
  const match = /blur\(([\d.]+)px\)/.exec(filter);
  return match === null ? Number.NaN : Number(match[1]);
}

/**
 * Toggles the app's own appearance control (the desktop sidebar's theme button at a
 * desktop width, so the change reaches the theme provider and its persistence instead
 * of racing a raw localStorage write), then returns to the phone width.
 */
async function useDarkTheme(page: Page): Promise<void> {
  await page.setViewportSize({ width: 900, height: 700 });
  if (!(await page.locator('html').evaluate((element) => element.classList.contains('dark')))) {
    await page.getByRole('button', { name: 'Toggle theme' }).click();
  }
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.setViewportSize(PHONE);
  await expect(page.locator('html')).toHaveClass(/dark/);
}

/**
 * Samples the shell every animation frame: the tab bar must stay single, the page
 * must hold one heading under any sheet, the outlet must never paint nothing, and
 * a departing sheet must not come back.
 */
interface Frame {
  bars: number;
  dialogs: number;
  sheet: boolean;
  open: boolean;
  closed: boolean;
  headings: number;
  blank: boolean;
}

declare global {
  interface Window {
    glassChromeFrames?: { frames: Frame[]; stop: () => void };
  }
}

async function startFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const frames: Frame[] = [];
    let running = true;
    const rendered = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      return element !== null && element.getClientRects().length > 0 ? element : null;
    };
    const read = () => {
      const main = document.querySelector('main');
      const outlet = main?.lastElementChild as HTMLElement | null | undefined;
      const popup = rendered('[role="dialog"]');
      frames.push({
        bars: document.querySelectorAll('[data-mobile-bottom-nav]').length,
        dialogs: document.querySelectorAll('[role="dialog"]').length,
        sheet: popup !== null || rendered('.glass-scrim') !== null,
        open: popup?.hasAttribute('data-open') ?? false,
        closed: popup?.hasAttribute('data-closed') ?? false,
        headings: [...(main?.querySelectorAll('h1') ?? [])].filter(
          (heading) => heading.getClientRects().length > 0,
        ).length,
        blank:
          outlet === null ||
          outlet === undefined ||
          outlet.innerText.trim() === '' ||
          main?.querySelector('output[aria-label="Loading page"]') !== null,
      });
      if (running) requestAnimationFrame(read);
    };
    read();
    window.glassChromeFrames = {
      frames,
      stop: () => {
        running = false;
      },
    };
  });
}

async function stopFrames(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const sampler = window.glassChromeFrames;
    if (sampler === undefined) throw new Error('frame sampling was not started');
    sampler.stop();
    return sampler.frames;
  });
}

function expectCleanChrome(frames: Frame[]): void {
  expect(frames.filter((frame) => frame.bars !== 1).length, 'frames without exactly one bar').toBe(
    0,
  );
  expect(frames.filter((frame) => frame.dialogs > 1).length, 'frames with two dialogs').toBe(0);
  expect(frames.filter((frame) => frame.headings > 1).length, 'frames with two headings').toBe(0);
  expect(frames.filter((frame) => frame.blank).length, 'frames with a blank outlet').toBe(0);
}

test('Given the glass ladder, When the light and dark samples render, Then every tier stacks blur, tint, bevel light and a rim', async ({
  page,
  quickOnboarding,
}, testInfo) => {
  await page.setViewportSize(PHONE);
  await stubCapableHardware(page);
  await page.reload();
  await page.goto('/design-system#glass');
  await expect(page.getByTestId('section-glass')).toBeVisible();

  for (const theme of ['light', 'dark'] as const) {
    const alphas: Record<(typeof TIERS)[number], number> = {
      thin: 0,
      regular: 0,
      thick: 0,
      stage: 0,
    };

    for (const tier of TIERS) {
      const surface = page.getByTestId(`glass-full-tier-${tier}-${theme}`);
      await expect(surface).toBeVisible();
      const styles = await glassStyles(surface);

      expect(styles.tier, `${theme} ${tier} tier`).toBe(tier);
      expect(blurAmount(styles.backdrop), `${theme} ${tier} blur`).toBe(BLUR[tier]);
      expect(styles.image, `${theme} ${tier} stacked light`).toContain('radial-gradient');
      expect(styles.image, `${theme} ${tier} sheen`).toContain('linear-gradient');
      expect(styles.shadow, `${theme} ${tier} inner shadows`).toMatch(/inset/);
      expect(styles.shadow.match(/inset/g)?.length ?? 0, `${theme} ${tier} shadow count`).toBe(4);
      expect(styles.borderWidth, `${theme} ${tier} hairline`).toBe('1px');
      expect(alpha(styles.tint), `${theme} ${tier} tint`).toBeGreaterThan(0);
      alphas[tier] = alpha(styles.tint);
    }

    // The ladder is monotonic: thicker glass carries more inner light; the stage is
    // its own plate, so only the three app tiers are compared in order.
    expect(alphas.thick, `${theme} thick > regular tint`).toBeGreaterThan(alphas.regular);
    expect(alphas.regular, `${theme} regular > thin tint`).toBeGreaterThan(alphas.thin);
  }

  const lightPanel = page.getByTestId('glass-full-tier-thick-light');
  const darkPanel = page.getByTestId('glass-full-tier-thick-dark');
  await lightPanel.screenshot({ path: testInfo.outputPath('glass-ladder-thick-light.png') });
  await darkPanel.screenshot({ path: testInfo.outputPath('glass-ladder-thick-dark.png') });
  await page.screenshot({
    path: testInfo.outputPath('glass-ladder-light-dark.png'),
    fullPage: false,
  });
});

test('Given the phone shell, When it renders in light and dark, Then the tab bar, page header and sheet all show layered glass', async ({
  page,
  quickOnboarding,
}, testInfo) => {
  await page.setViewportSize(PHONE);
  await stubCapableHardware(page);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-glass', 'full');
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await expect(page.locator('[data-page-header]')).toBeVisible();

  const bar = page.locator('[data-mobile-bottom-nav][data-glass-tier="thick"]');
  await expect(bar).toBeVisible();
  const barLight = await glassStyles(bar);
  expect(blurAmount(barLight.backdrop)).toBe(32);
  expect(alpha(barLight.tint)).toBeGreaterThan(0);
  expect(barLight.image).toContain('radial-gradient');
  expect(barLight.fill, 'light thick fill').toBe('rgba(255, 255, 255, 0.82)');

  await page.screenshot({ path: testInfo.outputPath('glass-shell-light.png') });

  // The phone layout shows the More button; the desktop project has no touch, so click
  // (the WebKit-profile block below uses tap under its touch profile).
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const more = page.getByRole('dialog', { name: 'More' });
  await expect(more).toBeVisible();
  // Past the 300 ms slide-in, so the screenshot and the styles sample the resting sheet.
  await page.waitForTimeout(450);
  const sheetSurface = more.locator('[data-glass-tier="thick"]');
  const sheetLight = await glassStyles(sheetSurface);
  expect(blurAmount(sheetLight.backdrop)).toBe(32);
  expect(alpha(sheetLight.tint)).toBeGreaterThan(0);
  expect(sheetLight.fill, 'light sheet fill').toBe('rgba(255, 255, 255, 0.82)');
  await page.screenshot({ path: testInfo.outputPath('glass-more-sheet-light.png') });
  await more.getByRole('button', { name: 'Close' }).click();
  await expect(more).toHaveCount(0);

  await useDarkTheme(page);
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await expect(page.locator('[data-page-header]')).toBeVisible();
  const barDark = await glassStyles(
    page.locator('[data-mobile-bottom-nav][data-glass-tier="thick"]'),
  );
  expect(blurAmount(barDark.backdrop)).toBe(32);
  expect(alpha(barDark.tint)).toBeGreaterThan(0);
  expect(alpha(barDark.tint)).toBeLessThan(alpha(barLight.tint));
  expect(barDark.fill, 'dark thick fill').toBe('rgba(20, 18, 16, 0.78)');
  await page.screenshot({ path: testInfo.outputPath('glass-shell-dark.png') });

  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const moreDark = page.getByRole('dialog', { name: 'More' });
  await expect(moreDark).toBeVisible();
  await page.waitForTimeout(450);
  const sheetDark = await glassStyles(moreDark.locator('[data-glass-tier="thick"]'));
  expect(blurAmount(sheetDark.backdrop)).toBe(32);
  expect(alpha(sheetDark.tint)).toBeGreaterThan(0);
  expect(sheetDark.fill, 'dark sheet fill').toBe('rgba(20, 18, 16, 0.78)');
  await page.screenshot({ path: testInfo.outputPath('glass-more-sheet-dark.png') });
});

test('Given reduced transparency, When glass renders, Then every tier keeps its opaque fill and drops the layered decoration', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto('/design-system#glass');
  await expect(page.getByTestId('section-glass')).toBeVisible();

  for (const theme of ['light', 'dark'] as const) {
    for (const tier of TIERS) {
      const surface = page.getByTestId(`glass-reduced-tier-${tier}-${theme}`);
      await expect(surface).toBeVisible();
      const styles = await glassStyles(surface);
      expect(styles.backdrop, `${theme} ${tier} blur`).toBe('none');
      expect(styles.tint, `${theme} ${tier} tint`).toBe('rgba(0, 0, 0, 0)');
      expect(styles.image, `${theme} ${tier} light`).toBe('none');
      expect(styles.shadow, `${theme} ${tier} shadows`).toBe('none');
      // The opaque resolution still names the tier's surface: hierarchy survives. The
      // stage keeps its documented .88 black plate (DESIGN.md §2.5), not a full opacity.
      if (tier === 'stage') {
        expect(alpha(styles.fill), `${theme} stage plate`).toBeCloseTo(0.88, 2);
      } else {
        expect(styles.fill, `${theme} ${tier} fill`).toMatch(/^rgb\(/);
        expect(alpha(styles.fill), `${theme} ${tier} opaque`).toBe(1);
      }
    }
  }
});

test('Given the OS requests reduced motion, When the shell renders, Then the profile resolves cheap and no displacement surface exists', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-glass', 'cheap');

  const bar = page.locator('[data-mobile-bottom-nav][data-glass-tier="thick"]');
  await expect(bar).toBeVisible();
  const styles = await glassStyles(bar);
  expect(styles.backdrop).toBe('none');
  expect(styles.image).toBe('none');
  expect(styles.shadow).toBe('none');
  expect(styles.fill).toBe('rgb(255, 255, 255)');
  await expect(page.locator('[data-refraction-surface]')).toHaveCount(0);
});

test.describe('iPhone WebKit profile', () => {
  test.use({
    userAgent: IPHONE_UA,
    viewport: PHONE,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });

  test('Given the iPhone profile, When a tab is tapped and the More sheet closes, Then no frame reopens the sheet, doubles chrome or blanks the outlet', async ({
    page,
    quickOnboarding,
  }, testInfo) => {
    await page.setViewportSize(PHONE);
    await stubCapableHardware(page);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'full');
    await expect(page.locator('[data-mobile-bottom-nav][data-glass-tier="thick"]')).toBeVisible();

    await startFrames(page);
    await page
      .locator('[data-mobile-bottom-nav]')
      .getByRole('link', { name: 'Search', exact: true })
      .tap();
    await expect(page).toHaveURL(/\/search$/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Search', exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await page.waitForTimeout(300);
    const tabFrames = await stopFrames(page);
    expectCleanChrome(tabFrames);
    expect(tabFrames.filter((frame) => frame.sheet).length, 'tab tap opened a sheet').toBe(0);

    await page.getByRole('button', { name: 'Open navigation menu' }).tap();
    const more = page.getByRole('dialog', { name: 'More' });
    await expect(more).toBeVisible();
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('glass-iphone-profile.png') });

    await startFrames(page);
    await more.getByRole('button', { name: 'Close' }).tap();
    await expect(more).toHaveCount(0, { timeout: 10_000 });
    // Past the 400 ms routing fallback: a late reopen would be sampled.
    await page.waitForTimeout(600);
    const closeFrames = await stopFrames(page);
    expectCleanChrome(closeFrames);
    const gone = closeFrames.findIndex((frame) => !frame.sheet);
    expect(gone, 'the sheet leaves').toBeGreaterThan(0);
    expect(
      closeFrames.slice(gone).filter((frame) => frame.sheet).length,
      'frames where the sheet is back after it left',
    ).toBe(0);
    expect(new Set(closeFrames.slice(gone).map((frame) => frame.headings))).toEqual(new Set([1]));
  });
});
