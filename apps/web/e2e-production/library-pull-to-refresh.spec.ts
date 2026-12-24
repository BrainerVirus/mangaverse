import { expect, type Page } from '@playwright/test';

import { test } from './helpers.js';
import { seedShelves } from './library-seed.js';
import { observeLayoutShift, readShifts, sumShifts } from './loading-shift.js';
import { routeMangaDex } from './mangadex-route.js';

/**
 * Checking the library for updates (#773): a phone pulls the page down, a wider screen has an icon
 * beside Search and Filters. Chromium gets a real finger; Playwright's WebKit has no raw touch
 * input, so there the same touch events are dispatched.
 */
test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

interface Finger {
  readonly down: (y: number, x?: number) => Promise<void>;
  /** Puts a second finger down beside the first. */
  readonly second: (y: number) => Promise<void>;
  readonly move: (y: number) => Promise<void>;
  readonly up: () => Promise<void>;
}

async function finger(page: Page, engine: string): Promise<Finger> {
  let x = 195;
  if (engine === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const send = async (type: 'touchStart' | 'touchMove' | 'touchEnd', ...at: number[]) => {
      const touchPoints = at.map((y, id) => ({ x: x + id * 60, y, id }));
      await cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    };
    return {
      down: (y, atX = 195) => {
        x = atX;
        return send('touchStart', y);
      },
      second: (y) => send('touchStart', y, y),
      move: (y) => send('touchMove', y),
      up: () => send('touchEnd'),
    };
  }
  const send = (type: string, ...at: number[]) =>
    page.evaluate(
      ([name, clientX, ys]) => {
        const event = new Event(name, { bubbles: true, cancelable: true });
        const touches = ys.map((clientY) => ({ clientX, clientY }));
        Object.defineProperty(event, 'touches', { value: touches });
        document.querySelector('main h1')?.dispatchEvent(event);
      },
      [type, x, at] as const,
    );
  return {
    down: (y, atX = 195) => {
      x = atX;
      return send('touchstart', y);
    },
    second: (y) => send('touchstart', y, y),
    move: (y) => send('touchmove', y),
    up: () => send('touchend'),
  };
}

