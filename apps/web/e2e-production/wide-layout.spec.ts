import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import {
  MANGADEX_APP_MANGA_ID,
  clickContinue,
  fixturesDir,
  grayscalePng,
  openOnboarding,
  showReaderControls,
  signInOnLanding,
  test,
} from './helpers.js';
import { seedShelves } from './library-seed.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';
import { wideShot, widthUse, type WidthUse } from './wide-layout.js';

// #840, "B · Fluid": every screen fills a wide window, and its lines of text stay readable.
test.describe.configure({
  timeout: process.env.WIDE_LAYOUT_WIDTHS === undefined ? 240_000 : 1_500_000,
});

const COVERS = process.env.WIDE_LAYOUT_COVERS_DIR;
/** One screen by name, to look at it alone. */
const ONLY = process.env.WIDE_LAYOUT_ONLY?.split(',');
const WIDTHS = (process.env.WIDE_LAYOUT_WIDTHS ?? '1920').split(',').map(Number);
const HEIGHTS: Readonly<Record<number, number>> = { 390: 844, 834: 1112, 1280: 800, 1440: 900 };
const viewport = (width: number) => ({
  width,
  height: HEIGHTS[width] ?? (width > 2000 ? 1440 : 1080),
});

const NAMES = [
  'The Clockwork Academy’s Laziest Wizard: A Disgraced Noble Became a Teacher',
  'Hanabi Protocol',
  'Tanuki Night Shift',
  'Static Bloom',
  'Donaudampfschifffahrtsgesellschaftskapitän',
  'Salt & Steel',
  'Cloudtop Garden',
  'Velvet Signal',
  'Glasswing Academy',
  'Moth Parade',
  'The Last Lighthouse Keeper',
  'Paper Tigers',
  'Orbit Café',
  'A Map of Quiet Rivers',
  'Nine Tailed Notary',
  'Winter Arcade',
] as const;
const uuid = (index: number) => `e2e0${String(index).padStart(4, '0')}-0000-4000-8000-000000000000`;

/** Twenty titles for every list, chapters for the first nine and a picture for every cover. */
async function serve(page: Page): Promise<void> {
  const base = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
    data: { attributes: object }[];
  };
  const data = Array.from({ length: 20 }, (_, index) => ({
    ...base.data[0]!,
    id: uuid(index),
    attributes: {
      ...base.data[0]!.attributes,
      altTitles: [],
      status: 'completed',
      title: { en: NAMES[index % NAMES.length] },
    },
  }));
  await routeMangaDex(page, 'search', (route, target) => {
    const url = new URL(target);
    const limit = Number(url.searchParams.get('limit') ?? 20);
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const body = {
      ...base,
      data: data.slice(offset, offset + limit),
      total: data.length,
      limit,
      offset,
    };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await routeMangaDex(page, 'news', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        data: Array.from({ length: 9 }, (_, index) => ({
          attributes: { chapter: String(31 + index * 7) },
          relationships: [{ type: 'manga', id: uuid(index) }],
        })),
      }),
    }),
  );
  await serveCovers(page);
}

/** The library seed serves its own grey covers, so this runs again after it. */
async function serveCovers(page: Page): Promise<void> {
  let next = 0;
  const seen = new Map<string, number>();
  const pick = (target: string): Buffer => {
    if (!seen.has(target)) seen.set(target, next++);
    const index = seen.get(target)! % 16;
    return COVERS === undefined
      ? grayscalePng(64, 96, 0x40 + index * 8)
      : readFileSync(join(COVERS, `${index}.jpg`));
  };
  const contentType = COVERS === undefined ? 'image/png' : 'image/jpeg';
  await routeMangaDexImages(page, 'covers', (route, target) =>
    route.fulfill({ contentType, body: pick(target) }),
  );
}

interface Screen {
  readonly name: string;
  readonly path: string;
  /** What is on the page once it has loaded. */
  readonly ready: string;
}

