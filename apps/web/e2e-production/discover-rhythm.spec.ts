import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import {
  fixturesDir,
  grayscalePng,
  settledBox,
  switchToSpanish,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { worstContrast } from './contrast.js';
import { observeLayoutShift, readShifts } from './loading-shift.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

// #775, Option A: each kind of Discover section has its own shape and spacing.
test.describe.configure({ timeout: 180_000 });

const SHOTS = process.env.DISCOVER_RHYTHM_SHOTS_DIR;
/** A folder of real covers (`NN.256.jpg`, `NN.512.jpg`) for the screenshots. */
const COVERS = process.env.POSTER_HERO_COVERS_DIR;
const LONG =
  'Donaudampfschifffahrtsgesellschaftskapitän und die unendliche Geschichte der Bäckerei';
const THEMES = [
  'Hanko Pop',
  'Sumi & Tone',
  'Sumi Glass',
  'Gekiga',
  'Shōjo Bloom',
  'Neon Yatai',
  'Mecha Draft',
] as const;

/** Sixteen titles for every section, or none for the ones `empty` picks. */
async function serve(
  page: Page,
  options: { until?: Promise<void>; count?: number; empty?: (url: URL) => boolean } = {},
): Promise<void> {
  const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
    data: { id: string; attributes: object }[];
  };
  const first = base.data[0]!;
  const data = Array.from({ length: options.count ?? 16 }, (_, index) => ({
    ...first,
    id: `e2e0${String(index).padStart(4, '0')}-0000-4000-8000-000000000000`,
    attributes: {
      ...first.attributes,
      status: 'completed',
      altTitles: [],
      title: { en: index === 0 ? LONG : `Rhythm ${index}` },
    },
  }));
  await routeMangaDex(page, 'search', async (route, target) => {
    await options.until;
    const none = options.empty?.(new URL(target)) === true;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...base, data: none ? [] : data, total: none ? 0 : data.length }),
    });
  });
  await routeMangaDexImages(page, 'covers', (route, target) => {
    const index = Number(/\/e2e0(\d{4})-/.exec(target)?.[1] ?? 0);
    if (COVERS !== undefined) {
      const size = target.endsWith('.512.jpg') ? 512 : 256;
      return route.fulfill({
        status: 200,
        contentType: 'image/jpeg',
        body: readFileSync(join(COVERS, `0${index % 6}.${size}.jpg`)),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: grayscalePng(64, 96, 0x40 + (index % 8) * 16),
    });
  });
}

/** One new chapter for the first title, two for the second; the third had none. */
async function serveNews(page: Page): Promise<void> {
  const data = ['0:77', '1:38', '1:39'].map((entry) => {
    const [index, chapter] = entry.split(':');
    const id = `e2e0000${index}-0000-4000-8000-000000000000`;
    return { attributes: { chapter }, relationships: [{ type: 'manga', id }] };
  });
  await routeMangaDex(page, 'news', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data }),
    }),
  );
}

const section = (page: Page, id: string) => page.getByTestId(`discover-section-${id}`);

async function openDiscover(page: Page): Promise<void> {
  await page.goto('/discover');
  await expect(section(page, 'finished').locator('[data-manga-card]').first()).toBeVisible({
    timeout: 30_000,
  });
  await waitForPingQuiet(page);
}

/** The whole page, not the scroller's window: the viewport grows for the picture only. */
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await mkdir(SHOTS, { recursive: true });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 3_000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  await page.setViewportSize(size);
}

const noSidewaysOverflow = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main')!;
    return (
      main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth
    );
  });

