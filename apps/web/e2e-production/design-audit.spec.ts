import { expect, type Page } from '@playwright/test';

import {
  MANGADEX_APP_MANGA_ID,
  openCommandPalette,
  openOnboarding,
  signInOnLanding,
  stubCapableHardware,
  test,
} from './helpers.js';

test.describe.configure({ timeout: 120_000 });

/**
 * The remaining surfaces from #230 slices 5-6: settings, theme, migration, backup,
 * storage, diagnostics, extensions, search/discover and onboarding. The shell,
 * Library, detail and reader have their own design specs.
 */
const ROUTES = [
  { path: '/settings', heading: 'Settings' },
  { path: '/settings/app', heading: 'App settings' },
  { path: '/settings/reader', heading: 'Reader settings' },
  { path: '/settings/updates', heading: 'Updates' },
  { path: '/theme', heading: 'Theme' },
  { path: '/advanced/theme', heading: 'Theme editor' },
  { path: '/advanced/migration', heading: 'Migration' },
  { path: '/backup', heading: 'Backup & Restore' },
  { path: '/storage', heading: 'Storage' },
  { path: '/advanced/diagnostics', heading: 'Diagnostics' },
  { path: '/extensions', heading: 'Extensions' },
  { path: '/search', heading: 'Search' },
  { path: '/discover', heading: 'Discover' },
  { path: '/library', heading: 'Library' },
  { path: `/manga/${MANGADEX_APP_MANGA_ID}`, heading: 'Kuro no Shoukanshi' },
  { path: '/does/not/exist', heading: 'Page not found', frame: false },
] as const;

const THEMES = ['light', 'dark'] as const;
const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1280', width: 1280, height: 800 },
  { name: '1024', width: 1024, height: 768 },
  { name: '768', width: 768, height: 1024 },
  { name: '390', width: 390, height: 844 },
] as const;

async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  if (theme === 'light') return;
  await page.goto('/theme');
  await page
    .getByRole('radiogroup', { name: 'Color mode' })
    .getByRole('radio', { name: 'Dark', exact: true })
    .click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
}

