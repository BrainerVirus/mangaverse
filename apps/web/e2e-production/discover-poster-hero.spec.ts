import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

import {
  fixturesDir,
  grayscalePng,
  settledBox,
  stubCapableHardware,
  switchToSpanish,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { lineContrast, worstContrast } from './contrast.js';
import { observeLayoutShift, readShifts } from './loading-shift.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

// #771 and #840, Hero D: Discover opens with full-bleed covers that fade into the page.
test.describe.configure({ timeout: 180_000 });

const PHONE = { width: 390, height: 844 };
const NAV_HEIGHT = 56;
const TITLES = [
  'The Clockwork Academy’s Laziest Wizard: A Disgraced Noble Became a Teacher and Was Secretly the Hero of the Strongest Order All Along',
  'Kuro no Shoukanshi',
  'Berserk',
  'Donaudampfschifffahrtsgesellschaftskapitän',
  'The Summoner',
  'A sixth title',
];
const TITLE_BUTTON = 'title';
const SHOTS = process.env.POSTER_HERO_SHOTS_DIR;
/** A folder of real covers (`NN.256.jpg`, `NN.512.jpg`) for the screenshots. */
const COVERS = process.env.POSTER_HERO_COVERS_DIR;

const THEMES = [
  'Hanko Pop',
  'Sumi & Tone',
  'Sumi Glass',
  'Gekiga',
  'Shōjo Bloom',
  'Neon Yatai',
  'Mecha Draft',
] as const;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await mkdir(SHOTS, { recursive: true });
  const engine = page.context().browser()?.browserType().name() ?? 'browser';
  await page.screenshot({ path: join(SHOTS, `${engine}-${name}.png`) });
}

/** An iPhone gets the one-time install strip above the page; these specs look at the page itself. */
async function dismissInstallStrip(page: Page): Promise<void> {
  if (page.context().browser()?.browserType().name() !== 'webkit') return;
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByText('Add MangaVerse to your Home Screen')).toHaveCount(0);
}

const coverName = (index: number) => `poster-${index}.jpg`;

interface SearchFixture {
  data: {
    id: string;
    attributes: { title: Record<string, string> };
    relationships: { type: string; attributes?: { fileName?: string } }[];
  }[];
  total: number;
}

/** Every Discover section answers the same six titles, each with its own cover file. */
async function serveTitles(page: Page, until?: Promise<void>): Promise<void> {
  const search = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as SearchFixture;
  const base = search.data[0]!;
  search.data = TITLES.map((title, index) => ({
    ...base,
    id: `dc332d04-d3b0-413c-a767-70f5e451b03${index}`,
    attributes: { ...base.attributes, title: { en: title }, altTitles: [] },
    relationships: base.relationships.map((relation) =>
      relation.type === 'cover_art'
        ? { ...relation, attributes: { ...relation.attributes, fileName: coverName(index) } }
        : relation,
    ),
  }));
  search.total = TITLES.length;
  await routeMangaDex(page, 'search', async (route) => {
    await until;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(search),
    });
  });
}

interface CoverRequests {
  readonly small: Set<string>;
  readonly large: Set<string>;
}

/** Answers both cover sizes and records which files were asked for, per size. */
async function serveCovers(
  page: Page,
  options: { shade?: number; until?: Promise<void>; largeStatus?: number } = {},
): Promise<CoverRequests> {
  const seen: CoverRequests = { small: new Set(), large: new Set() };
  await routeMangaDexImages(page, 'covers', async (route, target) => {
    const [, index = '0', size] = /poster-(\d)\.jpg\.(256|512)\.jpg$/.exec(target) ?? [];
    const large = size === '512';
    (large ? seen.large : seen.small).add(index);
    await options.until;
    if (large && options.largeStatus !== undefined) {
      return route.fulfill({ status: options.largeStatus, body: '' });
    }
    if (COVERS !== undefined && options.shade === undefined) {
      return route.fulfill({
        status: 200,
        contentType: 'image/jpeg',
        body: readFileSync(join(COVERS, `0${index}.${size ?? '256'}.jpg`)),
      });
    }
    const width = large ? 512 : 256;
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: grayscalePng(width, width * 1.5, options.shade ?? 0x60),
    });
  });
  return seen;
}

