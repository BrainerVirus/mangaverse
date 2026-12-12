import { expect, type Page } from '@playwright/test';

import {
  closeLibraryFilters,
  openLibraryFilters,
  stubCapableHardware,
  test,
  waitForPingQuiet,
} from './helpers.js';

const MANGA_PATH = '/manga/dev-md-dc332d04-d3b0-413c-a767-70f5e451b031';

// Chromium cannot report env(safe-area-inset-*) from a desktop viewport, so the
// 44 px left/right hardware insets from the report are emulated on the shell.
// Re-applied on every navigation and kept for the desktop checks as a worst case.
const SAFE_AREA_44 = '[data-app-shell]{padding-inline:44px}';

// A realistic 58-character German compound: one unbreakable word, no spaces to
// wrap at. Production copy is "Library", so the worst-case localized title is
// swapped in for one synchronous measurement and restored.
const LONG_TITLE = 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen';

interface LongTitleGeometry {
  viewportWidth: number;
  headerWidth: number;
  shellPaddingInline: string;
  titleWidth: number;
  columnWidth: number;
  overflowWrap: string;
  docOverflow: number;
  mainOverflow: number;
}

interface ToolbarGeometry {
  viewport: { width: number; height: number };
  containerType: string;
  headerWidth: number;
  docOverflow: number;
  mainOverflow: number;
  cards: number;
  compact: { left: number; right: number; top: number; bottom: number };
  actionsHoldsSearch: boolean;
  rowIsToolbar: boolean;
  actionsWidth: number;
  rowWidth: number;
  scrollTop: number;
  windowScroll: number;
  shellPaddingInline: string;
}

async function measureToolbar(page: Page): Promise<ToolbarGeometry> {
  return page.evaluate(() => {
    const header = document.querySelector('[data-page-header]') as HTMLElement;
    const layout = document.querySelector(
      '[role="radiogroup"][aria-label="Library layout"]',
    ) as HTMLElement;
    const compact = layout.querySelector('[role="radio"][aria-label="Compact"]') as HTMLElement;
    // The actions row is the layout control's parent, whatever the control nests inside.
    const actions = layout.parentElement as HTMLElement;
    const row = actions.parentElement as HTMLElement;
    const main = document.querySelector('main') as HTMLElement;
    const compactRect = compact.getBoundingClientRect();
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      containerType: getComputedStyle(header).containerType,
      headerWidth: header.getBoundingClientRect().width,
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      mainOverflow: main.scrollWidth - main.clientWidth,
      cards: document.querySelectorAll('[data-library-card]').length,
      compact: {
        left: compactRect.left,
        right: compactRect.right,
        top: compactRect.top,
        bottom: compactRect.bottom,
      },
      actionsHoldsSearch: actions.querySelector('input[aria-label="Search library"]') !== null,
      rowIsToolbar: row.dataset.testid === 'library-toolbar',
      actionsWidth: actions.getBoundingClientRect().width,
      rowWidth: row.getBoundingClientRect().width,
      scrollTop: main.scrollTop,
      windowScroll: window.scrollY,
      shellPaddingInline: getComputedStyle(
        document.querySelector('[data-app-shell]') as HTMLElement,
      ).paddingInline,
    };
  });
}

async function measureUnbreakableTitle(page: Page): Promise<LongTitleGeometry> {
  return page.evaluate((longTitle) => {
    const header = document.querySelector('[data-page-header]') as HTMLElement;
    const column = header.firstElementChild?.firstElementChild as HTMLElement;
    const heading = header.querySelector('h1') as HTMLElement;
    const main = document.querySelector('main') as HTMLElement;
    const original = heading.textContent;
    heading.textContent = longTitle;
    const geometry = {
      viewportWidth: window.innerWidth,
      headerWidth: header.getBoundingClientRect().width,
      shellPaddingInline: getComputedStyle(
        document.querySelector('[data-app-shell]') as HTMLElement,
      ).paddingInline,
      titleWidth: heading.getBoundingClientRect().width,
      columnWidth: column.getBoundingClientRect().width,
      overflowWrap: getComputedStyle(heading).overflowWrap,
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      mainOverflow: main.scrollWidth - main.clientWidth,
    };
    heading.textContent = original;
    return geometry;
  }, LONG_TITLE);
}