// The mockup's columns: genre tiles, wall covers and news, then the chart's places.
for (const [width, genreColumns, wallColumns, newsColumns, places] of [
  [320, 2, 4, 1, 5],
  [390, 2, 4, 1, 5],
  [834, 3, 8, 1, 5],
  [1440, 6, 8, 2, 5],
  [1920, 8, 10, 3, 7],
  [2560, 8, 14, 3, 9],
] as const) {
  const wide = newsColumns > 1;
  test(`Given ${width}px, Then news, chart, genres and wall each keep their own size and spacing`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await serve(page);
    await serveNews(page);
    if (width === 320) {
      await switchToSpanish(page);
      await waitForPingQuiet(page);
    }
    await openDiscover(page);
    expect(await noSidewaysOverflow(page)).toBe(true);

    // The page's own edges, without a system scrollbar, and the gutter the text keeps.
    const main = await page.locator('main').evaluate((element) => {
      const left = element.getBoundingClientRect().left;
      return { left, right: left + element.clientWidth };
    });
    const gutter = width >= 1100 ? 48 : width >= 600 ? 24 : 16;

    const rows = section(page, 'latest').locator('li').filter({ visible: true });
    await expect(rows).toHaveCount(3 * newsColumns);
    await expect(rows.nth(0).locator('[data-latest-chapter]')).toHaveText(/ 77$/);
    await expect(rows.nth(1).locator('[data-new-chapters] > span').first()).toHaveText('+2');
    await expect(rows.nth(2).locator('[data-new-chapters]')).toHaveCount(0);
    for (const row of await rows.all()) {
      // A 44px cover (66 high) with 8px above and below, and the rule between rows.
      expect(Math.floor((await settledBox(row)).height)).toBeGreaterThanOrEqual(82);
      if (!wide) expect((await settledBox(row)).height).toBeLessThanOrEqual(83);
    }
    const title = await settledBox(rows.first().locator('[data-manga-card-title]'));
    const badge = await settledBox(rows.first().locator('[data-new-chapters]'));
    expect(title.x + title.width).toBeLessThanOrEqual(badge.x + 1);
    // The rows share the page's width, 40px apart.
    const row = await settledBox(rows.first());
    expect(row.x).toBeCloseTo(main.left + gutter, 0);
    expect(row.x + row.width - badge.x - badge.width).toBeCloseTo(4, 0);
    const room = main.right - main.left - 2 * gutter;
    expect(row.width).toBeCloseTo((room - 40 * (newsColumns - 1)) / newsColumns, 0);

    const chart = section(page, 'popular').locator('li').filter({ visible: true });
    await expect(chart).toHaveCount(places);
    const cover = await settledBox(chart.first().locator('[data-manga-card]'));
    if (wide) {
      // One row from side to side, on covers larger than the phone's.
      expect(cover.width).toBeGreaterThan(112);
      const [start, end] = [await settledBox(chart.first()), await settledBox(chart.last())];
      expect(end.y).toBeCloseTo(start.y, 0);
      expect(end.x + end.width).toBeCloseTo(main.right - gutter, 0);
    } else {
      expect(cover.width).toBe(112);
    }
    await expect(chart.locator('[data-chart-rank]')).toHaveText(
      Array.from({ length: places }, (_, index) => String(index + 1)),
    );

    const genres = page
      .getByTestId('discover-genres')
      .getByRole('button')
      .filter({ visible: true });
    await expect(genres).toHaveCount(Math.max(6, genreColumns));
    const [action, romance, nextRow] = [
      await settledBox(genres.nth(0)),
      await settledBox(genres.nth(1)),
      genreColumns < 6 ? await settledBox(genres.nth(genreColumns)) : undefined,
    ];
    if (wide) expect(action.height).toBeGreaterThanOrEqual(76);
    else expect(action.height).toBe(76);
    expect(romance.x - action.x - action.width).toBeCloseTo(8, 0);
    if (nextRow !== undefined) {
      expect(nextRow.y - action.y - action.height).toBeCloseTo(8, 0);
      expect(nextRow.x).toBe(action.x);
    }
    const endOfRow = await settledBox(genres.nth(genreColumns - 1));
    expect(endOfRow.y).toBe(action.y);
    expect(endOfRow.x + endOfRow.width).toBeCloseTo(main.right - gutter, 0);

    const wall = section(page, 'finished');
    const tiles = wall.locator('[data-manga-card]').filter({ visible: true });
    await expect(tiles).toHaveCount(Math.max(8, wallColumns));
    const [first, second, last] = [
      await settledBox(tiles.nth(0)),
      await settledBox(tiles.nth(1)),
      await settledBox(tiles.nth(wallColumns - 1)),
    ];
    // In the same gutter as every other section.
    expect(first.x).toBeCloseTo(main.left + gutter, 0);
    expect(last.y).toBe(first.y);
    expect(second.x - first.x - first.width).toBeCloseTo(4, 0);
    expect(last.x + last.width).toBeCloseTo(main.right - gutter, 0);

    // The room after each shape, measured to the next heading's row.
    const gapAfter = (id: string) =>
      page.locator(`section[aria-labelledby="discover-section-${id}"]`).evaluate((element) => {
        const bottom = element.lastElementChild!.getBoundingClientRect().bottom;
        return Math.round(element.nextElementSibling!.getBoundingClientRect().top - bottom);
      });
    expect(await gapAfter('latest')).toBe(36);
    expect(await gapAfter('popular')).toBe(40);
    expect(await gapAfter('genres')).toBe(44);
    expect(await gapAfter('finished')).toBe(28);
    await shot(page, `rhythm-${width}`);
  });
}