const hero = (page: Page) => page.getByTestId('discover-spotlight');
const slides = (page: Page) => page.locator('[data-poster-slide]');
const scroller = (page: Page) => hero(page).getByRole('list');
const bars = (page: Page) => hero(page).getByRole('button', { name: /^Show title/ });

async function openDiscover(page: Page): Promise<void> {
  await page.goto('/discover');
  await expect(hero(page)).toBeVisible({ timeout: 30_000 });
  await expect(slides(page).first().locator('img').first()).toBeVisible({ timeout: 30_000 });
  await waitForPingQuiet(page);
}

const pageWidths = (page: Page) =>
  page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    main: document.querySelector('main')!.scrollWidth,
  }));

const titleLines = (heading: Locator): Promise<number> =>
  heading.evaluate((element) =>
    Math.round(element.clientHeight / Number.parseFloat(getComputedStyle(element).lineHeight)),
  );

test('@webkit Given 390x844, Then the art is edge to edge and the title, its actions and the next section are on the first screen', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await page.setViewportSize(PHONE);
  await serveTitles(page);
  await serveCovers(page);
  await openDiscover(page);

  const fold = PHONE.height - NAV_HEIGHT;
  await expect(slides(page)).toHaveCount(5);
  const slide = slides(page).first();
  expect(await settledBox(slide)).toMatchObject({ x: 0, y: 0, width: PHONE.width, height: 600 });
  await expect(slide.locator('[data-poster-art="large"]')).toBeVisible();
  await shot(page, '390');

  const title = slide.getByRole('heading', { level: 2, name: TITLES[0]! });
  expect(await titleLines(title)).toBe(2);
  const read = await settledBox(slide.getByRole('button', { name: 'Read ch. 1' }));
  const save = await settledBox(slide.getByRole('button', { name: /^Save to library/ }));
  for (const control of [read, save]) {
    expect(Math.round(control.height)).toBe(48);
    expect(control.y + control.height).toBeLessThanOrEqual(fold);
  }
  // The next shelf peeks in: its heading and a good part of its covers.
  const cover = page.locator('[data-discover-section-rail] [data-manga-card]').first();
  expect(fold - (await settledBox(cover)).y).toBeGreaterThan(60);
  // The page's own title and the search button lie over the art, under the bars, clear of the text.
  const heading = await settledBox(page.getByRole('heading', { level: 1, name: 'Discover' }));
  const search = await settledBox(page.locator('[data-page-header] button'));
  expect(heading).toMatchObject({ x: 12, y: 20, height: 44 });
  expect(await settledBox(bars(page).first().locator('span'))).toMatchObject({ y: 8, height: 3 });
  expect(search).toMatchObject({ y: 20, width: 44, height: 44 });
  expect(search.x + search.width).toBe(PHONE.width - 12);
  expect((await settledBox(title)).y).toBeGreaterThan(heading.y + heading.height);

  await title
    .locator('xpath=ancestor::li')
    .getByRole('button', { name: TITLES[0]!, exact: true })
    .click();
  await expect(page).toHaveURL(/\/manga\//);
});

test('@webkit Given Spanish at 320, 360 and 390px, Then every slide is the same height and nothing widens the page', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await serveTitles(page);
  await serveCovers(page);
  await switchToSpanish(page);
  await waitForPingQuiet(page);
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 360, height: 640 },
    { width: 390, height: 664 },
  ]) {
    await page.setViewportSize(viewport);
    await openDiscover(page);
    const { width, height } = viewport;
    expect(await pageWidths(page)).toEqual({ page: width, main: width });
    const slide = slides(page).first();
    const frame = await settledBox(slide);
    expect(frame.height).toBeCloseTo(Math.max(384, height - 240), 0);
    const box = await settledBox(slide.getByRole('button', { name: 'Leer cap. 1' }));
    expect(box.y + box.height).toBeLessThanOrEqual(height - NAV_HEIGHT);
    const headingBox = await settledBox(slide.getByRole('heading', { level: 2 }));
    const plate = await settledBox(page.getByRole('heading', { level: 1 }));
    expect(headingBox.y).toBeGreaterThanOrEqual(plate.y + plate.height);
    await shot(page, `es-${width}`);
  }
});

