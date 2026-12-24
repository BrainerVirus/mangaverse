import { devices, expect, type Locator, type Page } from '@playwright/test';

import { stubCapableHardware, switchToSpanish, test } from './helpers.js';

/**
 * App navigation redesign — Option A "Ink Spine" (owner-approved 2026-12-18).
 *
 * Proves the family on the served production build at all three screen classes and in
 * representative themes (Hanko Pop light/dark, the long-name Mecha Draft, Sumi Glass and
 * Shōjo Bloom): the active destination is a raised themed tab/seal with the primary ink (not
 * the old flat grey pill), nothing clips or scrolls sideways, the theme menu opens with the 7
 * real themes and appearance control, Ctrl+\ collapses to the rail, and the phone More sheet
 * carries the theme value and turns to its own Theme page (#768).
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

test('Given a phone, When More opens, Then the themed sheet carries the theme value and turns to its Theme page', async ({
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

const MANGA_THEME_IDS = [
  'hanko-pop',
  'sumi-tone',
  'sumi-glass',
  'gekiga',
  'shojo-bloom',
  'neon-yatai',
  'mecha-draft',
] as const;

/** Every control of `panel`, scrolled to in turn: on screen, hit by a press, and its size. */
async function reachControls(page: Page, panel: Locator) {
  const controls = panel.locator('button, [role="radio"]');
  const reached: { name: string; width: number; height: number; clipped: boolean; hit: boolean }[] =
    [];
  for (const control of await controls.all()) {
    await control.scrollIntoViewIfNeeded();
    reached.push(
      await control.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const target = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return {
          name: element.getAttribute('aria-label') ?? element.textContent ?? '',
          width: box.width,
          height: box.height,
          clipped:
            box.left < 0 ||
            box.top < 0 ||
            box.right > innerWidth ||
            box.bottom > innerHeight ||
            [element, ...element.querySelectorAll('span')].some(
              (part) => part.scrollWidth > part.clientWidth + 1 && part.clientWidth > 0,
            ),
          hit: target !== null && element.contains(target),
        };
      }),
    );
  }
  return reached;
}

/** Pairs of controls whose boxes overlap, measured in one frame. */
async function overlaps(panel: Locator): Promise<string[]> {
  return panel.evaluate((element) => {
    const boxes = [...element.querySelectorAll('button, [role="radio"]')].map((control) => ({
      name: control.getAttribute('aria-label') ?? control.textContent ?? '',
      box: control.getBoundingClientRect(),
    }));
    return boxes.flatMap((a, index) =>
      boxes
        .slice(index + 1)
        .filter(
          (b) =>
            Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 0.5 &&
            Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 0.5,
        )
        .map((b) => `${a.name} / ${b.name}`),
    );
  });
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
]) {
  test.describe(`Given a Spanish phone at ${viewport.width}x${viewport.height} (#768)`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test('When Tema opens inside Más, Then every theme and mode works and Back returns to Más, then closes', async ({
      page,
      browserName,
      quickOnboarding,
    }, testInfo) => {
      await switchToSpanish(page);
      await page.goto('/discover');
      // An in-app step, so Back has a page of the app to return to.
      await page.getByRole('link', { name: 'Biblioteca', exact: true }).tap();
      await expect(page).toHaveURL(/\/library$/);

      const opener = page.getByRole('button', { name: 'Abrir menú de navegación' });
      const more = page.getByRole('dialog', { name: 'Más' });
      const theme = page.getByRole('dialog', { name: 'Tema' });
      const themeRow = more.getByRole('button', { name: /^Tema: / });
      const openTheme = async () => {
        await themeRow.tap();
        await expect(theme).toBeVisible();
        await expect(theme.getByRole('button', { name: 'Atrás' })).toBeFocused();
      };

      await opener.tap();
      await expect(more).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: testInfo.outputPath('mas.png') });
      await openTheme();
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await page.screenshot({ path: testInfo.outputPath('tema.png') });

      // Two columns of equal tiles, and only the current one wears the primary outline.
      const tiles = await theme.locator('[data-theme-choice]').evaluateAll((elements) =>
        elements.map((element) => {
          const { left, width } = element.getBoundingClientRect();
          const { outlineStyle, outlineWidth } = getComputedStyle(element);
          return {
            left: Math.round(left),
            width: Math.round(width),
            outlined: outlineStyle === 'solid' && outlineWidth === '2px',
          };
        }),
      );
      expect(new Set(tiles.map((tile) => tile.left)).size).toBe(2);
      expect(new Set(tiles.map((tile) => tile.width)).size).toBe(1);
      expect(tiles.map((tile) => tile.outlined)).toEqual([true, ...Array(6).fill(false)]);
      await expect(theme.locator('[data-slot="sheet-handle"]')).toBeVisible();

      // Back, Close, 3 modes, 7 themes and "Editor de temas".
      const reached = await reachControls(page, theme);
      expect(reached).toHaveLength(13);
      for (const control of reached) {
        expect(control.height, `${control.name} height`).toBeGreaterThanOrEqual(44);
        expect(control.width, `${control.name} width`).toBeGreaterThanOrEqual(44);
        expect(control.clipped, `${control.name} is clipped`).toBe(false);
        expect(control.hit, `${control.name} takes its own press`).toBe(true);
      }
      expect(await overlaps(theme)).toEqual([]);
      await expect(theme.getByText('Predeterminado')).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath('tema-end.png') });

      const canvases = new Set<string>();
      for (const id of MANGA_THEME_IDS.toReversed()) {
        const choice = theme.locator(`[data-theme-choice="${id}"]`);
        await choice.tap();
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        await expect(theme.locator('[aria-pressed="true"]')).toHaveCount(1);
        canvases.add(await readToken(page, '--primary'));
        await page.screenshot({ path: testInfo.outputPath(`tema-${id}.png`) });
      }
      expect(canvases.size, 'each theme repaints the app').toBeGreaterThan(4);

      const html = page.locator('html');
      const mode = (name: string) => theme.getByRole('radio', { name, exact: true });
      await mode('Oscuro').tap();
      await expect(html).toHaveClass(/\bdark\b/);
      await page.screenshot({ path: testInfo.outputPath('tema-dark.png') });
      await mode('Claro').tap();
      await expect(html).not.toHaveClass(/\bdark\b/);
      await mode('Sistema').tap();
      await expect(mode('Sistema')).toBeChecked();
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(html).toHaveClass(/\bdark\b/);
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(html).not.toHaveClass(/\bdark\b/);

      // The in-sheet Back, then Escape, then the browser's Back: each returns to Más.
      await theme.getByRole('button', { name: 'Atrás' }).tap();
      await expect(themeRow).toBeFocused();
      await openTheme();
      await page.keyboard.press('Escape');
      await expect(themeRow).toBeFocused();
      await openTheme();
      await page.goBack();
      await expect(themeRow).toBeFocused();
      await expect(theme).toHaveCount(0);
      await expect(page).toHaveURL(/\/library$/);

      // A second Back closes the sheet and stays on the page; a third leaves the page.
      await page.goBack();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page).toHaveURL(/\/library$/);
      // Safari never focuses a tapped button, so there the sheet has no opener to return to.
      if (browserName !== 'webkit') await expect(opener).toBeFocused();
      await page.goBack();
      await expect(page).toHaveURL(/\/discover$/);

      // Close leaves both pages at once, and the sheet opens on Más again.
      await opener.tap();
      await openTheme();
      await theme.getByRole('button', { name: 'Cerrar' }).tap();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await opener.tap();
      await openTheme();
      await theme.getByRole('button', { name: 'Editor de temas' }).tap();
      await expect(page).toHaveURL(/\/advanced\/theme$/, { timeout: 20_000 });
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  });
}

