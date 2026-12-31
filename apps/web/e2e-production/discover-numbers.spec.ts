import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import { worstContrast } from './contrast.js';
import {
  fixturesDir,
  goToSettings,
  grayscalePng,
  switchToSpanish,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { observeLayoutShift, readShifts } from './loading-shift.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

// #776, Option D: the readers' score sits inside the poster's fade, and lands after the lists.
test.describe.configure({ timeout: 180_000 });

const SHOTS = process.env.DISCOVER_NUMBERS_SHOTS_DIR;
const THEMES = [
  'Hanko Pop',
  'Sumi & Tone',
  'Sumi Glass',
  'Gekiga',
  'Shōjo Bloom',
  'Neon Yatai',
  'Mecha Draft',
] as const;

const NEWS_ONLY = 40;
const idOf = (index: number) => `e2e0${String(index).padStart(4, '0')}-0000-4000-8000-000000000000`;

async function serveTitles(page: Page, cover = 0xff): Promise<void> {
  const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
    data: { attributes: object }[];
  };
  const first = base.data[0]!;
  const data = Array.from({ length: 16 }, (_, index) => ({
    ...first,
    id: idOf(index),
    attributes: {
      ...first.attributes,
      altTitles: [],
      contentRating: 'safe',
      // This one says nothing about itself, so only the line kept for its score holds its place.
      ...(index === 3 ? { status: undefined } : {}),
      title: { en: index === 0 ? 'The Clockwork Academy’s Laziest Alchemist' : `Number ${index}` },
    },
  }));
  // Only the news lists this one, and a news row has no room for a score.
  const news = { ...data[2]!, id: idOf(NEWS_ONLY) };
  await routeMangaDex(page, 'search', (route, target) => {
    const latest = new URL(target).searchParams.has('order[latestUploadedChapter]');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...base, data: latest ? [news, ...data] : data, total: data.length }),
    });
  });
  await routeMangaDexImages(page, 'covers', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: grayscalePng(64, 96, cover),
    }),
  );
}

/** Scores for every title but the second. */
async function serveScores(
  page: Page,
  options: { until?: Promise<void>; status?: number } = {},
): Promise<string[]> {
  const asked: string[] = [];
  await routeMangaDex(page, 'statistics', async (route, target) => {
    asked.push(target);
    await options.until;
    const ids = new URL(target).searchParams.getAll('manga[]').filter((id) => id !== idOf(1));
    await route.fulfill({
      status: options.status ?? 200,
      contentType: 'application/json',
      body: JSON.stringify({
        statistics: Object.fromEntries(
          ids.map((id) => [id, { rating: { average: 9, bayesian: 8.7 } }]),
        ),
      }),
    });
  });
  return asked;
}

const cards = (page: Page) => page.getByRole('grid').locator('[data-manga-card]');
const scores = (page: Page) => page.getByRole('grid').locator('[data-community-score]');

async function openGrid(page: Page): Promise<void> {
  await page.goto('/discover?provider=mangadex&section=popular');
  await expect(cards(page).first()).toBeVisible({ timeout: 30_000 });
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await mkdir(SHOTS, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

for (const path of [
  '/discover',
  '/discover?provider=mangadex&section=popular',
  '/search?q=number',
]) {
  test(`Given scores that land late on ${path}, Then one request brings them all and nothing moves`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 3_000 });
    await serveTitles(page);
    let release = (): void => {};
    const asked = await serveScores(page, {
      until: new Promise((resolve) => (release = resolve)),
    });
    await observeLayoutShift(page);
    await page.goto(path);
    const first = page.locator('[data-poster-text]').first();
    await expect(first).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => asked.length).toBe(1);
    await waitForPingQuiet(page);
    const settled = (await readShifts(page)).length;
    const boxes = () =>
      page
        .locator('[data-manga-card-title]')
        .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top)));
    const before = await boxes();
    release();
    await expect(first.locator('[data-community-score]')).toContainText('8.7');
    expect(await boxes()).toEqual(before);
    expect((await readShifts(page)).slice(settled)).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(idOf(0));
    expect(asked[0]).not.toContain(idOf(NEWS_ONLY));
  });
}

test('Given a title without a score, Then its card shows none, and a screen reader hears the others in words', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serveTitles(page);
  await serveScores(page);
  await openGrid(page);
  await expect(scores(page)).toHaveCount(15);
  await expect(cards(page).nth(1).locator('[data-poster-numbers]')).toHaveCount(0);
  // The name is the same with the cover: the art must not say the title a second time.
  await expect(cards(page).nth(2).locator('img[data-cover-url]')).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole('button', { name: /^Number 2 (Ongoing )?Rated 8\.7 out of 10$/ }),
  ).toBeVisible();
  await shot(page, 'grid-390');
});

test('Given the source refuses the request, Then the page says nothing and does not ask again', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serveTitles(page);
  const asked = await serveScores(page, { status: 429 });
  await openGrid(page);
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await waitForPingQuiet(page);
  const count = asked.length;
  // Inside the app, so what it learned about the source is still in memory.
  await goToSettings(page);
  await expect(cards(page)).toHaveCount(0);
  await page.getByRole('link', { name: 'Discover' }).first().click();
  await expect(page.locator('[data-poster-text]').first()).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(asked.length).toBe(count);
  await expect(scores(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Given Spanish at 320px, Then the score uses the locale and stays inside its card', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await serveTitles(page);
  await serveScores(page);
  await switchToSpanish(page);
  await waitForPingQuiet(page);
  await openGrid(page);
  await expect(scores(page).first()).toContainText('8,7');
  await expect(scores(page).first()).toContainText('Nota 8,7 de 10');
  const inside = await cards(page)
    .first()
    .evaluate((card) => {
      const numbers = card.querySelector('[data-poster-numbers]')!.getBoundingClientRect();
      const box = card.getBoundingClientRect();
      return numbers.left >= box.left && numbers.right <= box.right && numbers.bottom <= box.bottom;
    });
  expect(inside).toBe(true);
  await shot(page, 'grid-320-es');
});

for (const [name, cover] of [
  ['white', 0xff],
  ['black', 0x00],
] as const) {
  test(`Given ${name} covers, Then the score reads in every theme`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    test.setTimeout(420_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await serveTitles(page, cover);
    await serveScores(page);
    for (const theme of THEMES) {
      for (const mode of ['Light', 'Dark'] as const) {
        await page.goto('/theme');
        await page
          .getByRole('button', { name: `Select ${theme} theme` })
          .click({ timeout: 30_000 });
        await page
          .getByRole('radiogroup', { name: 'Color mode' })
          .getByRole('radio', { name: mode, exact: true })
          .click();
        await waitForPingQuiet(page);
        await openGrid(page);
        const score = scores(page).first();
        await expect(score).toBeVisible();
        expect(
          await worstContrast(page, score.locator('span').first()),
          `${theme} ${mode}`,
        ).toBeGreaterThanOrEqual(4.5);
        await shot(page, `${name}-${theme.replaceAll(/[^a-z]+/gi, '-')}-${mode}`);
      }
    }
  });
}
