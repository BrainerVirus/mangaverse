import { expect, type Page } from '@playwright/test';

import { stubCapableHardware, test } from './helpers.js';

/**
 * App navigation redesign — Option A "Ink Spine" (owner-approved 2026-12-18).
 *
 * Proves the family on the served production build at all three screen classes and in
 * representative themes (Hanko Pop light/dark, the long-name Mecha Draft, Sumi Glass and
 * Shōjo Bloom): the active destination is a raised themed tab/seal with the primary ink (not
 * the old flat grey pill), nothing clips or scrolls sideways, the theme menu opens with the 7
 * real themes and appearance control, Ctrl+\ collapses to the rail, and the phone More sheet
 * carries the stacked theme value.
 */
test.describe.configure({ timeout: 240_000 });

const THEMES = [
  { id: 'hanko-pop', name: 'Hanko Pop', dark: false },
  { id: 'hanko-pop', name: 'Hanko Pop', dark: true },
  { id: 'mecha-draft', name: 'Mecha Draft', dark: false },
  { id: 'sumi-glass', name: 'Sumi Glass', dark: false },
  { id: 'shojo-bloom', name: 'Shōjo Bloom', dark: false },
] as const;

function watchConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

const WIDTHS = [
  { width: 390, height: 844, shell: 'phone' },
  { width: 834, height: 1112, shell: 'tablet' },
  { width: 1440, height: 900, shell: 'desktop' },
] as const;

async function applyTheme(page: Page, name: string, dark: boolean): Promise<void> {
  await page.goto('/theme');
  await page.getByRole('button', { name: `Select ${name} theme` }).click();
  if (dark) {
    await page
      .getByRole('radiogroup', { name: 'Color mode' })
      .getByRole('radio', { name: 'Dark', exact: true })
      .click();
  }
  if (dark) await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
}

async function overflow(page: Page): Promise<{ document: number; main: number }> {
  return page.evaluate(() => {
    const main = document.querySelector('main');
    return {
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: main === null ? 0 : main.scrollWidth - main.clientWidth,
    };
  });
}

async function readToken(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.backgroundColor = `var(${name})`;
    document.body.append(probe);
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return value;
  }, token);
}

for (const theme of THEMES) {
  test(`Given ${theme.name}${theme.dark ? ' dark' : ''}, Then Ink Spine is themed and unclipped at 390, 834 and 1440`, async ({
    page,
    quickOnboarding,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const consoleErrors = watchConsoleErrors(page);
    await stubCapableHardware(page);
    await applyTheme(page, theme.name, theme.dark);

    for (const { width, height, shell } of WIDTHS) {
      await page.setViewportSize({ width, height });
      await page.goto('/library');
      await expect(page.getByRole('heading', { name: 'Library' }).first()).toBeVisible({
        timeout: 30_000,
      });

      const metrics = await overflow(page);
      expect(metrics.document, `${shell} document overflow`).toBeLessThanOrEqual(0);
      expect(metrics.main, `${shell} main overflow`).toBeLessThanOrEqual(0);

      const primary = await readToken(page, '--primary');
      const edge = await readToken(page, '--edge');

      if (shell === 'desktop') {
        const aside = page.locator('[data-ink-spine="sidebar"]');
        await expect(aside).toBeVisible();
        await expect(aside).toHaveCSS('width', '256px');
        const active = aside.locator('a[aria-current="page"]');
        await expect(active).toHaveCount(1);
        await expect(active).toHaveAttribute('aria-label', 'Library');
        const activeStyle = await active.evaluate((element) => {
          const style = getComputedStyle(element);
          const icon = element.querySelector<HTMLElement>('[data-nav-icon]');
          const iconStyle = icon === null ? null : getComputedStyle(icon);
          const spine = getComputedStyle(element, '::before');
          return {
            background: style.backgroundColor,
            shadow: style.boxShadow,
            outlineWidth: style.outlineWidth,
            outlineColor: style.outlineColor,
            iconBackground: iconStyle?.backgroundColor ?? '',
            iconColor: iconStyle?.color ?? '',
            spineWidth: spine.width,
            spineBackground: spine.backgroundColor,
          };
        });
        expect(activeStyle.background, 'active tab paper fill').not.toBe('rgba(0, 0, 0, 0)');
        expect(activeStyle.shadow, 'active tab elevation').not.toBe('none');
        expect(Number.parseFloat(activeStyle.outlineWidth)).toBeGreaterThan(0);
        expect(activeStyle.outlineColor).toBe(edge);
        expect(activeStyle.iconBackground, 'active primary seal').toBe(primary);
        expect(activeStyle.iconColor).not.toBe(activeStyle.background);
        expect(activeStyle.spineWidth, '5px primary spine').toBe('5px');
        expect(activeStyle.spineBackground).toBe(primary);
        // The theme row keeps name over mode without overflowing the row.
        const themeRow = aside.getByRole('button', { name: /^Theme: / });
        await expect(themeRow).toBeVisible();
        const rowOverflow = await themeRow.evaluate((element) => ({
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        }));
        expect(rowOverflow.scrollWidth).toBeLessThanOrEqual(rowOverflow.clientWidth + 1);
      } else if (shell === 'tablet') {
        const rail = page.locator('[data-tablet-rail]');
        await expect(rail).toBeVisible();
        await expect(rail).toHaveCSS('width', '84px');
        await expect(rail).toHaveAttribute('data-ink-spine', 'rail');
        await expect(rail.locator('a[aria-current="page"]')).toHaveCount(1);
        const indicator = rail.locator('[data-rail-indicator]');
        await expect(indicator).toHaveCSS('background-color', primary);
        await expect(rail.getByRole('button', { name: /^Theme: / })).toBeVisible();
      } else {
        const bar = page.locator('[data-mobile-bottom-nav]');
        await expect(bar).toBeVisible();
        const active = bar.locator('a[aria-current="page"]');
        await expect(active).toHaveCount(1);
        const indicator = bar.locator('[data-tab-indicator]');
        await expect(indicator).toHaveCSS('background-color', primary);
        const iconColor = await active
          .locator('svg')
          .evaluate((element) => getComputedStyle(element).color);
        expect(iconColor).not.toBe('rgba(0, 0, 0, 0)');
        const minTarget = await bar.evaluate((element) =>
          Math.min(
            ...[...element.querySelectorAll('a, button')].map(
              (control) => control.getBoundingClientRect().height,
            ),
          ),
        );
        expect(minTarget).toBeGreaterThanOrEqual(44);
      }

      await page.screenshot({
        path: testInfo.outputPath(`nav-${theme.id}-${theme.dark ? 'dark' : 'light'}-${width}.png`),
      });
    }
    expect(consoleErrors, `${theme.name} console errors`).toEqual([]);
  });
}

test('Given Mecha Draft, When the theme row opens the menu, Then the 7 themes, appearance control and All themes work without overflow', async ({
  page,
  quickOnboarding,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const consoleErrors = watchConsoleErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await applyTheme(page, 'Mecha Draft', false);
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library' }).first()).toBeVisible({
    timeout: 30_000,
  });

  const row = page.getByRole('button', { name: /^Theme: Mecha Draft, / });
  await row.click();
  const menu = page.getByRole('dialog', { name: 'Theme' });
  await expect(menu).toBeVisible();
  const themeList = menu.getByRole('list', { name: 'Theme' });
  await expect(themeList.getByRole('button')).toHaveCount(7);
  await expect(themeList.getByRole('button', { name: /Hanko Pop/ })).toContainText('Default');
  await expect(menu.getByRole('radiogroup', { name: 'Appearance' })).toBeVisible();
  const box = await menu.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1440);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(900);
  // "Mecha Draft" is long; the row must not escape its row or hide the check.
  for (const name of ['Mecha Draft', 'Hanko Pop']) {
    const button = themeList.getByRole('button', { name: new RegExp(name) });
    const geometry = await button.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
  }
  await page.screenshot({ path: testInfo.outputPath('theme-menu-mecha-draft.png') });

  await menu.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: 'Theme: Mecha Draft, Dark' })).toBeFocused();

  await page.getByRole('button', { name: 'Theme: Mecha Draft, Dark' }).click();
  const reopened = page.getByRole('dialog', { name: 'Theme' });
  await expect(reopened).toBeVisible();
  await reopened.getByRole('button', { name: 'All themes…' }).click();
  await expect(page).toHaveURL(/\/theme$/, { timeout: 20_000 });
  await expect(reopened).toBeHidden();
  expect(consoleErrors, 'theme menu console errors').toEqual([]);
});

