import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import {
  fixturesDir,
  grayscalePng,
  MANGADEX_APP_MANGA_ID,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

test.describe.configure({ timeout: 180_000 });

const SHOTS = process.env.TITLE_INFO_SHOTS_DIR;
const SECOND_ID = 'e2e10001-0000-4000-8000-000000000000';
const DAY_MS = 24 * 60 * 60 * 1000;
const STATUSES = ['ongoing', 'completed', 'hiatus', 'cancelled', 'ongoing', 'completed'] as const;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await mkdir(SHOTS, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

async function serve(page: Page): Promise<void> {
  const list = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8'));
  const data = STATUSES.map((status, index) => ({
    ...list.data[0],
    id: `e2e1000${index}-0000-4000-8000-000000000000`,
    attributes: {
      ...list.data[0].attributes,
      altTitles: [],
      contentRating: index === 1 ? 'suggestive' : 'safe',
      status,
      title: { en: `Lantern ${index}` },
    },
  }));
  await routeMangaDex(page, 'search', (route) =>
    route.fulfill(json({ ...list, data, total: data.length })),
  );
  await routeMangaDex(page, 'statistics', (route, target) => {
    const ids = new URL(target).searchParams.getAll('manga[]');
    const numbers = { rating: { average: 9, bayesian: 8.7 }, follows: 98_700 };
    return route.fulfill(
      json({ result: 'ok', statistics: Object.fromEntries(ids.map((id) => [id, numbers])) }),
    );
  });
  // Four weekly chapters, the last one three days ago.
  const feed = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8'));
  const chapters = [40, 41, 42, 43].map((number, index) => {
    const date = new Date(Date.now() - (24 - index * 7) * DAY_MS).toISOString();
    return {
      ...feed.data[0],
      id: `c2e1000${index}-0000-4000-8000-000000000000`,
      attributes: {
        ...feed.data[0].attributes,
        chapter: String(number),
        publishAt: date,
        readableAt: date,
      },
    };
  });
  await routeMangaDex(page, 'feed', (route) =>
    route.fulfill(json({ ...feed, data: chapters, total: chapters.length })),
  );
  await routeMangaDexImages(page, 'covers', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: grayscalePng(256, 384, 0x70) }),
  );
}

for (const [name, viewport] of [
  ['phone', { width: 390, height: 844 }],
  ['desktop', { width: 1440, height: 900 }],
] as const) {
  test(`Given a title on a ${name}, Then its page says who made it, whether it is finished and how often it comes out`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize(viewport);
    await serve(page);
    await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
    const line = page.locator('[data-detail-summary] > p');
    await expect(line).toHaveText('Mayoi TofuOngoingnew every 7 days', { timeout: 30_000 });
    const numbers = page.locator('[data-detail-numbers]');
    await expect(numbers).toHaveText('Started2018Score8.7Followers98.7K');
    await waitForPingQuiet(page);
    await shot(page, `title-${name}`);

    await page.getByRole('tab', { name: 'About' }).click();
    await expect(page.getByText('Shounen')).toBeVisible();
    await page.getByRole('button', { name: 'More Adventure' }).scrollIntoViewIfNeeded();
    await shot(page, `about-${name}`);
    await page.getByRole('button', { name: 'More Adventure' }).click();
    await expect(page).toHaveURL(/\/discover\?provider=mangadex&section=genre-adventure/);
    // The covers name their status, each with its own shape.
    const card = page.getByRole('button', { name: /^Lantern 1/ });
    await expect(card.locator('[data-title-status="completed"]')).toHaveText('Completed');
    await shot(page, `covers-${name}`);
  });

  test(`Given search results on a ${name}, When Completed is chosen, Then only finished titles stay, also after a reload`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize(viewport);
    await serve(page);
    await page.goto('/search?q=lantern');
    const results = page
      .getByRole('region', { name: 'Search results' })
      .getByRole('button', { name: /^Lantern/ });
    await expect(results).toHaveCount(STATUSES.length, { timeout: 30_000 });
    await shot(page, `search-${name}`);
    const chips = page.getByRole('radiogroup', { name: 'Publication status' });
    await chips.getByRole('radio', { name: 'Completed' }).click();
    await expect(results).toHaveCount(2);
    await expect(page).toHaveURL(/status=completed/);
    await shot(page, `search-completed-${name}`);
    await page.reload();
    await expect(results).toHaveCount(2, { timeout: 30_000 });
    await chips.getByRole('radio', { name: 'All' }).click();
    await expect(results).toHaveCount(STATUSES.length);
  });
}

