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
import { observeLayoutShift, readShifts } from './loading-shift.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

// #771, Hero D: on a phone Discover opens with full-bleed covers that fade into the page.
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
const dots = (page: Page) => hero(page).getByRole('button', { name: /^Show title/ });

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
  const open = await settledBox(slide.getByRole('button', { name: 'Open' }));
  const save = await settledBox(slide.getByRole('button', { name: /^Save to library/ }));
  for (const control of [open, save]) {
    expect(Math.round(control.height)).toBeGreaterThanOrEqual(44);
    expect(control.y + control.height).toBeLessThanOrEqual(fold);
  }
  // The next shelf peeks in: its heading and a good part of its covers.
  const cover = page.locator('[data-discover-section-rail] [data-manga-card]').first();
  expect(fold - (await settledBox(cover)).y).toBeGreaterThan(60);
  // The page's own title and the source tabs stay above the art, and clear of the text.
  const heading = await settledBox(page.getByRole('heading', { level: 1, name: 'Discover' }));
  const tabs = await settledBox(page.getByRole('tablist', { name: 'Discover providers' }));
  expect(tabs.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  expect((await settledBox(title)).y).toBeGreaterThan(tabs.y + tabs.height);

  await title.locator('xpath=ancestor::li').getByRole('button', { name: 'Open' }).click();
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
    const open = slide.getByRole('button', { name: 'Abrir' });
    const box = await settledBox(open);
    expect(box.y + box.height).toBeLessThanOrEqual(height - NAV_HEIGHT);
    const headingBox = await settledBox(slide.getByRole('heading', { level: 2 }));
    const tabs = await settledBox(page.getByRole('tablist').first());
    expect(headingBox.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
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
  await expect(page.getByRole('tab', { name: 'MangaDex' })).toBeVisible({ timeout: 40_000 });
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

  await dots(page).nth(1).click();
  await expect(dots(page).nth(1)).toHaveAttribute('aria-current', 'true');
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

test('@webkit Given a touch at the screen edge, Then the poster never takes it, and swipe, dots and Tab all move through the slides', async ({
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

  // Dots: each a 44px target; with reduced motion the jump is instant.
  await expect(dots(page)).toHaveCount(5);
  const dot = await settledBox(dots(page).nth(2));
  expect(Math.round(Math.min(dot.width, dot.height))).toBeGreaterThanOrEqual(44);
  await dots(page).nth(2).click();
  expect(await scroller(page).evaluate((list) => list.scrollLeft)).toBe(PHONE.width * 2);
  await expect(dots(page).nth(2)).toHaveAttribute('aria-current', 'true');
  await expect(hero(page).locator('[aria-current]')).toHaveCount(1);

  // A swipe that lets go between two slides settles on one.
  await scroller(page).evaluate((list) => list.scrollBy({ left: 250 }));
  await expect
    .poll(() => scroller(page).evaluate((list) => list.scrollLeft / list.clientWidth))
    .toBe(3);
  await expect(dots(page).nth(3)).toHaveAttribute('aria-current', 'true');

  await slides(page).nth(4).getByRole('button', { name: 'Open' }).focus();
  await expect(dots(page).nth(4)).toHaveAttribute('aria-current', 'true');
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

/** The lowest contrast between `target`'s ink and any pixel actually painted behind it. */
async function worstContrast(page: Page, target: Locator): Promise<number> {
  const ink = await target.evaluate((element) => {
    // A colour transition the last measurement left running would read as half-transparent ink.
    for (const animation of element.getAnimations()) animation.finish();
    return getComputedStyle(element).color;
  });
  expect(ink).toMatch(/^rgb\(/);
  // The text's own box, not the padding or the rounded corners around it.
  const clip = await target.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const { x, y, width, height } = range.getBoundingClientRect();
    // A clamped title's range also covers the lines it hides.
    const end = Math.min(y + height, element.getBoundingClientRect().bottom);
    return { x, y, width, height: end - y };
  });
  const hide = await page.addStyleTag({
    content:
      'main * { color: transparent !important; transition: none !important } main svg { visibility: hidden }',
  });
  const image = (await page.screenshot({ clip, animations: 'disabled' })).toString('base64');
  await hide.evaluate((style) => (style as HTMLStyleElement).remove());
  return page.evaluate(
    async ({ source, color }) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${source}`;
      await picture.decode();
      const canvas = document.createElement('canvas');
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const luminance = (r: number, g: number, b: number) => {
        const [lr, lg, lb] = [r, g, b].map((value) => {
          const c = value / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
      };
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      const text = luminance(r!, g!, b!);
      context.drawImage(picture, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let worst = 21;
      for (let i = 0; i < data.length; i += 4) {
        const behind = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
        worst = Math.min(worst, (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05));
      }
      return worst;
    },
    { source: image, color: ink },
  );
}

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
          ['tab', page.getByRole('tab', { selected: true })],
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

test('Given 600px and wider, Then the Spotlight card stays as it was', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await serveTitles(page);
  const requests = await serveCovers(page);
  for (const viewport of [
    { width: 600, height: 900 },
    { width: 834, height: 1112 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/discover');
    await expect(hero(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-poster-hero]')).toHaveCount(0);
    const heading = await settledBox(page.getByRole('heading', { level: 1 }));
    expect((await settledBox(hero(page))).y).toBeGreaterThan(heading.y + heading.height);
    await expect(page.getByText('Browse trending, popular, latest')).toBeVisible();
    await expect(hero(page).getByRole('button', { name: 'Add to library' })).toBeVisible();
    await shot(page, `wide-${viewport.width}`);
  }
  expect(requests.large.size).toBe(0);
});