test('Given the desktop sidebar, When Ctrl+\\ is pressed, Then the 76px collapsed rail toggles and its tooltip still shows the label and shortcut', async ({
  page,
  quickOnboarding,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const consoleErrors = watchConsoleErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await applyTheme(page, 'Mecha Draft', true);
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library' }).first()).toBeVisible({
    timeout: 30_000,
  });
  const aside = page.locator('[data-ink-spine="sidebar"]');
  await expect(aside).toHaveCSS('width', '256px');

  await page.keyboard.press('ControlOrMeta+\\');
  await expect(aside).toHaveCSS('width', '76px');
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await expect(aside.getByRole('button', { name: /^Theme: / })).toHaveAttribute(
    'aria-label',
    'Theme: Mecha Draft, Dark',
  );
  await page.screenshot({ path: testInfo.outputPath('collapsed-rail-mecha-draft-dark.png') });

  await aside.getByRole('link', { name: 'Library', exact: true }).focus();
  await page.keyboard.press('Tab');
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveAttribute('data-side', 'right');
  await expect(tooltip).toContainText('Search');

  await page.keyboard.press('ControlOrMeta+\\');
  await expect(aside).toHaveCSS('width', '256px');
  await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
  expect(consoleErrors, 'collapsed rail console errors').toEqual([]);
});

test('Given a phone, When More opens, Then the themed sheet carries the stacked theme value and the theme menu', async ({
  page,
  quickOnboarding,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const consoleErrors = watchConsoleErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await applyTheme(page, 'Mecha Draft', false);
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library' }).first()).toBeVisible({
    timeout: 30_000,
  });

  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const sheet = page.getByRole('dialog', { name: 'More' });
  await expect(sheet).toBeVisible();
  const row = sheet.getByRole('button', { name: 'Theme: Mecha Draft, Light' });
  await expect(row).toBeVisible();
  const rowGeometry = await row.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(rowGeometry.scrollWidth).toBeLessThanOrEqual(rowGeometry.clientWidth + 1);
  await page.screenshot({ path: testInfo.outputPath('more-sheet-mecha-draft.png') });

  await row.click();
  const menu = page.getByRole('dialog', { name: 'Theme' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('list', { name: 'Theme' }).getByRole('button')).toHaveCount(7);
  const box = await menu.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath('more-sheet-theme-menu-mecha-draft.png') });
  expect(consoleErrors, 'More sheet console errors').toEqual([]);
});