/** The routes must not push the document past the viewport at either width. */
async function expectNoHorizontalOverflow(page: Page, where: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${where} overflows by ${overflow}px`).toBeLessThanOrEqual(1);
}

for (const theme of THEMES) {
  for (const viewport of VIEWPORTS) {
    test(`Given ${theme} at ${viewport.width}px, Then the remaining surfaces share the shipped geometry`, async ({
      page,
      quickOnboarding,
      mockMangaDex,
    }, testInfo) => {
      // Audit the real glass/wash, not the reduced-motion solid fallback (its own
      // specs cover that); screenshots settle the route fade before capture.
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await stubCapableHardware(page);
      // The fixture's onboarding document loaded before the init script; reload so the
      // capable-hardware stub is in effect before the profile is resolved.
      await page.reload();
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await setTheme(page, theme);
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'full');

      for (const route of ROUTES) {
        await page.goto(route.path);
        await expect(page.getByRole('heading', { name: route.heading }).first()).toBeVisible({
          timeout: 30_000,
        });
        await expectNoHorizontalOverflow(page, route.path);

        if (route.path === '/search') {
          // Focus is never the accent: in either theme the field's ring is --ring.
          const ring = await page
            .getByLabel('Search manga')
            .evaluate((element) => getComputedStyle(element).boxShadow);
          expect(ring).not.toContain('rgb(255, 90, 60)');
          expect(ring).not.toContain('rgb(255, 122, 92)');
        }

        // DESIGN.md §4/§6 gutters follow phone/tablet/desktop screen classes, not Tailwind lg.
        if (route.frame !== false) {
          const frame = page
            .getByRole('heading', { name: route.heading })
            .first()
            .locator('xpath=ancestor::*[@data-page-container][1]');
          await expect(frame).toHaveCount(1);
          // Discover lines up with its poster's text, 48px in (§7.4.1).
          const desktopPadding = route.path === '/discover' ? '48px' : '32px';
          const expectedPadding =
            viewport.width < 600 ? '16px' : viewport.width < 1100 ? '24px' : desktopPadding;
          await expect(frame).toHaveCSS('padding-left', expectedPadding);
        }

        if (process.env.DESIGN_AUDIT_SCREENSHOTS) {
          await page.waitForTimeout(350);
          const slug = route.path.replaceAll('/', '-').replace(/^-/, '');
          await page.screenshot({
            path: testInfo.outputPath(`audit-${theme}-${viewport.name}-${slug}.png`),
          });
        }
      }
      expect(mockMangaDex.count, 'the audit exercised mocked provider data').toBeGreaterThan(0);
    });
  }
}

test('Given the search field, Then it is the approved 44px pill rather than a form control', async ({
  page,
  quickOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/search');

  const input = page.getByLabel('Search manga');
  await expect(input).toBeVisible({ timeout: 30_000 });
  await expect(input).toHaveCSS('border-radius', '9999px');
  await expect(input).toHaveCSS('height', '44px');
  // Autofocus is focus-visible on a text field: the ring is the neutral --ring
  // token, never the primary accent (DESIGN.md §3/§6).
  const ring = await input.evaluate((element) => getComputedStyle(element).boxShadow);
  // The default light theme paints the neutral --ring (#121010), never the stamp red.
  expect(ring).toContain('rgb(18, 16, 16)');
  expect(ring).not.toContain('rgb(200, 38, 27)');
});

test('Given the command palette and a dialog, Then both sit on 24px thick glass', async ({
  page,
  quickOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/library');
  await expect(page.locator('html')).toHaveAttribute('data-glass', 'full');

  const palette = await openCommandPalette(page);
  await expect(palette.locator('[data-glass-tier="thick"]')).toBeVisible();
  await expect(palette.locator('[data-glass-tier="thick"]')).toHaveCSS('border-radius', '24px');
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();

  await page.goto('/design-system');
  await page.getByTestId('dialog-trigger').click();
  const dialog = page.getByRole('dialog', { name: 'A focused decision' });
  await expect(dialog).toBeVisible();
  const surface = dialog.locator('[data-glass-tier="thick"]');
  await expect(surface).toHaveCSS('border-radius', '24px');
  // A dialog is a foreground surface: the theme's opaque thick glass, not a content card.
  await expect(surface).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
});

test('Given a phone, Then the More sheet is a solid plate with the 24px corner and no pre-restyle corner', async ({
  page,
  quickOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/library');
  await expect(page.locator('html')).toHaveAttribute('data-glass', 'full');

  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const more = page.getByRole('dialog', { name: 'More' });
  await expect(more).toBeVisible();
  const surface = more.locator('[data-sheet-surface="solid"]');
  await expect(surface).toBeVisible();
  const radii = await surface.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      topLeft: style.borderTopLeftRadius,
      topRight: style.borderTopRightRadius,
      bottomLeft: style.borderBottomLeftRadius,
      bottomRight: style.borderBottomRightRadius,
    };
  });
  // The bottom sheet keeps the 24px glass radius at the top and is flush at the bottom.
  expect(radii).toEqual({
    topLeft: '24px',
    topRight: '24px',
    bottomLeft: '0px',
    bottomRight: '0px',
  });
  // The old 16px step must not survive anywhere on the popup.
  const popupRadius = await more.evaluate((element) => getComputedStyle(element).borderRadius);
  expect(popupRadius).not.toContain('16px');
  await more.getByRole('button', { name: 'Close' }).click();
  await expect(more).toBeHidden();
});

for (const viewport of VIEWPORTS) {
  test(`Given onboarding fresh at ${viewport.width}px, Then each step holds the pill controls in both appearances`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stubCapableHardware(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });

    // The account gate (owner decision 6d1280f9) hands a signed-out /onboarding
    // to the landing, so this fresh-profile walk signs in first and then audits
    // the same setup steps on the signed-in session the gate serves.
    await signInOnLanding(page);
    await openOnboarding(page);
    await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible({
      timeout: 30_000,
    });
    await expectNoHorizontalOverflow(page, `onboarding welcome at ${viewport.width}`);
    if (process.env.DESIGN_AUDIT_SCREENSHOTS) {
      await page.screenshot({
        path: testInfo.outputPath(`audit-onboarding-${viewport.name}-welcome.png`),
      });
    }

    const continueButton = page.getByRole('button', { name: 'Get started', exact: true });
    await expect(continueButton).toHaveCSS('border-radius', '14px');
    await continueButton.click();
    await expect(page.getByRole('heading', { name: 'Make it yours' })).toBeVisible();
    await expectNoHorizontalOverflow(page, `onboarding theme at ${viewport.width}`);
    if (process.env.DESIGN_AUDIT_SCREENSHOTS) {
      await page.screenshot({
        path: testInfo.outputPath(`audit-onboarding-${viewport.name}-light.png`),
      });
    }

    await page.getByRole('radio', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    if (process.env.DESIGN_AUDIT_SCREENSHOTS) {
      await page.screenshot({
        path: testInfo.outputPath(`audit-onboarding-${viewport.name}-dark.png`),
      });
    }
  });
}

test('Given an open reader, When nobody interacts, Then no shell decoration or animation runs on the stage', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).click();
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  // Let the page-enter tween finish, then observe the resting stage.
  await page.waitForTimeout(900);

  await expect(page.locator('[data-ambient-backdrop]')).toHaveCount(0);
  await expect(page.locator('[data-cover-glow]')).toHaveCount(0);

  const running = await page.evaluate(() => {
    const surface = document.querySelector('[data-testid="reader-surface"]');
    return document
      .getAnimations()
      .filter((animation) => {
        const effect = animation.effect as KeyframeEffect | null;
        const target = effect?.target as Element | null;
        if (animation.playState !== 'running' || target === null) return false;
        if (surface === null || !surface.contains(target)) return false;
        // A loading placeholder is not the reading surface; its pulse is the shared
        // skeleton (and is disabled under reduced motion on its own).
        if (target.closest('.animate-pulse') !== null) return false;
        // Only a looping decoration would keep moving while the reader is idle.
        return effect?.getTiming().iterations === Infinity;
      })
      .map((animation) => (animation as CSSAnimation).animationName);
  });
  expect(running).toEqual([]);
});