async function pull(touch: Finger, from: number, distance: number): Promise<void> {
  await touch.down(from);
  for (let step = 1; step <= 8; step += 1) await touch.move(from + (distance * step) / 8);
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.LIBRARY_SHOT_DIR;
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png` });
}

const headingTop = (page: Page) =>
  page.locator('main h1').evaluate((heading) => Math.round(heading.getBoundingClientRect().top));

/** Every provider call takes a moment, so a running check can be seen. */
async function slowProvider(page: Page): Promise<void> {
  await routeMangaDex(page, 'all', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    return route.fallback();
  });
}

test(
  'Given a phone, When the library is pulled down, Then a short pull does nothing and a long one checks once, and the page returns to its place',
  { tag: '@webkit' },
  async ({ page, browserName, localQuickOnboarding, mockMangaDex }) => {
    await seedShelves(page, { titles: 5, reading: 1 });
    if (browserName === 'chromium') await observeLayoutShift(page);
    await page.goto('/library');
    await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
    await slowProvider(page);
    await page.waitForTimeout(1_200);
    await page.evaluate(() => Object.assign(window, { sameDocument: true }));

    const touch = await finger(page, browserName);
    const main = page.locator('main');
    const indicator = page.locator('[data-pull-indicator]');
    const rest = await headingTop(page);
    // The gesture replaces the button on a phone; the sheet keeps one.
    await expect(main.getByRole('button', { name: /^Check for updates/ })).toHaveCount(0);

    await pull(touch, 200, 60);
    await expect(indicator.getByText('Pull to refresh')).toBeVisible();
    expect(await headingTop(page)).toBeGreaterThan(rest);
    await shot(page, 'pull-short');
    await touch.up();
    await expect.poll(() => headingTop(page)).toBe(rest);
    await expect(main.getByText(/^Checking/)).toHaveCount(0);

    // A second finger makes it a pinch: the page goes back and nothing is left armed.
    await pull(touch, 200, 260);
    await expect(indicator.getByText('Release to refresh')).toBeVisible();
    await touch.second(460);
    await expect.poll(() => headingTop(page)).toBe(rest);
    await expect(indicator).not.toHaveAttribute('data-armed');
    await touch.up();
    await expect.poll(() => headingTop(page)).toBe(rest);
    await expect(indicator.getByText(/^Checking/)).toBeHidden();

    // Slower than a hold: a finger that pulls never opens a cover's actions.
    await pull(touch, 200, 260);
    await page.waitForTimeout(700);
    await expect(indicator.getByText('Release to refresh')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await shot(page, 'pull-armed');
    await touch.up();
    await expect(indicator.getByText(/^Checking \d of 5$/)).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => headingTop(page)).toBe(rest + 56);
    await shot(page, 'pull-running');

    await expect(page.locator('[data-sonner-toast]')).toHaveCount(1, { timeout: 60_000 });
    await expect.poll(() => headingTop(page)).toBe(rest);
    await shot(page, 'pull-done');
    // No transform is left to trap fixed elements, and the browser did not reload the page.
    // `headingTop` rounds, so the way back can still have a fraction of a pixel to go here.
    await expect
      .poll(() => indicator.evaluate((node) => node.parentElement?.style.transform))
      .toBe('');
    expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true);
    if (browserName === 'chromium') {
      const shifts = await readShifts(page);
      expect(sumShifts(shifts), JSON.stringify(shifts)).toBe(0);
    }
  },
);

test('Given a title held until its actions open, When the same finger drags down, Then no check starts behind them', async ({
  page,
  browserName,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await seedShelves(page, { titles: 5, reading: 1 });
  await page.goto('/library');
  const row = page.getByRole('region', { name: 'New chapters', exact: true }).getByRole('listitem');
  await expect(row.first()).toBeVisible({ timeout: 30_000 });
  await slowProvider(page);
  const touch = await finger(page, browserName);
  const rest = await headingTop(page);
  const box = (await row.first().boundingBox())!;
  const y = box.y + box.height / 2;
  await touch.down(y, box.x + 100);
  await expect(page.getByRole('dialog', { name: /^Actions for/ })).toBeVisible();
  for (let step = 1; step <= 8; step += 1) await touch.move(y + step * 35);
  expect(await headingTop(page)).toBe(rest);
  await touch.up();
  await page.waitForTimeout(600);
  await expect(page.locator('[data-pull-indicator]').getByText(/^Checking/)).toHaveCount(0);
  expect(await headingTop(page)).toBe(rest);
});

test('Given a scrolled phone page or a tablet, When a finger drags down, Then nothing is checked and the tablet has the icon', async ({
  page,
  browserName,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedShelves(page, { titles: 200, reading: 1 });
  await page.goto('/library');
  const main = page.locator('main');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
  const touch = await finger(page, browserName);

  await main.evaluate((node) => node.scrollTo(0, 600));
  await pull(touch, 300, 120);
  await touch.up();
  await expect(main.getByText(/^Checking/)).toHaveCount(0);

  await slowProvider(page);
  for (const size of [
    { width: 834, height: 1112 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(size);
    await main.evaluate((node) => node.scrollTo(0, 0));
    await expect(page.locator('[data-pull-indicator]')).toHaveCount(0);
    const check = main.getByRole('button', { name: /^Check(ing|\sfor)/ });
    const box = await check.boundingBox();
    const filters = await main.getByRole('button', { name: /^Filters/ }).boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.y).toBe(filters?.y);
    await check.hover();
    await shot(page, `check-icon-${size.width}`);
  }

  // While it runs the icon keeps its place and opens the progress, where it can be cancelled.
  const heading = await headingTop(page);
  await main.getByRole('button', { name: 'Check for updates' }).click();
  await main
    .getByRole('button', { name: /^Checking \d+ of 200\. Review$/ })
    .click({ timeout: 30_000 });
  expect(await headingTop(page)).toBe(heading);
  const report = page.getByRole('dialog', { name: 'Updates' });
  await shot(page, 'check-running-1440');
  await report.getByRole('button', { name: /^Cancel/ }).click();
  await page.keyboard.press('Escape');
  await expect(main.getByRole('button', { name: /^Check for updates/ })).toBeVisible({
    timeout: 30_000,
  });
});