for (const [width, count] of [
  [390, 16],
  [390, 1],
  [834, 16],
  [1440, 16],
  [1440, 1],
  [2560, 16],
] as const) {
  test(`Given ${count} titles arriving late at ${width}px, Then no heading moves`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Tall enough to see every section: a shift below the fold is not reported.
    await page.setViewportSize({ width, height: 3_000 });
    let release = (): void => {};
    await serve(page, { count, until: new Promise((resolve) => (release = resolve)) });
    await observeLayoutShift(page);
    await page.goto('/discover');
    const headings = page.locator('h2[id^="discover-section-"]');
    await expect(headings).toHaveCount(7, { timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const tops = () =>
      headings.evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top)));
    const before = await tops();
    if (count === 16) await shot(page, `rhythm-loading-${width}`);
    release();
    await expect(section(page, 'finished').locator('[data-manga-card]').first()).toBeVisible();
    await waitForPingQuiet(page);
    expect(await tops()).toEqual(before);
    expect(await readShifts(page)).toEqual([]);
  });
}

test('Given a section its source cannot fill, Then it has no heading', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page, { empty: (url) => url.searchParams.has('order[rating]') });
  await openDiscover(page);
  await expect(page.locator('#discover-section-top-rated')).toHaveCount(0);
  await expect(page.locator('h2[id^="discover-section-"]')).toHaveCount(6);
});

test('Given a wall cover, When the keyboard reaches it, Then it is named, opens its actions and opens the title', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page);
  await openDiscover(page);
  const tile = section(page, 'finished').getByRole('button', { name: /^Rhythm 2/ });
  await tile.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByText('Quick look').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await tile.click();
  await expect(page).toHaveURL(/\/manga\//);
});

test('Given a genre, When it is opened, Then its own list asks the source for that genre', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const asked: string[] = [];
  await serve(page, {
    empty: (url) => {
      asked.push(...url.searchParams.getAll('includedTags[]'));
      return false;
    },
  });
  await openDiscover(page);
  await page.getByRole('button', { name: 'Horror' }).click();
  await expect(page).toHaveURL(/section=genre-horror/);
  await expect(page.getByRole('grid').locator('[data-manga-card]').first()).toBeVisible();
  expect(asked).toContain('cdad7e68-1419-41dd-bdce-27753074a640');
  await page.goBack();
  await expect(page.getByTestId('discover-genres')).toBeVisible();
});

test('Given a phone, a tablet and a desktop, Then the sections have the same names in the same order', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await serve(page);
  for (const width of [390, 834, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await openDiscover(page);
    await expect(page.locator('h2[id^="discover-section-"]')).toHaveText([
      'New chapters',
      'Most read',
      'Browse by genre',
      'Finished: read in one go',
      'Trending this month',
      'Recently added',
      'Top rated',
    ]);
  }
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('Given a section with a full list, Then its heading stays one line tall and See all answers a 44px touch', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await serve(page);
    await openDiscover(page);
    const heading = page.locator('#discover-section-popular');
    await heading.scrollIntoViewIfNeeded();
    const box = await settledBox(heading);
    expect(box.height).toBe(24);
    const seeAll = await settledBox(page.getByTestId('discover-section-popular-see-all'));
    expect(seeAll.height).toBeGreaterThanOrEqual(44);
    await page.touchscreen.tap(seeAll.x + seeAll.width / 2, seeAll.y + 2);
    await expect(page).toHaveURL(/section=popular/);
  });
});

test('Given every theme, light and dark, Then the page keeps its width and its chart numbers stand clear', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  test.setTimeout(420_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page);
  await serveNews(page);
  for (const theme of THEMES) {
    for (const mode of ['Light', 'Dark'] as const) {
      await page.goto('/theme');
      await page.getByRole('button', { name: `Select ${theme} theme` }).click({ timeout: 30_000 });
      await page
        .getByRole('radiogroup', { name: 'Color mode' })
        .getByRole('radio', { name: mode, exact: true })
        .click();
      await waitForPingQuiet(page);
      await openDiscover(page);
      const label = `${theme} ${mode}`;
      expect(await noSidewaysOverflow(page), label).toBe(true);
      const rank = section(page, 'popular').locator('[data-chart-rank]').first();
      const paint = await rank.evaluate((element) => {
        const style = getComputedStyle(element);
        const body = getComputedStyle(document.body);
        return { stroke: style.webkitTextStrokeColor, ink: body.color };
      });
      expect(paint.stroke, label).toBe(paint.ink);
      for (const genre of await page
        .getByTestId('discover-genres')
        .locator('button > span')
        .filter({ visible: true })
        .all()) {
        await genre.scrollIntoViewIfNeeded();
        expect(await worstContrast(page, genre), label).toBeGreaterThanOrEqual(3);
      }
      await shot(page, `theme-${theme.replaceAll(/[^a-z]+/gi, '-')}-${mode}`);
    }
  }
});

