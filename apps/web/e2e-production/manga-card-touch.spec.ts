import { readFileSync } from 'node:fs';
import { devices, expect, type Locator, type Page } from '@playwright/test';

import { fixturesDir, seedLibrary, settledBox, test } from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

/** The poster card on a phone (#770): the heart saves, a hold peeks, a scroll does neither. */

const { userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
test.use({
  userAgent,
  deviceScaleFactor,
  isMobile,
  hasTouch,
  viewport: { width: 390, height: 844 },
});
test.describe.configure({ timeout: 240_000 });

const SEARCH_FIXTURE = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
  data: { id: string; attributes: Record<string, unknown> }[];
};

async function openResults(page: Page): Promise<Locator> {
  await routeMangaDex(page, 'search', (route) => {
    const base = SEARCH_FIXTURE.data[0]!;
    const data = Array.from({ length: 20 }, (_, index) => ({
      ...base,
      id: `dc332d04-d3b0-413c-a767-70f5e451b1${String(index).padStart(2, '0')}`,
      attributes: { ...base.attributes, title: { en: `Poster ${index + 1}` } },
    }));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...SEARCH_FIXTURE, data, total: data.length }),
    });
  });
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  const cards = page.locator('[data-testid="search-results-grid"] [data-manga-card]');
  await expect(async () => {
    await searchbox.fill('');
    await searchbox.fill('poster');
    await expect(cards.first()).toBeVisible({ timeout: 6_000 });
  }).toPass({ timeout: 40_000 });
  await searchbox.blur();
  return cards;
}

const scrollTop = (page: Page) =>
  page.evaluate(() => Math.max(window.scrollY, document.querySelector('main')?.scrollTop ?? 0));

const scrollHeight = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      document.documentElement.scrollHeight,
      document.querySelector('main')?.scrollHeight ?? 0,
    ),
  );

/** A real finger: raw touch points, so the browser itself decides between a hold and a scroll. */
async function finger(page: Page, card: Locator) {
  const box = (await card.boundingBox())!;
  const x = box.x + box.width / 3;
  const y = box.y + box.height / 2;
  const session = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', dy = 0) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y: y + dy }],
    });
  return send;
}

test('Given a cover, When its heart is tapped, Then it fills in the same frame, offers Undo and never opens the title', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const cards = await openResults(page);
  const heart = cards.first().getByRole('button', { name: 'Save to library: Poster 1' });
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  const target = (await heart.boundingBox())!;
  expect(target.width).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);
  const before = await settledBox(cards.first());

  const sameFrame = await heart.evaluate((element: HTMLElement) => {
    element.click();
    return new Promise((resolve) => {
      requestAnimationFrame(() => resolve(element.getAttribute('aria-pressed')));
    });
  });
  expect(sameFrame).toBe('true');
  await expect(page).toHaveURL(/\/search/);
  const undo = page.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeVisible();
  expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await undo.tap();
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  // Past the reload that follows a write: the data agrees and the heart does not flicker back.
  await page.waitForTimeout(1_500);
  await expect(heart).toHaveAttribute('aria-pressed', 'false');

  await heart.tap();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1_500);
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/\/search/);
  expect((await cards.first().boundingBox())!).toEqual(before);

  // The Library agrees, removing there is the same heart, and Undo brings the title back.
  await page.getByRole('link', { name: 'Library' }).first().tap();
  const saved = page.locator('[data-library-card]');
  await expect(saved).toHaveCount(1, { timeout: 20_000 });
  await saved.locator('[data-library-heart]').tap();
  await expect(saved).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expect(saved).toHaveCount(1);
});

test('Given a cover, When it is held, Then the peek sheet opens; When the finger scrolls, Then it does not', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const cards = await openResults(page);
  const face = cards.nth(2);

  const drag = await finger(page, face);
  await drag('touchStart');
  for (let step = 1; step <= 12; step += 1) {
    await drag('touchMove', step * -20);
    await page.waitForTimeout(50);
  }
  await drag('touchEnd');
  await page.waitForTimeout(600);
  expect(await scrollTop(page)).toBeGreaterThan(50);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/search/);

  const hold = await finger(page, cards.nth(4));
  await hold('touchStart');
  await page.waitForTimeout(700);
  await hold('touchEnd');
  const sheet = page.getByRole('dialog', { name: /Actions for Poster 5/ });
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(700);
  // Lifting the finger neither closed the sheet nor opened the title behind it.
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(/\/search/);
  await expect(sheet.locator('[data-slot="action-menu-tile"]')).toHaveCount(4);
  await sheet.getByRole('button', { name: 'Add to library' }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(
    cards.nth(4).getByRole('button', { name: 'Save to library: Poster 5' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('Given 200 saved titles, When the grid is scrolled, Then its height never changes and Back lands where it was', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await seedLibrary(page, 200);
  await page.goto('/library');
  const cards = page.locator('[data-library-card]');
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000);
  const ratio = await cards
    .first()
    .locator('[data-manga-card]')
    .evaluate((card) => card.clientHeight / card.clientWidth);
  expect(ratio).toBeCloseTo(1.5, 1);

  const full = await scrollHeight(page);
  const row = await page.locator('[data-index="0"]').evaluate((element) => element.clientHeight);
  for (let step = 0; step < 8; step += 1) {
    const from = await scrollTop(page);
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(150);
    const to = await scrollTop(page);
    // Nothing corrects the offset while rows are measured.
    expect(to - from).toBeCloseTo(700, 0);
    expect(Math.abs((await scrollHeight(page)) - full)).toBeLessThanOrEqual(1);
  }
  expect(row).toBeGreaterThan(200);

  const at = await scrollTop(page);
  const opened = page.locator('[data-library-card] [data-roving-index]');
  const visible = await opened.evaluateAll((faces) =>
    faces.findIndex((face) => {
      const { top, bottom } = face.getBoundingClientRect();
      return top > 80 && bottom < window.innerHeight - 100;
    }),
  );
  await opened.nth(visible).tap();
  await expect(page).toHaveURL(/\/manga\//);
  await page.goBack();
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Math.abs((await scrollTop(page)) - at)).toBeLessThanOrEqual(2);
});