function expectNoClipping(geometry: ToolbarGeometry): void {
  // The compiled stylesheet must carry the header container, not just the markup.
  expect(geometry.containerType).toBe('inline-size');
  expect(geometry.shellPaddingInline).toBe('44px');
  expect(geometry.windowScroll).toBe(0);
  expect(geometry.scrollTop).toBe(0);
  expect(geometry.docOverflow).toBeLessThanOrEqual(0);
  expect(geometry.mainOverflow).toBeLessThanOrEqual(0);
  expect(geometry.cards).toBeGreaterThan(0);
  // The walk from the layout control lands on the toolbar's actions row and its glass surface.
  expect(geometry.actionsHoldsSearch).toBe(true);
  expect(geometry.rowIsToolbar).toBe(true);
  // The actions wrap inside the toolbar row instead of spilling past it.
  expect(geometry.actionsWidth).toBeLessThanOrEqual(geometry.rowWidth + 0.5);
  expect(geometry.compact.left).toBeGreaterThanOrEqual(0);
  expect(geometry.compact.right).toBeLessThanOrEqual(geometry.viewport.width);
  expect(geometry.compact.top).toBeGreaterThanOrEqual(0);
  expect(geometry.compact.bottom).toBeLessThanOrEqual(geometry.viewport.height);
}

test.describe.configure({ timeout: 120_000 });