for (const [device, width, height] of [
  ['phone', 390, 844],
  ['tablet', 834, 1112],
  ['desktop', 1440, 900],
] as const) {
  test(`Given a ${device}, When the finished wall's See all is used, Then the list loads to its end and Back returns to the same place (#895)`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.setViewportSize({ width, height });
    await serve(page);
    // Every list is 70 titles long, served in the pages the app asks for.
    await routeMangaDex(page, 'search', async (route, target) => {
      const params = new URL(target).searchParams;
      const offset = Number(params.get('offset') ?? 0);
      const limit = Number(params.get('limit') ?? 20);
      const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
        data: { attributes: object }[];
      };
      const data = Array.from({ length: 70 }, (_, index) => ({
        ...base.data[0]!,
        id: `e2e0${String(index).padStart(4, '0')}-0000-4000-8000-000000000000`,
        attributes: {
          ...base.data[0]!.attributes,
          status: 'completed',
          altTitles: [],
          title: { en: `Rhythm ${index}` },
        },
      })).slice(offset, offset + limit);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...base, data, offset, limit, total: 70 }),
      });
    });
    await openDiscover(page);
    const seeAll = page.getByTestId('discover-section-finished-see-all');
    await seeAll.scrollIntoViewIfNeeded();
    await expect(seeAll).toHaveText('See all');
    await page.screenshot({ path: testInfo.outputPath(`wall-${device}.png`) });
    const before = (await settledBox(seeAll)).y;
    await seeAll.click();

    const cards = page.locator('main [data-manga-card]');
    await expect(cards.first()).toBeVisible();
    const first = await settledBox(cards.first());
    await expect(async () => {
      // The grid recycles its rows, so the page is scrolled, not the last card in the DOM.
      await page.locator('main').evaluate((main) => (main.scrollTop = main.scrollHeight));
      await expect(page.getByRole('button', { name: 'Rhythm 69', exact: true })).toBeVisible({
        timeout: 500,
      });
    }).toPass({ timeout: 30_000 });
    await page.locator('main').evaluate((main) => (main.scrollTop = 0));
    await expect.poll(async () => (await settledBox(cards.first())).width).toBe(first.width);
    await page.screenshot({ path: testInfo.outputPath(`list-${device}.png`) });

    await page.goBack();
    await expect.poll(async () => Math.abs((await settledBox(seeAll)).y - before)).toBeLessThan(4);
  });
}

test.describe('floating source button (#900)', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test(
    'Given posters scrolled under the floating source button, Then it paints over their hearts',
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
      await serve(page);
      await openDiscover(page);
      // A rail's edge fade and a query container happen to hold the layers in on some engines and
      // not on others (or with no fade to draw), so the cards are judged without them.
      await page.addStyleTag({
        content: '* { mask-image: none !important; container-type: normal !important; }',
      });
      const dock = page.locator('[data-discover-source] button').first();
      const hearts = page.getByRole('button', { name: /^Save to library/ });
      let covered = 0;
      for (const heart of await hearts.all()) {
        // Scroll the heart behind the button, then ask who is on top where they meet.
        await heart.evaluate((element) => {
          const main = document.querySelector('main')!;
          const source = document.querySelector('[data-discover-source] button')!;
          main.scrollTop +=
            element.getBoundingClientRect().top - source.getBoundingClientRect().top;
        });
        const [a, b] = [await heart.boundingBox(), await dock.boundingBox()];
        if (a === null || b === null) continue;
        const x = (Math.max(a.x, b.x) + Math.min(a.x + a.width, b.x + b.width)) / 2;
        const y = (Math.max(a.y, b.y) + Math.min(a.y + a.height, b.y + b.height)) / 2;
        if (x < b.x || x > b.x + b.width || y < b.y || y > b.y + b.height) continue;
        covered += 1;
        expect(
          await dock.evaluate(
            (button, point) => button.contains(document.elementFromPoint(point.x, point.y)),
            { x, y },
          ),
        ).toBe(true);
        if (covered === 1) await page.screenshot({ path: testInfo.outputPath('dock.png') });
      }
      expect(covered).toBeGreaterThan(0);
    },
  );
});