// Without its `defaultBrowserType`, which Playwright refuses inside a describe.
const { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];

test.describe('Given an Android phone whose first history entry is the library (#768)', () => {
  test.use({ userAgent, viewport, deviceScaleFactor, isMobile, hasTouch });

  test('When Back is pressed twice from Theme, Then it returns to More, then closes the sheet on the same page', async ({
    context,
    quickOnboarding,
  }) => {
    // A fresh tab: the only entry behind the library is the blank page, outside the app.
    const page = await context.newPage();
    // Android's Back runs the browser's close-watcher steps, and the history only when no watcher
    // took it. Escape runs those same steps on desktop Chromium, so it stands in for Back here,
    // hidden from the page: Android sends no key.
    await page.addInitScript(() => {
      const scope = globalThis as unknown as {
        CloseWatcher: new () => EventTarget;
        watchersClosed: number;
      };
      scope.watchersClosed = 0;
      scope.CloseWatcher = class extends scope.CloseWatcher {
        constructor() {
          super();
          this.addEventListener('close', () => {
            scope.watchersClosed += 1;
          });
        }
      };
      for (const type of ['keydown', 'keyup']) {
        window.addEventListener(
          type,
          (event) => {
            if ((event as KeyboardEvent).key === 'Escape') event.stopImmediatePropagation();
          },
          { capture: true },
        );
      }
    });
    const closed = () =>
      page.evaluate(() => (globalThis as unknown as { watchersClosed: number }).watchersClosed);
    const androidBack = async () => {
      const before = await closed();
      await page.keyboard.press('Escape');
      if ((await closed()) === before) await page.goBack();
    };

    await page.goto('/library');
    const more = page.getByRole('dialog', { name: 'More' });
    const theme = page.getByRole('dialog', { name: 'Theme' });
    const themeRow = more.getByRole('button', { name: /^Theme: / });
    // Twice, so the sheet takes Back again after it reopens.
    for (const round of [1, 2]) {
      await page.getByRole('button', { name: 'Open navigation menu' }).tap();
      await themeRow.tap();
      await expect(theme).toBeVisible();

      await androidBack();
      await expect(themeRow, `round ${round}: the first Back returns to More`).toBeFocused();
      await expect(theme).toHaveCount(0);

      await androidBack();
      await expect(page.getByRole('dialog'), `round ${round}: the second closes`).toHaveCount(0);
      await expect(page).toHaveURL(/\/library$/);
    }
  });
});

test('Given short desktop and tablet windows, When the theme popover opens, Then it stays on screen and scrolls to every control', async ({
  page,
  quickOnboarding,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await switchToSpanish(page);
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 420 },
    { width: 834, height: 420 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/library');
    await page.getByRole('button', { name: /^Tema: / }).click({ timeout: 30_000 });
    const menu = page.getByRole('dialog', { name: 'Tema' });
    await expect(menu).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`popover-${viewport.width}x${viewport.height}.png`),
    });
    const box = (await menu.boundingBox())!;
    expect(box.y, 'top edge').toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, 'bottom edge').toBeLessThanOrEqual(viewport.height);
    const reached = await reachControls(page, menu);
    expect(reached).toHaveLength(11);
    for (const control of reached) {
      expect(control.clipped, `${control.name} is clipped`).toBe(false);
      expect(control.hit, `${control.name} takes its own press`).toBe(true);
    }
    expect(await overlaps(menu)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  }
});