test('Given a slow source and slower covers, When the titles and their art arrive, Then nothing moves', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let showCovers = (): void => {};
  let showTitles = (): void => {};
  await serveTitles(page, new Promise((resolve) => (showTitles = resolve)));
  await serveCovers(page, { until: new Promise((resolve) => (showCovers = resolve)) });
  await observeLayoutShift(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/discover');
  const skeleton = page.locator('[data-poster-hero-skeleton]').first();
  await expect(skeleton).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('button', { name: 'Source: MangaDex' })).toBeVisible({
    timeout: 40_000,
  });
  const frame = await settledBox(skeleton);
  const heading = page.getByRole('heading', { level: 1, name: 'Discover' });
  const headingBox = await settledBox(heading);
  await shot(page, 'skeleton-320');

  showTitles();
  await expect(slides(page).first().getByRole('heading', { level: 2 })).toHaveText(TITLES[0]!, {
    timeout: 40_000,
  });
  // The title never waits for its art.
  await expect(slides(page).first().locator('img')).toHaveCount(0);
  expect(await settledBox(hero(page))).toEqual(frame);

  showCovers();
  await expect(slides(page).first().locator('[data-poster-art="large"]')).toBeVisible({
    timeout: 30_000,
  });
  await waitForPingQuiet(page);
  expect(await settledBox(hero(page))).toEqual(frame);
  expect(await settledBox(heading)).toEqual(headingBox);
  expect(await readShifts(page)).toEqual([]);
});

test('Given five slides, Then only the visible one and the next load large art, over the small cover', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize(PHONE);
  await serveTitles(page);
  const requests = await serveCovers(page);
  await openDiscover(page);
  const art = (index: number, size: string) =>
    slides(page).nth(index).locator(`[data-poster-art="${size}"]`);
  await expect(art(0, 'large')).toBeVisible();
  await expect(art(1, 'large')).toBeAttached();
  await expect(art(0, 'small')).toBeAttached();
  await expect(art(2, 'small')).toHaveCount(0);
  expect([...requests.large].toSorted()).toEqual(['0', '1']);

  await bars(page).nth(1).click();
  await expect(bars(page).nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(art(2, 'large')).toBeAttached();
  expect([...requests.large].toSorted()).toEqual(['0', '1', '2']);

  // The two sizes keep separate places in the cache: a reload asks for neither again.
  requests.large.clear();
  requests.small.clear();
  await waitForPingQuiet(page);
  await page.reload();
  await expect(art(0, 'large')).toBeVisible({ timeout: 30_000 });
  expect([...requests.large, ...requests.small].filter((index) => index < '2')).toEqual([]);
});

test('Given a source that refuses the large size, Then the small cover stays with no error', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize(PHONE);
  await serveTitles(page);
  const requests = await serveCovers(page, { largeStatus: 404 });
  await openDiscover(page);
  await expect.poll(() => requests.large.size).toBeGreaterThan(0);
  await waitForPingQuiet(page);
  const slide = slides(page).first();
  await expect(slide.locator('[data-poster-art="small"]')).toBeVisible();
  await expect(slide.locator('[data-poster-art="large"]')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('@webkit Given a touch at the screen edge, Then the poster never takes it, and swipe, bars and Tab all move through the slides', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize(PHONE);
  await serveTitles(page);
  await serveCovers(page);
  await openDiscover(page);

  const inScroller = (x: number) =>
    scroller(page).evaluate(
      (list, left) =>
        [200, 400, 560].map((top) => list.contains(document.elementFromPoint(left, top))),
      x,
    );
  expect(await inScroller(2)).toEqual([false, false, false]);
  expect(await inScroller(14)).toEqual([false, false, false]);
  expect(await inScroller(60)).toEqual([true, true, true]);
  await expect(scroller(page)).toHaveCSS('overscroll-behavior-x', 'contain');

  // Bars: each a 44px target; with reduced motion the jump is instant.
  await expect(bars(page)).toHaveCount(5);
  const bar = await settledBox(bars(page).nth(2));
  expect(Math.round(Math.min(bar.width, bar.height))).toBeGreaterThanOrEqual(44);
  await bars(page).nth(2).click();
  expect(await scroller(page).evaluate((list) => list.scrollLeft)).toBe(PHONE.width * 2);
  await expect(bars(page).nth(2)).toHaveAttribute('aria-current', 'true');
  await expect(hero(page).locator('[aria-current]')).toHaveCount(1);

  // A swipe that lets go between two slides settles on one.
  await scroller(page).evaluate((list) => list.scrollBy({ left: 250 }));
  await expect
    .poll(() => scroller(page).evaluate((list) => list.scrollLeft / list.clientWidth))
    .toBe(3);
  await expect(bars(page).nth(3)).toHaveAttribute('aria-current', 'true');

  await slides(page).nth(4).getByRole('button', { name: 'Read ch. 1' }).focus();
  await expect(bars(page).nth(4)).toHaveAttribute('aria-current', 'true');
  expect((await settledBox(slides(page).nth(4))).x).toBe(0);
});

test('Given the heart, When it is pressed twice, Then it saves and removes the title without opening it', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize(PHONE);
  await serveTitles(page);
  await serveCovers(page);
  await openDiscover(page);
  const heart = slides(page)
    .first()
    .getByRole('button', { name: /^Save to library/ });
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await heart.click();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await waitForPingQuiet(page);
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'saved');
  await heart.click();
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await expect(page).toHaveURL(/\/discover/);
});