/** Every address of the app that opens inside the shell. */
const SCREENS: readonly Screen[] = [
  {
    name: 'discover',
    path: '/discover',
    ready: '[aria-labelledby="discover-section-finished"] [data-manga-card]',
  },
  {
    name: 'discover-section',
    path: '/discover?provider=mangadex&section=popular',
    ready: '[data-manga-card]',
  },
  { name: 'library', path: '/library', ready: '[data-library-card]' },
  { name: 'library-list', path: '/library?layout=list', ready: '[data-library-card]' },
  { name: 'library-compact', path: '/library?layout=compact', ready: '[data-library-card]' },
  { name: 'library-no-results', path: '/library?q=zzzz', ready: 'main svg' },
  { name: 'library-updates', path: '/library/updates', ready: 'main h1' },
  { name: 'library-activity', path: '/library/activity', ready: 'main h1' },
  { name: 'title', path: `/manga/${MANGADEX_APP_MANGA_ID}`, ready: 'main h1' },
  { name: 'title-missing', path: '/manga/not-a-real-id', ready: 'main h1, main h2' },
  { name: 'search-empty', path: '/search', ready: 'main h1' },
  { name: 'search-results', path: '/search?q=quiet', ready: '[data-manga-card]' },
  { name: 'extensions', path: '/extensions', ready: 'main h1' },
  { name: 'extensions-detail', path: '/extensions/mangadex', ready: 'main h1' },
  { name: 'extensions-missing', path: '/extensions/not-a-real-id', ready: 'main h1, main h2' },
  { name: 'settings', path: '/settings', ready: 'main h2' },
  { name: 'settings-app', path: '/settings/app', ready: '#content-languages-label' },
  { name: 'settings-reader', path: '/settings/reader', ready: 'main h2' },
  { name: 'settings-shelves', path: '/settings/shelves', ready: 'main h1' },
  { name: 'settings-updates', path: '/settings/updates', ready: 'main h1' },
  { name: 'theme', path: '/theme', ready: 'main h2' },
  { name: 'theme-editor', path: '/advanced/theme', ready: 'main h2, main h1' },
  { name: 'storage', path: '/storage', ready: 'main h2' },
  { name: 'backup', path: '/backup', ready: 'main h2' },
  { name: 'advanced', path: '/advanced', ready: 'main h1' },
  { name: 'diagnostics', path: '/advanced/diagnostics', ready: 'main h2' },
  { name: 'migration', path: '/advanced/migration', ready: 'main h1' },
  { name: 'invites', path: '/advanced/invites', ready: 'main h1, main h2' },
  { name: 'design-system', path: '/design-system', ready: 'main h1' },
  { name: 'not-found', path: '/this/does/not/exist', ready: 'main h1' },
];

/** The page gutter (two of them in the settings split view) and a card's own shadow. */
const GUTTER = 72;
/** Pages with the art on the left and a few words on the right: the words need not reach the edge. */
const SPLIT = new Set([
  'library-updates',
  'settings-shelves',
  'not-found',
  'library-empty',
  'invite-expired',
  'landing',
  'sign-in',
]);
const LINE = 120;

function expectWide(use: WidthUse, screen: string, width: number): void {
  const name = `${screen} at ${width}`;
  if (process.env.WIDE_LAYOUT_REPORT === '1') {
    console.log(JSON.stringify({ name, ...use }));
    return;
  }
  const blank = SPLIT.has(screen) ? width * 0.3 : GUTTER;
  expect.soft(use.spill, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
  expect.soft(use.blankRight, `${name} leaves its right side blank`).toBeLessThanOrEqual(blank);
  expect.soft(use.longestLine, `${name} has a line too long to read`).toBeLessThanOrEqual(LINE);
}

test('Given a wide window, Then every screen in the shell fills it and keeps its lines readable', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedShelves(page, { titles: 40, reading: 1, names: NAMES });
  await serve(page);
  for (const width of WIDTHS) {
    await page.setViewportSize(viewport(width));
    for (const screen of SCREENS.filter(({ name }) => ONLY?.includes(name) ?? true)) {
      await test.step(`${screen.name} at ${width}`, async () => {
        await page.goto(screen.path);
        await expect
          .soft(page.locator(screen.ready).filter({ visible: true }).first())
          .toBeVisible({ timeout: 20_000 });
        await expect
          .soft(page.locator('main [aria-busy="true"]'))
          .toHaveCount(0, { timeout: 20_000 });
        await page.waitForTimeout(400);
        expectWide(await widthUse(page), screen.name, width);
        await wideShot(page, screen.name);
      });
    }
  }
});

test('Given a wide window, Then sign-in, setup and the reader fill it too', async ({
  page,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serve(page);
  for (const width of WIDTHS) {
    await page.setViewportSize(viewport(width));
    for (const [name, path] of [
      ['landing', '/'],
      ['sign-in', '/?signIn=true'],
      ['invite-expired', '/?invite=expired'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({
        timeout: 30_000,
      });
      await page.waitForTimeout(400);
      expectWide(await widthUse(page), name, width);
      await wideShot(page, name);
    }
  }
  await signInOnLanding(page);
  await openOnboarding(page);
  for (let step = 1; step <= 6; step += 1) {
    for (const width of WIDTHS) {
      await page.setViewportSize(viewport(width));
      await page.waitForTimeout(400);
      expectWide(await widthUse(page), `onboarding-${step}`, width);
      await wideShot(page, `onboarding-${step}`);
    }
    if (step < 6) await clickContinue(page);
  }
  await page.getByRole('button', { name: 'Open Library' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  for (const width of WIDTHS) {
    await page.setViewportSize(viewport(width));
    await page.waitForTimeout(400);
    expectWide(await widthUse(page), 'library-empty', width);
    await wideShot(page, 'library-empty');
  }
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page
    .getByRole('button', { name: /^(Start reading|Read)/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/reader\//, { timeout: 30_000 });
  await showReaderControls(page);
  for (const width of WIDTHS) {
    await page.setViewportSize(viewport(width));
    await wideShot(page, 'reader');
  }
});
