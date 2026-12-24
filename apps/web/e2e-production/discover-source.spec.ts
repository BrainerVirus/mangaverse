import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import { settledBox, test, waitForPingQuiet } from './helpers.js';

// #840, B3: Discover's source switcher is a floating pill that opens upward.
test.describe.configure({ timeout: 120_000 });

const SHOTS = process.env.POSTER_HERO_SHOTS_DIR;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `source-${name}.png`) });
}

const pill = (page: Page) => page.locator('[data-dock-pill]');
const panel = (page: Page) => page.locator('[data-dock-panel]');
const list = (page: Page) => page.getByRole('dialog', { name: 'Source' });

/** An iPhone gets the one-time install strip above the page; these specs look at the page itself. */
async function dismissInstallStrip(page: Page): Promise<void> {
  if (page.context().browser()?.browserType().name() !== 'webkit') return;
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByText('Add MangaVerse to your Home Screen')).toHaveCount(0);
}

async function openDiscover(page: Page): Promise<void> {
  await page.goto('/discover');
  await expect(pill(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-manga-card]').first()).toBeVisible({ timeout: 30_000 });
  await waitForPingQuiet(page);
}

for (const { name, viewport, bottom } of [
  { name: 'phone', viewport: { width: 390, height: 844 }, bottom: 84 },
  { name: 'tablet', viewport: { width: 834, height: 1112 }, bottom: 24 },
  { name: 'desktop', viewport: { width: 1440, height: 900 }, bottom: 24 },
]) {
  test(`${name === 'phone' ? '@webkit ' : ''}Given a ${name}, Then the pill floats centred at the bottom, its list opens upward, and the last row is never under it`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await dismissInstallStrip(page);
    await page.setViewportSize(viewport);
    await openDiscover(page);
    const main = await settledBox(page.locator('main'));
    const rest = await settledBox(pill(page));
    expect(rest.height).toBe(48);
    expect(rest.width).toBeGreaterThanOrEqual(170);
    expect(viewport.height - rest.y - rest.height).toBeCloseTo(bottom, 0);
    // Without the system scrollbar, where there is one.
    const width = await page.locator('main').evaluate((element) => element.clientWidth);
    expect(rest.x + rest.width / 2).toBeCloseTo(main.x + width / 2, 0);
    await shot(page, `${name}-closed`);

    await pill(page).click();
    await expect(list(page)).toBeVisible();
    const open = await settledBox(panel(page));
    expect(open.width).toBe(280);
    expect(rest.y - open.y - open.height).toBeCloseTo(10, 0);
    // The pill inside the list lies exactly over the one on the page.
    expect(await settledBox(list(page).getByRole('button', { name: /^Source: / }))).toEqual(rest);
    await shot(page, `${name}-open`);
    await page.keyboard.press('Escape');
    await expect(list(page)).toHaveCount(0);
    await expect(pill(page)).toBeFocused();

    await page.locator('main').evaluate((element) => element.scrollTo(0, element.scrollHeight));
    const last = await settledBox(page.locator('[data-manga-card]:visible').last());
    const end = await settledBox(pill(page));
    expect(end.x).toBe(rest.x);
    // The page's last pixel may be a fraction.
    expect(Math.abs(end.y - rest.y)).toBeLessThan(1);
    expect(last.y + last.height).toBeLessThanOrEqual(end.y);
    await shot(page, `${name}-end`);
  });
}

test('Given the open list, When a press lands outside it or on the store row, Then it closes, and the row leads to the store', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDiscover(page);
  await pill(page).click();
  await expect(list(page).getByRole('button', { name: 'MangaDex', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(list(page).getByRole('searchbox')).toHaveCount(0);
  await page.mouse.click(195, 120);
  await expect(list(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/discover/);
  await pill(page).click();
  await list(page).getByRole('button', { name: 'More in the store' }).click();
  await expect(page).toHaveURL(/\/extensions/);
});

test('Given reduced motion, Then the list only fades: nothing rises and no light is drawn', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await openDiscover(page);
  await pill(page).click();
  await expect(panel(page)).toHaveCSS('animation-name', 'dock-fade-in');
  await expect(list(page).locator('.wisp-core')).toHaveCSS('animation-name', 'none');
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await pill(page).click();
  await expect(panel(page)).toHaveCSS('animation-name', 'dock-rise');
  await expect(list(page).locator('.wisp-core')).toHaveCSS('animation-name', 'wisp-draw');
  await expect(list(page).locator('.wisp-core')).toHaveCSS('animation-iteration-count', '1');
});

test('Given more than five choices, Then a mouse starts in the search field, the list scrolls above it, and Enter picks', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/design-system');
  await pill(page).click();
  const field = list(page).getByRole('searchbox', { name: 'Search sources…' });
  await expect(field).toBeFocused();
  const rows = await settledBox(list(page).getByRole('list'));
  const box = await settledBox(field);
  const store = await settledBox(list(page).getByRole('button', { name: 'More in the store' }));
  expect(rows.y + rows.height).toBeLessThanOrEqual(store.y);
  expect(store.y + store.height).toBeLessThanOrEqual(box.y);
  expect(rows.height).toBeCloseTo(52 * 5.5, 0);
  await shot(page, 'search');
  await page.keyboard.type('senal');
  await page.keyboard.press('Enter');
  await expect(list(page)).toHaveCount(0);
  await expect(pill(page)).toHaveAccessibleName('Source: Señal');
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('@webkit Given more than five choices, Then the search field waits for a tap, so no keyboard opens', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/design-system');
    await pill(page).tap();
    const field = list(page).getByRole('searchbox');
    await expect(field).toBeVisible();
    await expect(list(page).getByRole('button', { name: 'Koma', exact: true })).toBeFocused();
    await field.tap();
    await expect(field).toBeFocused();
    await shot(page, 'search-phone');
  });
});
