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

// #840, "B · Fluid": every screen fills a wide window up to the content cap, stays centred past it, and
// its lines of text stay readable.
test.describe.configure({
  timeout: process.env.WIDE_LAYOUT_WIDTHS === undefined ? 720_000 : 1_500_000,
});

// A locator that never comes fails its own step, not the whole test's time.
test.use({ actionTimeout: 20_000 });

const COVERS = process.env.WIDE_LAYOUT_COVERS_DIR;
/** One screen by name, to look at it alone. */
const ONLY = process.env.WIDE_LAYOUT_ONLY?.split(',');
const WIDTHS = (process.env.WIDE_LAYOUT_WIDTHS ?? '1920,2560,3840').split(',').map(Number);
const HEIGHTS: Readonly<Record<number, number>> = { 390: 844, 834: 1112, 1280: 800, 1440: 900 };
const viewport = (width: number) => ({
  width,
  height: HEIGHTS[width] ?? (width > 3000 ? 2160 : width > 2000 ? 1440 : 1080),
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
/** Enough for the title page's list to be windowed. */
const CHAPTERS = 60;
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
  const feed = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8')) as {
    data: { attributes: object }[];
  };
  const chapters = Array.from({ length: CHAPTERS }, (_, index) => ({
    ...feed.data[0]!,
    id: `c4a9${String(index).padStart(4, '0')}-0000-4000-8000-000000000000`,
    attributes: {
      ...feed.data[0]!.attributes,
      chapter: String(CHAPTERS - index),
      title: '',
      publishAt: new Date(Date.UTC(2026, 10, 30) - index * 7 * 86_400_000).toISOString(),
    },
  }));
  await routeMangaDex(page, 'feed', (route, target) => {
    const { searchParams } = new URL(target);
    const limit = Number(searchParams.get('limit') ?? 100);
    const offset = Number(searchParams.get('offset') ?? 0);
    const data = chapters.slice(offset, offset + limit);
    return route.fulfill({ json: { ...feed, data, total: CHAPTERS, limit, offset } });
  });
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
  /** A tab to open first. */
  readonly tab?: string;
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

/** Looked at without a seeded library, whose copy of the title has no chapters. */
const TITLE_SCREENS: readonly Screen[] = [
  { name: 'title', ready: 'ol[aria-label="Chapters"] li' },
  { name: 'title-about', ready: 'main h1', tab: 'About' },
  { name: 'title-sources', ready: 'main h1', tab: 'Sources' },
  { name: 'title-related', ready: 'main h1', tab: 'Related' },
].map((screen) => ({ ...screen, path: `/manga/${MANGADEX_APP_MANGA_ID}` }));

/** The page gutter (two of them in the settings split view) and a card's own shadow. */
const GUTTER = 72;
/** Pages with the art on the left and a few words on the right: the words need not reach the edge. */
const SPLIT = new Set(['not-found', 'library-empty', 'invite', 'landing', 'sign-in']);
const LINE = 120;
/**
 * A page that is one short message in its middle (or the store without a catalogue, which shows
 * only the bundled source row plus a compact status message; the populated store is proved in
 * `store.spec.ts`): it fills nothing.
 */
const MESSAGE = new Set(['title-missing', 'extensions', 'extensions-missing']);
/** `--container-page`: the widest a page's content gets. */
const CAP = 2400;
/** `--container-compact`: a page with too little on it for columns stays this narrow. */
const COMPACT = 704;
const ONE_COLUMN = new Set([
  'advanced',
  'library-updates',
  'library-activity',
  'settings-shelves',
  'settings-updates',
  'invites',
]);
/** `--container-pair`: two columns of 800px and the gap between them. */
const PAIR = 1624;
const TWO_COLUMNS = new Set(['backup', 'migration', 'theme', 'theme-editor']);
/** The widest a row, a card or a message gets, so its two ends are read together. */
const ROW = 800;
/** Posters, cards with a cover, a source's whole summary and the component samples: not rows to read across. */
const WIDE_CARDS = new Set([
  'discover',
  'library',
  'library-list',
  'library-compact',
  'extensions',
  'design-system',
]);

function expectWide(use: WidthUse, screen: string, width: number): void {
  const name = `${screen} at ${width}`;
  if (process.env.WIDE_LAYOUT_REPORT === '1') {
    console.log(JSON.stringify({ name, ...use }));
    return;
  }
  const cap = screen.startsWith('onboarding') ? PAIR : CAP;
  const beside = Math.max(0, (use.room - cap) / 2);
  const blank =
    beside + (SPLIT.has(screen) ? Math.min(width, cap) * (width < 1280 ? 0.3 : 0.13) : GUTTER);
  expect.soft(use.spill, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
  if (!WIDE_CARDS.has(screen) && !SPLIT.has(screen)) {
    expect.soft(use.widestRow, `${name} stretches a row`).toBeLessThanOrEqual(ROW);
  }
  const limit = ONE_COLUMN.has(screen) ? COMPACT : TWO_COLUMNS.has(screen) ? PAIR : undefined;
  if (limit !== undefined) {
    expect.soft(use.column, `${name} is wider than its columns`).toBeLessThanOrEqual(limit + 1);
  }
  // A page with one or two columns keeps every other page's start edge and leaves the rest blank.
  const stops = limit !== undefined && use.column! >= limit - 1;
  if (!stops && !MESSAGE.has(screen)) {
    expect.soft(use.blankRight, `${name} leaves its right side blank`).toBeLessThanOrEqual(blank);
  }
  for (const { left, right } of use.frames) {
    if (stops) {
      const start = Math.max(32, beside);
      expect.soft(Math.abs(left - start), `${name} starts elsewhere`).toBeLessThanOrEqual(2);
      continue;
    }
    expect.soft(Math.abs(left - right), `${name} is off centre`).toBeLessThanOrEqual(2);
    const content = use.room - left - right;
    expect.soft(content, `${name} is wider than the cap`).toBeLessThanOrEqual(cap + 1);
    // A status page keeps its own 16px inside the cap; the landing has a wider gutter until 2800px.
    if (beside > 200) expect.soft(content, `${name} stops early`).toBeGreaterThanOrEqual(cap - 33);
  }
  if (beside > GUTTER && !screen.startsWith('reader')) {
    expect.soft(use.frames.length, `${name} has no page frame`).toBeGreaterThan(0);
  }
  expect.soft(use.longestLine, `${name} has a line too long to read`).toBeLessThanOrEqual(LINE);
}

/** The widest empty stretch between a chapter's text and its buttons, and the rows in one line. */
function chapterRows(page: Page): Promise<{ gap: number; perLine: number }> {
  return page.locator('ol[aria-label="Chapters"]').evaluate((list) => {
    const rows = [...list.querySelectorAll('li')];
    const gaps = rows.map((row) => {
      const [open, ...others] = [...row.querySelectorAll('button')].filter(
        (button) => getComputedStyle(button).opacity !== '0',
      );
      const range = document.createRange();
      range.selectNodeContents(open!);
      const text = Math.max(
        ...[...range.getClientRects()].filter(({ width }) => width > 1).map(({ right }) => right),
      );
      const next = Math.min(...others.map((button) => button.getBoundingClientRect().left));
      return next - text;
    });
    const tops = rows.map((row) => Math.round(row.getBoundingClientRect().top));
    return { gap: Math.max(...gaps), perLine: tops.filter((top) => top === tops[0]).length };
  });
}

async function visit(page: Page, screen: Screen, width: number): Promise<void> {
  await test.step(`${screen.name} at ${width}`, async () => {
    await page.goto(screen.path);
    await expect
      .soft(page.locator(screen.ready).filter({ visible: true }).first())
      .toBeVisible({ timeout: 20_000 });
    await expect.soft(page.locator('main [aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
    if (screen.tab !== undefined) await page.getByRole('tab', { name: screen.tab }).click();
    await page.waitForTimeout(400);
    expectWide(await widthUse(page), screen.name, width);
    if (screen.name === 'title' && width >= 1280) {
      const { gap, perLine } = await chapterRows(page);
      expect.soft(perLine, `chapters side by side at ${width}`).toBeGreaterThanOrEqual(2);
      expect.soft(gap, `blank inside a chapter row at ${width}`).toBeLessThanOrEqual(460);
    }
    await wideShot(page, screen.name);
  });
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
      await visit(page, screen, width);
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
      ['invite', '/invite'],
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
  for (const width of WIDTHS) {
    await page.setViewportSize(viewport(width));
    for (const screen of TITLE_SCREENS) await visit(page, screen, width);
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

test('Given the longest genre names, Then no tile breaks one in the middle of a word', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await serve(page);
  for (const [option, code] of [
    ['German', 'de'],
    ['French', 'fr'],
  ] as const) {
    await page.goto('/settings/app');
    await page.locator('#app-locale, [role="combobox"]').first().click();
    await page
      .getByRole('option')
      .filter({
        hasText: new RegExp(`${option}|${code === 'de' ? 'Deutsch|Französisch' : 'Französisch'}`),
      })
      .first()
      .click();
    await expect(page.locator('html')).toHaveAttribute('lang', code);
    await page.goto('/discover');
    const tiles = page.getByTestId('discover-genres').getByRole('button');
    await expect(tiles.first()).toBeVisible({ timeout: 30_000 });
    for (const width of [390, 834, 1100, 1265, 1280, 1440, 1700, 1920, 2360, 2560, 2760, 3200]) {
      await page.setViewportSize(viewport(width));
      const broken = await tiles.evaluateAll((buttons) =>
        buttons.flatMap((button) => {
          const style = getComputedStyle(button);
          const room =
            button.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          if (room <= 0) return [];
          const pen = document.createElement('canvas').getContext('2d')!;
          pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          return (button.textContent ?? '')
            .split(/[\s-]+/)
            .filter((word) => pen.measureText(word).width > room);
        }),
      );
      expect.soft(broken, `${code} at ${width}`).toEqual([]);
    }
  }
});

test('Given a library that is still loading, When it arrives, Then its titles stay where their placeholders were', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedShelves(page, { titles: 40, reading: 1, names: NAMES });
  await serve(page);
  // The placeholder is there for a moment only, so its last place is noted in the page itself.
  await page.addInitScript(() => {
    const note = () => {
      const top = document
        .querySelector('[data-library-loading-titles]')
        ?.getBoundingClientRect().top;
      if (top !== undefined) (window as { placeholderTop?: number }).placeholderTop = top;
    };
    new MutationObserver(note).observe(document, { childList: true, subtree: true });
  });
  // 1265: a 1280 window whose scrollbar takes room.
  for (const width of [1265, 1280, 1440, 1920, 2560, 3840]) {
    await page.setViewportSize(viewport(width));
    await page.goto('/library');
    const titles = page.getByRole('region', { name: 'Library titles' });
    await expect(titles.locator('[data-library-card]').first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(400);
    const before = await page.evaluate(
      () => (window as { placeholderTop?: number }).placeholderTop,
    );
    expect(before, `a placeholder at ${width}`).toBeDefined();
    const shift = Math.abs((await titles.boundingBox())!.y - before!);
    expect.soft(shift, `shift at ${width}`).toBeLessThanOrEqual(2);
  }
});
