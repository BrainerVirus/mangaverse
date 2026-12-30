import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';
import { seedShelves } from './library-seed.js';

/**
 * History on a phone: a finger does what it does in every list app, and nothing is lost by a slip.
 * Chromium gets a real finger, so the browser's own scrolling and click rules take part.
 */
test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const row = (page: Page, title: string) =>
  page.locator('[data-history-entry]').filter({ hasText: title });

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.HISTORY_SHOT_DIR;
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png` });
}

async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: x === undefined || y === undefined ? [] : [{ x, y, id: 0 }],
    });
  return {
    /** Puts a finger on the row and moves it sideways; it stays down. */
    drag: async (title: string, dx: number) => {
      const box = (await row(page, title).boundingBox())!;
      const x = dx < 0 ? 330 : 100;
      const y = box.y + box.height / 2;
      await send('touchStart', x, y);
      for (let step = 1; step <= 12; step += 1) {
        await send('touchMove', x + (dx * step) / 12, y);
        await page.waitForTimeout(16);
      }
      // A finger that rests before it lifts is not a flick.
      await page.waitForTimeout(120);
      await send('touchMove', x + dx + Math.sign(dx), y);
      await page.waitForTimeout(100);
    },
    lift: () => send('touchEnd'),
    hold: async (title: string) => {
      const box = (await row(page, title).boundingBox())!;
      await send('touchStart', 150, box.y + box.height / 2);
      await page.waitForTimeout(700);
      await send('touchEnd');
    },
  };
}

test('Given History on a phone, When rows are swiped, held and tapped, Then each gesture does its one thing and Undo brings a row back', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await seedShelves(page, { titles: 6, reading: 0, history: 5 });
  await page.goto('/library/history');
  await expect(row(page, 'Seed Title 003')).toBeVisible({ timeout: 30_000 });
  // Three chapters in a row are one line.
  await expect(row(page, 'Seed Title 003')).toContainText('Chapters 1–3');
  await expect(page.locator('[data-history-entry]')).toHaveCount(5);
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await shot(page, 'list');

  const touch = await finger(page);
  const trash = (title: string) =>
    row(page, title).getByRole('button', { name: 'Delete', exact: true });

  // A short swipe only shows Delete, and a tap on the row puts it back.
  await touch.drag('Seed Title 003', -90);
  await shot(page, 'swiping-left');
  await touch.lift();
  await expect(trash('Seed Title 003')).toBeVisible();
  await page.touchscreen.tap(120, (await row(page, 'Seed Title 003').boundingBox())!.y + 30);
  await expect(trash('Seed Title 003')).toBeHidden();
  await expect(page).toHaveURL(/\/library\/history$/);

  // The revealed button deletes, the list closes up, and Undo brings it back whole.
  await touch.drag('Seed Title 003', -90);
  await touch.lift();
  await trash('Seed Title 003').click();
  await expect(row(page, 'Seed Title 003')).toHaveCount(0);
  await shot(page, 'deleted');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'Seed Title 003')).toContainText('Chapters 1–3');

  // A long swipe deletes when the finger lifts.
  await touch.drag('Seed Title 004', -230);
  await expect(row(page, 'Seed Title 004')).toHaveAttribute('data-armed', '');
  await shot(page, 'armed');
  await touch.lift();
  await expect(row(page, 'Seed Title 004')).toHaveCount(0);

  // Holding lists every action, so no gesture is the only way.
  await touch.hold('Seed Title 005');
  const sheet = page.getByRole('dialog', { name: /Seed Title 005/ });
  await expect(sheet.getByRole('button', { name: 'Continue reading' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Delete' })).toBeVisible();
  await shot(page, 'hold');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  // On a row that shows Delete, the sheet's buttons still work on the first tap.
  await touch.drag('Seed Title 005', -90);
  await touch.lift();
  await touch.hold('Seed Title 005');
  await sheet.getByRole('button', { name: 'Delete' }).tap();
  await expect(row(page, 'Seed Title 005')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect(row(page, 'Seed Title 005')).toBeVisible();

  // A swipe to the right opens the title page.
  await touch.drag('Seed Title 005', 120);
  await shot(page, 'swiping-right');
  await touch.lift();
  await expect(page).toHaveURL(/\/manga\/seed-manga-4$/);

  // What was deleted stays deleted, and what was undone stays.
  await page.goto('/library/history');
  await expect(row(page, 'Seed Title 003')).toBeVisible({ timeout: 30_000 });
  await expect(row(page, 'Seed Title 004')).toHaveCount(0);

  // A tap goes on reading the newest chapter.
  await row(page, 'Seed Title 003')
    .getByRole('button', { name: /^Seed Title 003/ })
    .tap();
  await expect(page).toHaveURL(/\/reader\/seed-ch-2-2$/);
});

test.describe('with a mouse and a keyboard', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test('Given History on a desktop, When a row is hovered or focused, Then its surface surrounds the content, which stays on the page edge', async ({
    page,
    localQuickOnboarding,
    mockMangaDex,
  }) => {
    await seedShelves(page, { titles: 6, reading: 0, history: 5 });
    await page.goto('/library/history');
    const entry = row(page, 'Seed Title 003');
    await expect(entry).toBeVisible({ timeout: 30_000 });

    const face = entry.locator('[data-swipe-face]');
    const open = entry.locator('[data-history-open]');
    const lastAction = entry.getByRole('button', { name: /^Delete Seed Title 003/ });
    const style = (name: string) =>
      face.evaluate((node, key) => getComputedStyle(node).getPropertyValue(key), name);

    // Read in one go: a cover that arrives replaces its placeholder, and a node that has just left
    // the page measures zero.
    const edges = () =>
      entry.evaluate((node) => {
        const box = (element: Element | null | undefined) => {
          const { left = Number.NaN, right = Number.NaN } = element?.getBoundingClientRect() ?? {};
          return { left, right };
        };
        const surface = box(node.querySelector('[data-swipe-face]'));
        const cover = box(node.querySelector('[data-history-open]')?.firstElementChild);
        const heading = box(document.querySelector('h2[data-history-part]'));
        const last = box(node.querySelector('button[aria-label^="Delete Seed Title 003"]'));
        return {
          coverOnPageEdge: Math.abs(cover.left - heading.left) <= 1,
          before: cover.left - surface.left,
          after: surface.right - last.right,
          // Nothing cuts the surface at the sides.
          cut: [box(node).left - surface.left, box(node).right - surface.right],
        };
      });
    await expect.poll(edges).toEqual({ coverOnPageEdge: true, before: 12, after: 12, cut: [0, 0] });

    const resting = await style('background-color');
    await entry.hover();
    await expect.poll(() => style('background-color')).not.toBe(resting);
    await expect(lastAction).toBeVisible();
    await shot(page, 'desktop-hover');

    // The ring belongs to the whole row, inside its edge, and only for the keyboard.
    await page.mouse.move(5, 5);
    expect(await style('box-shadow')).not.toContain('2px inset');
    await open.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(open).toBeFocused();
    await expect.poll(() => style('box-shadow')).toContain('2px inset');
    await shot(page, 'desktop-focus');
  });
});