test('Given a populated library, When the content column is narrow, Then the toolbar wraps and Compact stays reachable', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 844, height: 390 });

  await page.goto(MANGA_PATH);
  const addToLibrary = page.getByRole('button', { name: 'Add to library' });
  await expect(addToLibrary).toBeVisible({ timeout: 30_000 });
  await addToLibrary.click();
  await expect(page.getByRole('button', { name: 'Remove from library' })).toBeVisible();
  await waitForPingQuiet(page);

  await page.goto('/library');
  // The safe-area emulation is per document, so it follows the last navigation.
  await page.addStyleTag({ content: SAFE_AREA_44, id: 'e2e-safe-area-44' });
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });

  // 844×390 with 44 px side insets and the expanded rail leaves a 472 px column:
  // the search, Filters and layout controls must wrap inside it.
  const narrow = await measureToolbar(page);
  expectNoClipping(narrow);
  expect(narrow.headerWidth).toBeLessThan(576);

  // The approved shell: one regular-glass bar, a pill search field and a raised neutral
  // selected layout pill over the glass. Reduced motion resolves the fill to solid, so the
  // radius and the sticky contract are what this frame asserts; the full-glass test below
  // measures the blur.
  const toolbar = page.getByTestId('library-toolbar');
  await expect(toolbar).toHaveAttribute('data-glass-tier', 'regular');
  await expect(toolbar).toHaveCSS('border-radius', '24px');
  await expect(toolbar).toHaveCSS('position', 'sticky');
  await expect(page.getByLabel('Search library')).toHaveCSS('border-radius', '9999px');
  const layout = page.getByRole('radiogroup', { name: 'Library layout' });
  const selectedLayout = layout.getByRole('radio', { name: 'Grid' });
  await expect(selectedLayout).toHaveAttribute('aria-checked', 'true');
  // The raised white pill is the sliding indicator behind the checked radio, not the radio.
  const pill = layout.locator('[data-slot="segmented-control-indicator"]');
  await expect(pill).toHaveAttribute('data-visible', '');
  await expect(pill).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  expect(await pill.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe('none');
  await expect(selectedLayout).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const [pillBox, gridBox] = await Promise.all([pill.boundingBox(), selectedLayout.boundingBox()]);
  expect(pillBox).not.toBeNull();
  expect(gridBox).not.toBeNull();
  expect(Math.abs((pillBox?.x ?? 0) - (gridBox?.x ?? 0))).toBeLessThanOrEqual(0.5);
  expect(Math.abs((pillBox?.width ?? 0) - (gridBox?.width ?? 0))).toBeLessThanOrEqual(0.5);

  // A non-default sort activates the Filters count; the badge carries the theme's primary.
  await openLibraryFilters(page);
  await page.getByLabel('Sort library').click();
  await page.getByRole('option', { name: 'Title · A–Z' }).click();
  await closeLibraryFilters(page);
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
  const filterCount = page.getByLabel('1 active');
  await expect(filterCount).toBeVisible();
  await expect(filterCount).toHaveCSS('background-color', 'rgb(200, 38, 27)');
  await expect(filterCount).toHaveCSS('color', 'rgb(255, 250, 240)');

  // The heading is its own flex item: without `min-w-0`/`break-words` a 58-char
  // unbreakable title keeps its min-content width and widens the document.
  const longTitle = await measureUnbreakableTitle(page);
  expect(longTitle.viewportWidth).toBe(844);
  expect(longTitle.shellPaddingInline).toBe('44px');
  expect(longTitle.headerWidth).toBeLessThan(576);
  expect(longTitle.overflowWrap).toBe('break-word');
  expect(longTitle.titleWidth).toBeLessThanOrEqual(longTitle.columnWidth + 0.5);
  expect(longTitle.docOverflow).toBeLessThanOrEqual(0);
  expect(longTitle.mainOverflow).toBeLessThanOrEqual(0);

  const compact = layout.getByRole('radio', { name: 'Compact' });
  await compact.click();
  await expect(compact).toHaveAttribute('aria-checked', 'true');

  // Collapse from a tall viewport: at 390 px height the rail's own bottom
  // actions are already off-screen, so clicking them there would scroll the
  // document instead of exercising the header.
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.mouse.move(600, 500);
  await expect(page.locator('aside')).toHaveCSS('width', '52px');

  // The collapsed rail widens the same 844×390 viewport back into a row;
  // wrapping may move the actions, but nothing may clip.
  await page.setViewportSize({ width: 844, height: 390 });
  const collapsed = await measureToolbar(page);
  expectNoClipping(collapsed);
  expect(collapsed.headerWidth).toBeGreaterThanOrEqual(576);

  await page.setViewportSize({ width: 768, height: 1024 });
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.mouse.move(600, 500);
  await expect(page.locator('aside')).toHaveCSS('width', '220px');

  // RTL keeps the same container contract and leaves Compact clickable.
  await page.setViewportSize({ width: 844, height: 390 });
  await layout.getByRole('radio', { name: 'Grid' }).click();
  await page.evaluate(() => {
    document.documentElement.dir = 'rtl';
  });
  const rtl = await measureToolbar(page);
  expectNoClipping(rtl);
  await layout.getByRole('radio', { name: 'Compact' }).click();
  await expect(layout.getByRole('radio', { name: 'Compact' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.evaluate(() => {
    document.documentElement.dir = 'ltr';
  });

  // The earlier geometry sweep: tablet, phone, small and large desktop.
  for (const [width, height] of [
    [768, 1024],
    [390, 844],
    [1024, 768],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    expectNoClipping(await measureToolbar(page));
  }

  // A wide viewport with a narrow main column: the toolbar row has to wrap with it.
  const clamp = await page.addStyleTag({ content: 'main{max-width:480px}' });
  const clamped = await measureToolbar(page);
  expect(clamped.viewport.width).toBe(1440);
  expect(clamped.headerWidth).toBeLessThan(576);
  expectNoClipping(clamped);
  await clamp.evaluate((node) => node.remove());
});

test('Given a library card, When hovered, Then it never lifts or shifts', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(MANGA_PATH);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByRole('button', { name: 'Remove from library' })).toBeVisible();
  await waitForPingQuiet(page);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/library');
  const card = page.locator('[data-library-card] button').first();
  await expect(card).toBeVisible({ timeout: 20_000 });

  const identity = /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/;
  await card.hover();
  // Wait past any hover transition so an identity read cannot race an animation.
  await page.waitForTimeout(350);
  const normalHover = await card.evaluate((element) => getComputedStyle(element).transform);
  expect(normalHover).toMatch(identity);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(0, 0);
  await card.hover();
  await page.waitForTimeout(250);
  const hovered = await card.evaluate((element) => getComputedStyle(element).transform);
  expect(hovered).toMatch(identity);
});

test('Given full glass and reading progress, When the library renders, Then the bar blurs and Continue reading shows progress and a play control', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await stubCapableHardware(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto(MANGA_PATH);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByRole('button', { name: 'Remove from library' })).toBeVisible();
  await waitForPingQuiet(page);

  await page.goto(MANGA_PATH);
  const chapter = page.getByRole('button', { name: /Ch\. 1/ }).first();
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/);
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 20_000 });
  await waitForPingQuiet(page);

  await page.goto('/library');
  await expect(page.locator('html')).toHaveAttribute('data-glass', 'full');
  const toolbar = page.getByTestId('library-toolbar');
  await expect(toolbar).toBeVisible();
  await expect(toolbar).toHaveCSS('backdrop-filter', /blur\(20px\)/);
  await expect(toolbar).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  const unreadBadge = page
    .locator('[data-library-card]')
    .getByText(/^\d+ unread$/)
    .first();
  await expect(unreadBadge).toBeVisible();
  await expect(unreadBadge).toHaveCSS('background-color', 'rgb(200, 38, 27)');
  await expect(unreadBadge).toHaveCSS('color', 'rgb(255, 250, 240)');

  const progress = page.getByRole('progressbar', { name: /reading progress/ }).first();
  await expect(progress).toBeVisible();
  await expect(progress).toHaveCSS('accent-color', 'rgb(200, 38, 27)');
  await expect(progress).toHaveCSS('height', '6px');
  const resume = page.getByRole('button', { name: /^Resume / }).first();
  await expect(resume).toBeVisible();
  await expect(resume).toHaveCSS('border-radius', '14px');
  await expect(resume).toHaveCSS('background-color', 'rgb(200, 38, 27)');

  const main = await page.locator('main').evaluate((element) => ({
    scrollRestorationId: element.getAttribute('data-scroll-restoration-id'),
    fade: element.classList.contains('scroll-fade-overlay-y'),
  }));
  expect(main).toEqual({ scrollRestorationId: 'app-main', fade: true });

  // The shelf can fit the desktop viewport, so append a test-only spacer to make it scroll.
  // Then the bar's top is the scroll container's top, not its position in the page flow.
  await page.evaluate(() => {
    const spacer = document.createElement('div');
    spacer.style.height = '1400px';
    spacer.setAttribute('data-e2e-scroll-spacer', '');
    document.querySelector('[data-page-container]')?.append(spacer);
  });
  const scrolled = await page.locator('main').evaluate((element) => {
    element.scrollTop = 400;
    return element.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
  const stuckOffset = await page.evaluate(() => {
    const main = document.querySelector('main') as HTMLElement;
    const bar = document.querySelector('[data-testid="library-toolbar"]') as HTMLElement;
    return bar.getBoundingClientRect().top - main.getBoundingClientRect().top;
  });
  expect(Math.abs(stuckOffset)).toBeLessThanOrEqual(1);
  await expect(toolbar).toBeInViewport();
  await expect(toolbar).toHaveCSS('position', 'sticky');

  // 390px keeps the bar and its controls on screen without horizontal overflow. The bar is
  // static below `sm`, so drop the test spacer and start from the top of the page.
  await page.locator('main').evaluate((element) => {
    element.querySelector('[data-e2e-scroll-spacer]')?.remove();
    element.scrollTop = 0;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(toolbar).toBeInViewport();
  await expect(page.getByRole('button', { name: /^Filters/ })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Library layout' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  if (process.env.LIBRARY_REDESIGN_SCREENSHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('main').evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.screenshot({ path: testInfo.outputPath('library-light-1440.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: testInfo.outputPath('library-light-390.png') });

    await page.goto('/theme');
    await page.getByRole('switch', { name: 'Dark mode' }).click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await page.goto('/library');
    await expect(toolbar).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: testInfo.outputPath('library-dark-1440.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: testInfo.outputPath('library-dark-390.png') });
  }
});
