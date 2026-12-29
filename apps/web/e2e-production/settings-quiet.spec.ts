import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

import { test } from './helpers.js';

/**
 * DESIGN.md §7.3, the quiet settings list: names and answers, and choices that suit the device.
 * Screenshots land in SETTINGS_QUIET_SHOTS_DIR when set; nothing is committed.
 */
test.describe.configure({ timeout: 90_000 });

const SHOTS = process.env.SETTINGS_QUIET_SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** The chosen row's check stands at the row's end edge, past any picture before its text. */
async function expectCheckAtEnd(list: Locator) {
  const row = list.getByRole('option', { selected: true });
  const gap = await row.evaluate((element) => {
    const ends = [...element.querySelectorAll('svg')].map(
      (svg) => svg.getBoundingClientRect().right,
    );
    return element.getBoundingClientRect().right - Math.max(...ends);
  });
  expect(gap).toBeLessThanOrEqual(16);
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });

  test('Given App settings on a phone, When Locale is tapped, Then its choices come up from the bottom with rows a thumb can hit', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible({
      timeout: 30_000,
    });
    const edge = async (name: string) =>
      Math.round((await page.getByRole('heading', { name, exact: true }).boundingBox())!.x);
    expect(await edge('General')).toBe(16);
    const icon = page
      .getByRole('button', { name: /^Reader/ })
      .locator('svg')
      .first();
    expect(Math.round((await icon.boundingBox())!.x)).toBe(16);
    await shot(page, 'phone-hub');

    await page.goto('/settings/app');
    const locale = page.getByRole('combobox', { name: 'Language', exact: true });
    await expect(locale).toBeVisible({ timeout: 30_000 });
    // The page inside keeps the one margin, and the answer stays on its name's line.
    expect(await edge('Appearance')).toBe(16);
    const name = (await page.getByText('Language', { exact: true }).boundingBox())!;
    const answer = (await locale.boundingBox())!;
    expect(Math.abs(name.y + name.height / 2 - (answer.y + answer.height / 2))).toBeLessThan(4);
    await shot(page, 'phone-app');

    await locale.tap();
    const list = page.getByRole('listbox');
    await expect(list).toBeVisible();
    const option = list.getByRole('option', { name: 'Spanish' });
    await expect
      .poll(async () => {
        const sheet = await page.locator('[data-presentation="sheet"]').boundingBox();
        return sheet === null ? null : [sheet.x, sheet.width, Math.round(sheet.y + sheet.height)];
      })
      .toEqual([0, 393, 852]);
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(52);
    await expectCheckAtEnd(list);
    await shot(page, 'phone-locale-sheet');

    await option.tap();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('listbox')).toHaveCount(0);
  });

  test('Given Reader settings on a phone, Then rows are names and answers, and a cost shows only with its choice', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings/reader');
    const saver = page.getByRole('switch', { name: 'Data saver' });
    await expect(saver).toBeVisible({ timeout: 30_000 });
    await shot(page, 'phone-reader');
    const note = page.getByText('Nothing loads ahead, so each page can take a moment.');
    await expect(note).toHaveCount(0);
    await saver.tap();
    await expect(note).toBeVisible();
    await shot(page, 'phone-reader-note');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
  });
});

test('Given a computer, When Language is pressed, Then a small list opens at the answer', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await shot(page, 'desk-hub');
  // Updates belongs to the desktop app: a browser neither lists it nor opens it.
  await expect(page.getByRole('button', { name: 'Updates' })).toHaveCount(0);
  await page.goto('/settings/updates');
  await expect(page).toHaveURL(/\/settings$/);
  await page.goto('/settings/app');
  const locale = page.getByRole('combobox', { name: 'Language', exact: true });
  await expect(locale).toBeVisible({ timeout: 30_000 });
  // Beside its page the list is a sidebar: small rows, on the line its headings start.
  const current = page
    .getByRole('navigation', { name: 'Settings sections' })
    .locator('[aria-current]');
  expect((await current.boundingBox())!.height).toBeLessThanOrEqual(40);
  const names = await page.getByRole('heading', { name: 'General' }).boundingBox();
  const title = await page.getByRole('heading', { level: 1 }).boundingBox();
  expect(Math.abs(names!.y - title!.y)).toBeLessThan(16);
  await shot(page, 'desk-app');
  await locale.click();
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  await expect(page.locator('[data-presentation="popover"]')).toBeVisible();
  expect((await list.boundingBox())!.width).toBeLessThan(400);
  await expectCheckAtEnd(list);
  await shot(page, 'desk-locale');
  await page.keyboard.press('Escape');
  for (const path of ['reader', 'shelves']) {
    await page.goto(`/settings/${path}`);
    await expect(page.locator('main h1').first()).toBeVisible({ timeout: 30_000 });
    await shot(page, `desk-${path}`);
  }
});