test('Given the connection drops, Then the note goes under the poster and the poster stays put', async ({
  page,
  context,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize(PHONE);
  await serveTitles(page);
  await serveCovers(page);
  await openDiscover(page);
  const before = await settledBox(hero(page));
  await context.setOffline(true);
  const note = page.getByTestId('discover-offline-note');
  await expect(note).toBeVisible({ timeout: 20_000 });
  expect(await settledBox(hero(page))).toEqual(before);
  expect((await settledBox(note)).y).toBeGreaterThanOrEqual(before.y + before.height);
  const chip = page.locator('[data-slot="connectivity-chip"]');
  const h1 = page.getByRole('heading', { level: 1, name: 'Discover' });
  await expect(chip).toBeVisible();
  expect(await worstContrast(page, chip)).toBeGreaterThanOrEqual(4.5);
  expect((await settledBox(h1)).height).toBeLessThanOrEqual(45);
  await shot(page, 'offline');
  await context.setOffline(false);
});

for (const [name, shade] of [
  ['white', 0xff],
  ['black', 0x00],
] as const) {
  test(`Given ${name} covers, Then the poster's text clears 4.5:1 and its box is the same in every theme, light and dark`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    test.setTimeout(420_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stubCapableHardware(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await serveTitles(page);
    await serveCovers(page, COVERS === undefined ? { shade } : {});
    for (const theme of THEMES) {
      for (const mode of ['Light', 'Dark'] as const) {
        await page.goto('/theme');
        const select = page.getByRole('button', { name: `Select ${theme} theme` });
        await expect(select).toBeVisible({ timeout: 30_000 });
        await select.click();
        await page
          .getByRole('radiogroup', { name: 'Color mode' })
          .getByRole('radio', { name: mode, exact: true })
          .click();
        await waitForPingQuiet(page);
        await openDiscover(page);
        const label = `${theme} ${mode}`;
        const slide = slides(page).first();
        for (const [part, text] of [
          ['label', slide.locator('p').first()],
          ['title', slide.getByRole('heading', { level: 2 })],
          ['page title', page.getByRole('heading', { level: 1 })],
          ['source', page.locator('[data-dock-pill] .truncate')],
        ] as const) {
          expect(await worstContrast(page, text), `${label}: ${part}`).toBeGreaterThanOrEqual(4.5);
        }
        expect((await settledBox(slide)).height, `${label}: height`).toBeCloseTo(384, 0);
        await page.setViewportSize(PHONE);
        await shot(page, `theme-${name}-${theme.replaceAll(/[^a-z]+/gi, '-')}-${mode}`);
        await page.setViewportSize({ width: 320, height: 568 });
      }
    }
  });
}

test('Given 600px and wider, Then the art stands on the right, the text on the left, and nothing moves as they load', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveTitles(page);
  await serveCovers(page);
  await observeLayoutShift(page);
  for (const viewport of [
    { width: 600, height: 900 },
    { width: 834, height: 1112 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await openDiscover(page);
    const main = await settledBox(page.locator('main'));
    const slide = slides(page).first();
    const frame = await settledBox(slide);
    expect(frame).toMatchObject({ x: main.x, y: 0, height: 480 });
    // To the page's own edge: a system scrollbar may stand after it.
    const right = main.x + (await page.locator('main').evaluate((element) => element.clientWidth));
    expect(frame.x + frame.width).toBe(right);
    const art = await settledBox(slide.locator('[data-poster-art="large"]'));
    expect(art.width).toBeCloseTo(frame.width * 0.8, 0);
    expect(art.x + art.width).toBeCloseTo(right, 0);
    const title = await settledBox(slide.getByRole('heading', { level: 2 }));
    // The mockup's text edge: 24px, and 48px from the desktop class, with the headings under it.
    const edge = main.x + (viewport.width >= 1100 ? 48 : 24);
    expect(title.width).toBeLessThanOrEqual(Math.min(620, frame.width * 0.56) + 1);
    expect(title.x).toBe(edge);
    const heading = page.locator('main').getByRole('heading', { level: 2, name: 'New chapters' });
    expect((await settledBox(heading)).x).toBe(edge);
    expect((await settledBox(page.getByRole('heading', { level: 1 }))).x).toBe(main.x + 12);
    await expect(slide.locator('[data-chapter-count]')).toBeVisible();
    const read = await settledBox(slide.getByRole('button', { name: 'Read ch. 1' }));
    expect(read.width).toBeLessThan(200);
    expect(Math.round(read.y + read.height)).toBe(480 - 36);
    expect(await pageWidths(page)).toEqual({ page: viewport.width, main: right - main.x });
    await shot(page, `wide-${viewport.width}`);
  }
  expect(await readShifts(page)).toEqual([]);
});

// The cover furthest from the page's own colour is the hard one, and a long title runs over the art.
for (const [width, mode, shade] of [
  [834, 'Light', 0x00],
  [834, 'Dark', 0xff],
  [1440, 'Light', 0x00],
  [1440, 'Dark', 0xff],
] as const) {
  test(`Given a long title at ${width}px in every ${mode} theme, Then the text over the art clears 4.5:1`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    test.setTimeout(420_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 1112 });
    await serveTitles(page);
    await serveCovers(page, { shade });
    const worst: Record<string, number> = {};
    const firstBar: Record<string, number> = {};
    const lastBar: Record<string, number> = {};
    for (const theme of THEMES) {
      await page.goto('/theme');
      await page.getByRole('button', { name: `Select ${theme} theme` }).click();
      await page
        .getByRole('radiogroup', { name: 'Color mode' })
        .getByRole('radio', { name: mode, exact: true })
        .click();
      await waitForPingQuiet(page);
      await openDiscover(page);
      const slide = slides(page).first();
      await expect(slide.locator('[data-poster-art="large"]')).toBeVisible();
      const title = slide.getByRole('heading', { level: 2 });
      expect(await titleLines(title)).toBe(2);
      const facts = slide.locator('[data-chapter-count]');
      await expect(facts).toBeVisible();
      const ratios: number[] = [];
      for (const text of [slide.locator('p').first(), title.locator('span'), facts]) {
        ratios.push(await worstContrast(page, text));
      }
      worst[theme] = Math.min(...ratios);
      const line = (index: number) => bars(page).nth(index).locator('span');
      firstBar[theme] = await lineContrast(page, line(0), line(1));
      // The last bar stands on the art itself.
      await bars(page).last().click();
      await expect(bars(page).last()).toHaveAttribute('aria-current', 'true');
      await shot(page, `bars-${width}-${theme.replaceAll(/[^a-z]+/gi, '-')}-${mode}`);
      lastBar[theme] = await lineContrast(page, line(4), line(3));
    }
    test.info().annotations.push({ type: 'contrast', description: JSON.stringify(worst) });
    expect(Math.min(...Object.values(worst)), JSON.stringify(worst)).toBeGreaterThanOrEqual(4.5);
    // The current position bar stands out from the others, on the page colour and on the art.
    for (const bar of [firstBar, lastBar]) {
      expect(Math.min(...Object.values(bar)), JSON.stringify(bar)).toBeGreaterThanOrEqual(3);
    }
  });
}

test('@webkit Given a long title at 834px, Then the blurred ground under it paints, light and dark, and reads over any cover', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 834, height: 1112 });
  await serveTitles(page);
  const art = { shade: 0x00 };
  await serveCovers(page, art);
  for (const [mode, shade] of [
    ['Light', 0x00],
    ['Dark', 0xff],
  ] as const) {
    art.shade = shade;
    await page.goto('/theme');
    await page
      .getByRole('radiogroup', { name: 'Color mode' })
      .getByRole('radio', { name: mode, exact: true })
      .click();
    await waitForPingQuiet(page);
    await openDiscover(page);
    // The second pass needs a cover the first did not keep: each has its own slide.
    const index = mode === 'Light' ? 0 : 3;
    await bars(page).nth(index).click();
    const slide = slides(page).nth(index);
    await expect(slide.locator('[data-poster-art="large"]')).toBeVisible();
    const title = slide.getByRole('heading', { level: 2 }).locator('span');
    const ratio = await worstContrast(page, title);
    expect(ratio, mode).toBeGreaterThanOrEqual(4.5);
    // Without the ground the same text fails, so it is the ground that carries it.
    const bare = await page.addStyleTag({
      content: '.poster-hero-text::before { display: none !important }',
    });
    expect(await worstContrast(page, title), `${mode}, no ground`).toBeLessThan(ratio);
    await bare.evaluate((style) => (style as HTMLStyleElement).remove());
    await shot(page, `ground-834-${mode}`);
  }
});