/** The words on covers that are cut off sideways. */
const cutWords = (page: Page) =>
  page.locator('[data-poster-text] *').evaluateAll((nodes) =>
    nodes
      .filter((node) => !node.closest('.sr-only, svg') && node.clientWidth > 0)
      .filter((node) => node.scrollWidth > node.clientWidth + 1)
      .map((node) => node.textContent),
  );

test.describe('on the narrowest phone', () => {
  test.use({ viewport: { width: 320, height: 844 } });

  test('Given each language, Then no cover cuts a word about its title', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await serve(page);
    await page.addInitScript(() => {
      const locale = sessionStorage.getItem('e2eLocale');
      if (locale === null) return;
      Object.defineProperty(navigator, 'languages', { configurable: true, value: [locale] });
    });
    const status = page.locator('[data-poster-text] [data-title-status]').first();
    const score = page.locator('[data-poster-text] [data-community-score]').first();
    for (const locale of ['en', 'es', 'de', 'fr', 'it', 'pt-BR', 'id', 'ja', 'ko', 'zh-Hans']) {
      await page.evaluate((next) => sessionStorage.setItem('e2eLocale', next), locale);
      for (const path of ['/search?q=lantern', '/discover?provider=mangadex&section=popular']) {
        await page.goto(path);
        await expect(status).toBeVisible({ timeout: 30_000 });
        await expect(score).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await shot(page, `narrow-${path.slice(1, 5)}-${locale}`);
        expect(await cutWords(page), `${path} in ${locale}`).toEqual([]);
      }
    }
  });

  test('Given saved titles with every badge, Then the wall keeps them inside each cover and clear of the heart', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await serve(page);
    await routeMangaDex(page, 'detail', (route, target) => {
      const [, , id, list] = new URL(target).pathname.split('/');
      if (list !== undefined)
        return id === SECOND_ID
          ? route.fulfill(json({ result: 'ok', data: [], total: 0, limit: 100, offset: 0 }))
          : route.fallback();
      const detail = JSON.parse(readFileSync(`${fixturesDir}/detail.json`, 'utf8'));
      const title = { en: `Lantern ${id?.slice(0, 4)} The Long Chronicle of the Summoner` };
      const attributes = { ...detail.data.attributes, title, contentRating: 'suggestive' };
      return route.fulfill(json({ ...detail, data: { ...detail.data, id, attributes } }));
    });
    for (const id of [`dev-md-${SECOND_ID}`, MANGADEX_APP_MANGA_ID]) {
      await page.goto(`/manga/${id}`);
      await page.getByRole('button', { name: 'Add to library' }).click({ timeout: 30_000 });
      await expect(page.getByText('In library', { exact: true })).toBeVisible();
      await waitForPingQuiet(page);
    }
    await page.getByRole('button', { name: 'Download chapter 43', exact: true }).click();
    await expect(page.locator('[data-detail-header]').getByText('1/4 offline')).toBeVisible({
      timeout: 60_000,
    });
    await waitForPingQuiet(page);

    await page.goto('/library');
    const wall = page.locator('[data-library-card]');
    await expect(wall).toHaveCount(2, { timeout: 30_000 });
    await expect(wall.getByText('1/4 offline')).toHaveCount(1);
    await expect(wall.getByText('Suggestive')).toHaveCount(2);
    await shot(page, 'narrow-wall');
    expect(await cutWords(page)).toEqual([]);
    const faults = await wall.evaluateAll((cards) =>
      cards.flatMap((card) => {
        const cover = card.querySelector('[data-manga-cover]')!.getBoundingClientRect();
        const heart = card.querySelector('[data-library-heart]')!.getBoundingClientRect();
        const badges = [...card.querySelectorAll('[data-poster-text] > .order-first > *')];
        return badges.flatMap((badge) => {
          const box = badge.getBoundingClientRect();
          const inside = box.left >= cover.left && box.right <= cover.right && box.top >= cover.top;
          const clear = box.top >= heart.bottom || box.right <= heart.left;
          return inside && clear ? [] : [`${badge.textContent} inside ${inside} clear ${clear}`];
        });
      }),
    );
    expect(faults).toEqual([]);
  });
});
