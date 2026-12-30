import { expect, type Locator, type Page } from '@playwright/test';
import {
  MANGADEX_APP_MANGA_ID,
  openLibraryFilters,
  seedLibrary,
  settledBox,
  test,
} from './helpers.js';

/**
 * Every picker and menu of every page, on the narrowest phone: it opens from the bottom of the
 * screen, and neither it nor the page reaches past the sides. The sweep finds the controls itself,
 * so a new one is covered the day it is added.
 */
test.describe.configure({ timeout: 240_000 });
test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

const TRIGGERS = '[role="combobox"], [aria-haspopup]:not([aria-haspopup="false"])';
const POPUP = '[data-presentation], [role="dialog"]';

const PAGES: readonly (readonly [path: string, ready: string])[] = [
  ['/discover', '[data-manga-card]'],
  ['/library', '[data-library-card]'],
  ['/history', 'main h1'],
  ['/search', 'main h1'],
  ['/extensions', 'main h1'],
  ['/settings', 'main h2'],
  ['/settings/app', '[role="combobox"]'],
  ['/settings/reader', 'main h2'],
  ['/settings/shelves', 'main h1'],
  ['/theme', 'main h2'],
  ['/storage', 'main h2'],
  ['/backup', 'main h2'],
  ['/advanced', 'main h1'],
  ['/advanced/migration', 'main h1'],
  [`/manga/${MANGADEX_APP_MANGA_ID}`, 'main h1'],
];

/** Opens each visible trigger once by its name, and says what is wrong with what came up. */
async function sweep(
  page: Page,
  where: string,
  within: Locator = page.locator('body'),
): Promise<{ opened: number; wrong: string[] }> {
  const wrong: string[] = [];
  let opened = 0;
  const count = await within.locator(TRIGGERS).count();
  const seen = new Set<string>();
  for (let index = 0; index < count; index += 1) {
    const trigger = within.locator(TRIGGERS).nth(index);
    if (!(await trigger.isVisible()) || !(await trigger.isEnabled())) continue;
    // A cover's own menu button is for a mouse and the keyboard; a finger holds the cover.
    const shown = await trigger.evaluate((element) =>
      element.checkVisibility({ opacityProperty: true }),
    );
    if (!shown) continue;
    // Every card has the same menu: one of a kind is enough.
    const kind = await trigger.evaluate(
      (element) =>
        element.closest('[data-manga-card], [data-library-card], li')?.tagName ??
        element.getAttribute('aria-label') ??
        element.textContent,
    );
    if (kind === null || seen.has(kind)) continue;
    seen.add(kind);
    const before = await page.locator(POPUP).filter({ visible: true }).count();
    await trigger.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await trigger.tap();
    const popup = page.locator(POPUP).filter({ visible: true });
    await expect.poll(() => popup.count(), `${where}: ${kind} opens`).toBeGreaterThan(before);
    await page.waitForTimeout(500);
    const state = await popup.last().evaluate((element) => {
      const width = document.documentElement.clientWidth;
      const box = element.getBoundingClientRect();
      return {
        dropdown: element.getAttribute('data-presentation') === 'popover',
        // The shop picker opens in place, over the button that it grows from.
        floating:
          element.getAttribute('role') !== 'alertdialog' &&
          element.closest('[data-dock-panel]') === null &&
          element.querySelector('[data-dock-panel]') === null &&
          (box.width < width || Math.round(box.bottom) < innerHeight),
        past: Math.round(Math.max(0, -box.left, box.right - width)),
        page: document.documentElement.scrollWidth - width,
      };
    });
    if (state.dropdown) wrong.push(`${where}: ${kind} is a dropdown`);
    if (state.floating) wrong.push(`${where}: ${kind} does not come from the bottom, side to side`);
    if (state.past > 0) wrong.push(`${where}: ${kind} is ${state.past}px past the screen`);
    if (state.page > 0) wrong.push(`${where}: ${kind} makes the page scroll sideways`);
    opened += 1;
    await page.keyboard.press('Escape');
    await expect.poll(() => popup.count(), `${where}: ${kind} closes`).toBe(before);
  }
  return { opened, wrong };
}

test('Given a 320px phone, When every picker and menu is opened, Then each is a sheet inside the screen', async ({
  page,
  browserName,
  quickOnboarding,
  mockMangaDex,
}) => {
  test.skip(browserName === 'firefox', 'Firefox has no touch emulation.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedLibrary(page, 2);
  const wrong: string[] = [];
  let opened = 0;
  const take = (result: { opened: number; wrong: string[] }) => {
    opened += result.opened;
    wrong.push(...result.wrong);
  };
  for (const [path, ready] of PAGES) {
    await page.goto(path);
    await expect(page.locator(ready).filter({ visible: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    await page.waitForTimeout(300);
    take(await sweep(page, path));
  }
  // Pickers inside a sheet open another one over it.
  await page.goto('/library');
  await openLibraryFilters(page);
  take(await sweep(page, '/library filters', page.getByRole('dialog', { name: 'Filters' })));

  expect(wrong).toEqual([]);
  // The sweep really found controls: the settings pickers alone are more than this.
  expect(opened).toBeGreaterThan(6);
});

test('Given the languages sheet, When it closes, Then Done is there from the start and the focus returns to the field', async ({
  page,
  browserName,
  quickOnboarding,
}) => {
  test.skip(browserName === 'firefox', 'Firefox has no touch emulation.');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings/app');
  const field = page.getByRole('combobox', { name: 'Add a language' });
  const sheet = page.locator('[data-presentation="sheet"]');
  const done = sheet.getByRole('button', { name: 'Done' });

  await field.tap();
  await settledBox(sheet);
  await expect(done).toBeInViewport({ ratio: 1 });
  const [doneBox, inputBox] = [await done.boundingBox(), await field.boundingBox()];
  expect(inputBox!.x + inputBox!.width).toBeLessThanOrEqual(doneBox!.x);
  expect(doneBox!.height).toBeGreaterThanOrEqual(44);
  await page
    .getByRole('option', { name: /Spanish/ })
    .first()
    .tap();
  await done.tap();
  await expect(sheet).toHaveCount(0);
  // Not the input itself: after a finger that would bring up the on-screen keyboard.
  await expect(page.getByRole('button', { name: 'Show languages' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Remove Spanish' })).toBeVisible();

  await field.tap();
  await settledBox(sheet);
  await page
    .getByRole('option', { name: /French/ })
    .first()
    .tap();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(field).toBeFocused();
});