for (const [name, open, arrived] of [
  ['its title page', TITLE_BUTTON, /\/manga\//],
  ['"Read ch. 1"', 'Read ch. 1', /\/reader\//],
] as const) {
  test(`Given the poster's own chapter request got a 429, When ${name} is opened, Then the source is asked again and it loads`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.setViewportSize(PHONE);
    let refused = 0;
    await routeMangaDex(page, 'feed', async (route) => {
      if (refused > 0) return route.fallback();
      refused += 1;
      await route.fulfill({
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '5' },
        body: JSON.stringify({
          error: 'rate_limited',
          source: 'gateway_quota',
          scope: 'host_rate',
          retryAfterMs: 5_000,
          retryAfterSeconds: 5,
        }),
      });
    });
    await page.goto('/discover');
    await expect.poll(() => refused, { timeout: 40_000 }).toBe(1);
    await waitForPingQuiet(page);
    const slide = slides(page).first();
    await (
      open === TITLE_BUTTON
        ? slide.getByRole('heading', { level: 2 }).getByRole('button')
        : slide.getByRole('button', { name: open })
    ).click();
    await expect(page).toHaveURL(arrived, { timeout: 40_000 });
    if (open === TITLE_BUTTON) {
      await expect(page.getByRole('button', { name: /^Open Chapter 1\b/ })).toBeVisible({
        timeout: 40_000,
      });
    }
    await expect(page.getByText(/didn.t respond/)).toHaveCount(0);
  });
}

