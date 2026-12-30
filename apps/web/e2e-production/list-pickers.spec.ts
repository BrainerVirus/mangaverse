import { mkdirSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { startLibrarySelection, seedLibrary, test } from './helpers.js';

/**
 * Two promises of every list that opens over the page. Its scroll edge is the same dark shadow as
 * the page's, never content dissolving into a white surface. And it stays on the screen: a bottom
 * sheet on a phone, and never wider than a narrow window.
 */
const shots = process.env.LIST_PICKER_SHOTS;

async function shot(page: Page, name: string) {
  if (shots === undefined) return;
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png` });
}

async function openLanguages(page: Page) {
  await page.goto('/settings/app');
  const input = page.getByRole('combobox', { name: 'Add a language' });
  await expect(input).toBeVisible({ timeout: 40_000 });
  await input.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  return input;
}

/** The list's edges as painted while it stands in the middle of its content. */
async function readEdges(list: Locator) {
  return list.evaluate((element) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
    const read = (part: '::before' | '::after') => {
      const style = getComputedStyle(element, part);
      const inset = part === '::before' ? style.top : style.bottom;
      const own = getComputedStyle(element);
      const padding = part === '::before' ? own.paddingTop : own.paddingBottom;
      return {
        // On the edge itself: no line of the list shows past it.
        flush: Number.parseFloat(inset) === -Number.parseFloat(padding),
        black: /rgba?\(0, 0, 0|color\(srgb 0 0 0/.test(style.backgroundImage),
        opacity: Number.parseFloat(style.opacity),
        full: Math.abs(Number.parseFloat(style.width) - element.clientWidth) <= 1,
      };
    };
    return {
      mask: getComputedStyle(element).maskImage,
      top: read('::before'),
      bottom: read('::after'),
    };
  });
}

const DARK_EDGES = {
  mask: 'none',
  top: { flush: true, black: true, opacity: 1, full: true },
  bottom: { flush: true, black: true, opacity: 1, full: true },
};

/** How far the page and the open popup reach past the screen's sides. */
async function overflowOf(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const popup = document.querySelector('[data-presentation]')!.getBoundingClientRect();
    return {
      page: document.documentElement.scrollWidth - width,
      left: Math.min(0, Math.round(popup.left)),
      right: Math.max(0, Math.round(popup.right - width)),
    };
  });
}

for (const width of [320, 390]) {
  test.describe(`Given a ${width}px phone`, () => {
    test.use({ viewport: { width, height: 740 }, hasTouch: true, isMobile: true });

    test('When Languages you read opens, Then it is a sheet as wide as the screen with a dark scroll edge', async ({
      page,
      browserName,
      quickOnboarding,
    }) => {
      test.skip(browserName === 'firefox', 'Firefox has no touch emulation.');
      const input = await openLanguages(page);
      await input.tap();
      const sheet = page.locator('[data-presentation="sheet"]');
      await expect(sheet).toBeVisible();
      // It opens with the list at the thumb and the page still in sight above it.
      const place = async () => {
        const box = (await sheet.boundingBox())!;
        return { x: box.x, width: box.width, bottom: Math.round(box.y + box.height) };
      };
      await expect.poll(async () => (await sheet.boundingBox())!.y).toBeLessThan(420);
      await expect.poll(() => overflowOf(page)).toEqual({ page: 0, left: 0, right: 0 });
      const list = sheet.getByRole('listbox');
      await page.waitForTimeout(400);
      await shot(page, `languages-sheet-${width}`);

      // Its search field came along; typing takes the whole height.
      const search = sheet.getByRole('combobox', { name: 'Add a language' });
      await search.tap();
      await expect.poll(place).toEqual({ x: 0, width, bottom: 740 });
      await expect.poll(() => readEdges(list)).toEqual(DARK_EDGES);
      await shot(page, `languages-sheet-${width}-full`);

      const option = list.getByRole('option').first();
      await option.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(52);
      await option.tap();
      await expect(option).toHaveAttribute('aria-selected', 'true');
      await shot(page, `languages-sheet-${width}-chosen`);
      await search.fill('port');
      await expect(list.getByRole('option')).toHaveCount(2);
      await shot(page, `languages-sheet-${width}-typed`);
    });
  });
}

test.describe('Given titles selected in the library on a phone', () => {
  test.use({ viewport: { width: 390, height: 740 }, hasTouch: true, isMobile: true });

  test('When More is tapped, Then the actions come up as a sheet and work', async ({
    page,
    browserName,
    quickOnboarding,
    mockMangaDex,
  }) => {
    test.skip(browserName === 'firefox', 'Firefox has no touch emulation.');
    await seedLibrary(page, 2);
    await page.goto('/library');
    await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
    await startLibrarySelection(page);
    await page.locator('[data-library-card]').first().getByRole('checkbox').tap();
    await page.getByRole('button', { name: 'More selection actions' }).tap();
    const sheet = page.locator('[data-sheet-surface="solid"]');
    await expect(sheet).toBeVisible();
    const action = sheet.getByRole('button', { name: 'Unfavorite selected' });
    await expect
      .poll(async () =>
        Math.round((await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height),
      )
      .toBe(740);
    expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(52);
    await shot(page, 'bulk-sheet');
    await action.tap();
    await expect(sheet).toHaveCount(0);
  });
});

test.describe('Given a narrow window with a mouse', () => {
  test.use({ viewport: { width: 340, height: 640 } });

  test('When Languages you read opens, Then the list stays inside the window', async ({
    page,
    quickOnboarding,
  }) => {
    const input = await openLanguages(page);
    await input.click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await expect.poll(() => overflowOf(page)).toEqual({ page: 0, left: 0, right: 0 });
    await shot(page, 'languages-narrow');
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`Given a ${scheme} computer, When Languages you read opens, Then its edges are the dark shadow`, async ({
    page,
    quickOnboarding,
  }) => {
    if (scheme === 'dark') {
      await page.goto('/theme');
      const mode = page.getByRole('radiogroup', { name: 'Color mode' });
      await mode.getByRole('radio', { name: 'Dark', exact: true }).click();
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    }
    const input = await openLanguages(page);
    await input.click();
    const list = page.getByRole('listbox');
    await expect(list).toBeVisible();
    await expect.poll(() => readEdges(list)).toEqual(DARK_EDGES);
    await shot(page, `languages-desktop-${scheme}`);
  });
}

test('Given a short window, When the command palette lists its commands, Then its edges are the dark shadow', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1024, height: 480 });
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible({ timeout: 40_000 });
  await page.keyboard.press('ControlOrMeta+k');
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  await expect.poll(() => readEdges(list)).toEqual(DARK_EDGES);
  await shot(page, 'palette');
});
