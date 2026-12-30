import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

import { fixturesDir, test } from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 120_000 });

/** The shop has this many new titles, then none. */
const NEWS = 60;
/** And this many popular ones. */
const POPULAR = 80;

async function serveLists(page: Page): Promise<string[]> {
  const asked: string[] = [];
  const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
    data: { attributes: object }[];
  };
  const first = base.data[0]!;
  await routeMangaDex(page, 'search', (route, target) => {
    const { searchParams } = new URL(target);
    const news = searchParams.has('order[latestUploadedChapter]');
    const total = news ? NEWS : POPULAR;
    const offset = Number(searchParams.get('offset') ?? 0);
    const limit = Number(searchParams.get('limit') ?? 24);
    asked.push(`${news ? 'news' : 'other'} ${offset}`);
    const data = Array.from(
      { length: Math.max(0, Math.min(limit, total - offset)) },
      (_, index) => {
        const place = offset + index;
        const id = `${news ? 'a' : 'b'}${String(place).padStart(7, '0')}`;
        return {
          ...first,
          id: `${id}-0000-4000-8000-000000000000`,
          attributes: {
            ...first.attributes,
            altTitles: [],
            contentRating: 'safe',
            title: { en: `${news ? 'News' : 'Popular'} ${place}` },
          },
        };
      },
    );
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ ...base, data, offset, limit, total }),
    });
  });
  return asked;
}

test('Given a full list on a phone, When the reader keeps scrolling, Then the next titles are asked for before the end shows and the shop goes on after its last one', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const asked = await serveLists(page);
  await page.goto('/discover');
  await page.getByTestId('discover-section-latest-see-all').click();
  const list = page.getByTestId('discover-expanded-section');
  await expect(list.getByText('News 0', { exact: true })).toBeVisible({ timeout: 30_000 });

  // Two screens before the end, not at it.
  const main = page.locator('main');
  const left = () =>
    main.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight);
  await main.evaluate((node) => {
    node.scrollTop = node.scrollHeight - node.clientHeight * 2.5;
  });
  await expect.poll(() => asked).toContain('news 24');
  expect(await left()).toBeGreaterThan(400);

  const more = page.getByRole('heading', { name: 'More from MangaDex' });
  await expect
    .poll(
      async () => {
        await main.evaluate((node) => node.scrollTo(0, node.scrollHeight));
        return more.count();
      },
      { timeout: 30_000 },
    )
    .toBe(1);
  await expect
    .poll(
      async () => {
        await main.evaluate((node) => node.scrollTo(0, node.scrollHeight));
        return list.getByText('Popular 79', { exact: true }).count();
      },
      { timeout: 30_000 },
    )
    .toBe(1);
  await expect(list.getByRole('alert')).toHaveCount(0);
});

test('Given the Most read chart, When its See all is pressed, Then the whole list opens', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serveLists(page);
  await page.goto('/discover');
  await page.getByTestId('discover-section-popular-see-all').click();
  await expect(
    page.getByTestId('discover-expanded-section').getByText('Popular 0', { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
});