test('Given a title never opened, When "Read ch. 1" is pressed, Then the reader opens its first chapter and Back returns', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto('/discover');
  const slide = slides(page).filter({ hasText: 'Kuro no Shoukanshi' }).first();
  await slide.getByRole('button', { name: 'Read ch. 1' }).click();
  await expect(page).toHaveURL(/\/reader\//, { timeout: 40_000 });
  await page.goBack();
  await expect(page).toHaveURL(/\/discover/);
});

test('Given a source that gives no chapters, When "Read ch. 1" is pressed, Then the title page opens instead', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize(PHONE);
  await routeMangaDex(page, 'manga', (route, target) =>
    /\/manga\/[^/?]+(\/feed)?(\?|$)/.test(target)
      ? route.fulfill({ status: 500, body: '' })
      : route.fallback(),
  );
  await page.goto('/discover');
  await slides(page).first().getByRole('button', { name: 'Read ch. 1' }).click();
  await expect(page).toHaveURL(/\/manga\//, { timeout: 60_000 });
});

test('Given a short landscape phone (568x320), Then the primary hero action stays above the fold', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const viewport = { width: 568, height: 320 };
  await page.setViewportSize(viewport);
  await serveTitles(page);
  await serveCovers(page);
  await openDiscover(page);

  const fold = viewport.height - NAV_HEIGHT;
  const slide = slides(page).first();
  const read = await settledBox(slide.getByRole('button', { name: 'Read ch. 1' }));
  expect(read.y + read.height).toBeLessThanOrEqual(fold);
});
