import { devices, expect, type Locator, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, test, waitForPingQuiet } from './helpers.js';
import { holdLocalDatabase, observeLayoutShift, readShifts, sumShifts } from './loading-shift.js';

test.describe.configure({ timeout: 180_000 });

/** A page may move by less than this once its data arrives (CLS units). */
const CLS_BUDGET = 0.02;
/** The library's rows sit under data-dependent shelves; the Web Vitals "good" bound applies. */
const LIBRARY_CLS_BUDGET = 0.1;
/** Static chrome must not move at all once its data arrives, within sub-pixel rounding. */
const SHELL_TOLERANCE_PX = 1;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The element's box once it has stopped moving. The route's enter transition slides the page in
 * for a moment; a box read mid-slide would blame the loading state for the animation.
 */
async function boxOf(locator: Locator): Promise<Box> {
  let previous: Box | null = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const box = await locator.boundingBox();
    if (box === null) throw new Error('element has no box');
    if (
      previous !== null &&
      previous.x === box.x &&
      previous.y === box.y &&
      previous.width === box.width &&
      previous.height === box.height
    ) {
      return box;
    }
    previous = box;
    await locator.page().waitForTimeout(100);
  }
  throw new Error('element never stopped moving');
}

/** Saves a frame when LOADING_SHOT_DIR is set; the suite itself does not depend on the files. */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.LOADING_SHOT_DIR;
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png` });
}

/** Puts the fixture title in the library, so the loaded page has one row of data to land. */
async function seedLibrary(page: Page): Promise<void> {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByRole('button', { name: 'Remove from library' })).toBeVisible();
  await waitForPingQuiet(page);
}

test('Given the local database is slow, When /library loads, Then the page chrome shows at once and only the rows wait, without moving', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedLibrary(page);

  await observeLayoutShift(page);
  const gate = await holdLocalDatabase(page);
  await page.goto('/library', { waitUntil: 'domcontentloaded' });

  // --- Loading frame: the database has not opened, so nothing has been read yet.
  const title = page.getByRole('heading', { level: 1, name: 'Library' });
  const filters = page.getByRole('button', { name: /^Filters/ });
  const updates = page.getByRole('region', { name: 'Library updates' });
  const continueHeading = page.getByRole('heading', { level: 2, name: 'Continue reading' });
  const selectTitles = page.getByRole('button', { name: 'Select titles' });
  await expect(title).toBeVisible();
  await expect(filters).toBeVisible();
  await expect(updates).toBeVisible();
  await expect(continueHeading).toBeVisible();
  await expect(selectTitles).toBeDisabled();
  await expect(page.locator('[data-library-card]')).toHaveCount(0);
  await expect(page.getByText('0 titles')).toHaveCount(0);
  await expect(page.getByText('Browse providers')).toHaveCount(0);

  const shell = {
    title: await boxOf(title),
    filters: await boxOf(filters),
    updates: await boxOf(updates),
    continueHeading: await boxOf(continueHeading),
  };
  // Two full rows are rendered; the cells beyond the columns at this width are display:none.
  const placeholderCovers = page.locator('[data-library-loading] .aspect-3\\/4:visible');
  const placeholderFirst = await boxOf(placeholderCovers.first());
  const placeholderSecond = await boxOf(placeholderCovers.nth(1));
  const placeholderCount = await placeholderCovers.count();
  await shot(page, 'library.loading');

  // --- Loaded frame.
  gate.release();
  const card = page.locator('[data-library-card]').first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('1 title')).toBeVisible();
  await expect(page.locator('[data-library-loading]')).toHaveCount(0);
  await page.waitForTimeout(1_000);
  await shot(page, 'library.loaded');

  await expect(selectTitles).toBeEnabled();

  // The chrome stayed where it was drawn.
  const after = {
    title: await boxOf(title),
    filters: await boxOf(filters),
    updates: await boxOf(updates),
    continueHeading: await boxOf(continueHeading),
  };
  // Everything down to the first shelf heading is static chrome. What sits under the shelves
  // moves with the shelves' own length, which only the data knows (see the report).
  for (const key of ['title', 'filters', 'updates', 'continueHeading'] as const) {
    expect(Math.abs(after[key].y - shell[key].y), `${key} top`).toBeLessThanOrEqual(
      SHELL_TOLERANCE_PX,
    );
    expect(Math.abs(after[key].x - shell[key].x), `${key} left`).toBeLessThanOrEqual(
      SHELL_TOLERANCE_PX,
    );
    expect(Math.abs(after[key].height - shell[key].height), `${key} height`).toBeLessThanOrEqual(
      SHELL_TOLERANCE_PX,
    );
  }

  // The placeholder row sits in the columns the cards use, at the same 3:4 ratio.
  const loadedCard = await boxOf(card.locator('button').first());
  expect(placeholderCount).toBe(8);
  expect(Math.abs(loadedCard.x - placeholderFirst.x)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);
  expect(Math.abs(loadedCard.width - placeholderFirst.width)).toBeLessThanOrEqual(
    SHELL_TOLERANCE_PX,
  );
  expect(Math.abs(loadedCard.height - placeholderFirst.height)).toBeLessThanOrEqual(
    SHELL_TOLERANCE_PX,
  );
  // Column pitch is card width plus the 16px gap, so every placeholder column lines up too.
  expect(
    Math.abs(placeholderSecond.x - placeholderFirst.x - (loadedCard.width + 16)),
  ).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);

  // Whole-page shift between the first paint and settle. The shelves under the toolbar are
  // data-dependent (this fixture has an empty "Continue reading", a one-row "Recently updated"),
  // so the rows below them can move; "good" CLS is the budget there, 0.02 for the static pages.
  const shifts = await readShifts(page);
  test.info().annotations.push({ type: 'library-cls', description: String(sumShifts(shifts)) });
  expect(sumShifts(shifts), JSON.stringify(shifts)).toBeLessThanOrEqual(LIBRARY_CLS_BUDGET);

  await gate.dispose();
});

interface ShellRoute {
  readonly path: string;
  readonly heading: string;
  readonly section: string;
}

const SHELL_ROUTES: readonly ShellRoute[] = [
  { path: '/settings/app', heading: 'App settings', section: 'App settings' },
  { path: '/settings/reader', heading: 'Reader settings', section: 'Reader settings' },
  { path: '/backup', heading: 'Backup & Restore', section: 'Backup and restore' },
  { path: '/storage', heading: 'Storage', section: 'Storage' },
  { path: '/advanced/diagnostics', heading: 'Diagnostics', section: 'Diagnostics' },
  { path: '/advanced/migration', heading: 'Migration', section: 'Migration' },
];

for (const route of SHELL_ROUTES) {
  test(`Given the local database is slow, When ${route.path} loads, Then its header shows at once and neither the header nor the first section moves`, async ({
    page,
    localQuickOnboarding,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await observeLayoutShift(page);
    const gate = await holdLocalDatabase(page);
    await page.goto(route.path, { waitUntil: 'domcontentloaded' });

    const heading = page.getByRole('heading', { level: 1, name: route.heading });
    await expect(heading).toBeVisible();
    // The first card under the header: a placeholder now, the real section after.
    const firstCard = page.locator(`section[aria-label="${route.section}"] .rounded-box`).first();
    await expect(page.locator('main .animate-pulse').first()).toBeVisible();
    const header = await boxOf(heading);
    const first = await boxOf(firstCard);
    await shot(page, `${route.path.replaceAll('/', '_')}.loading`);

    gate.release();
    await expect(page.locator('main .animate-pulse')).toHaveCount(0, { timeout: 30_000 });
    await page.waitForTimeout(500);
    await shot(page, `${route.path.replaceAll('/', '_')}.loaded`);

    const headerAfter = await boxOf(heading);
    const firstAfter = await boxOf(firstCard);
    expect(Math.abs(headerAfter.y - header.y)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);
    expect(Math.abs(headerAfter.x - header.x)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);
    // The first section starts where its placeholder started, and is as wide.
    expect(Math.abs(firstAfter.y - first.y)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);
    expect(Math.abs(firstAfter.x - first.x)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);
    expect(Math.abs(firstAfter.width - first.width)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);

    expect(sumShifts(await readShifts(page))).toBeLessThanOrEqual(CLS_BUDGET);
    await gate.dispose();
  });
}

test('Given a route chunk is slow, When the router shows its pending component, Then the shell stays and no card grid is painted for the page that has not loaded', async ({
  page,
  localQuickOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/discover');
  await expect(page.getByRole('heading', { level: 1, name: 'Discover' })).toBeVisible();

  // Hold the library's code, not its data: the router can only show its pending component.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/assets/library-*.js', async (route) => {
    await held;
    await route.continue();
  });

  await page.getByRole('link', { name: 'Library' }).click();
  // Past the router's pending threshold, so the pending component is on screen.
  await page.waitForTimeout(1_600);
  await shot(page, 'route-pending');

  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  // The pending region has no box of its own (it is empty on purpose), so it is attached, not visible.
  await expect(page.getByRole('status', { name: 'Loading page' })).toBeAttached();
  // A library-shaped card grid here would be wrong for every route that is not the library.
  // (Suspense keeps the outgoing page in the DOM with display:none, so only visible nodes count.)
  await expect(page.locator('main .animate-pulse:visible')).toHaveCount(0);
  await expect(page.locator('main .aspect-3\\/4:visible')).toHaveCount(0);

  release();
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('status', { name: 'Loading page' })).toHaveCount(0);
});

/*
 * Mobile navigation paint (owner report: "pages flash fully black for a few ms").
 *
 * A requestAnimationFrame sampler records, for every frame the page is about to paint, the URL,
 * the visible level-1 heading, the route outlet's effective opacity, visibility and painted
 * content, and the canvas colours. The tour then reads the frames of each navigation and fails on
 * any frame that would paint black or blank (an outlet with no painted content, hidden, or faded
 * below the enter-from opacity), the previous page under the next URL, or a canvas colour that
 * differs from the settled one.
 */

/** The route enter starts from this opacity; nothing on screen may ever be fainter. */
const ENTER_FROM_OPACITY = 0.85;
/**
 * The router writes the URL before it resolves the next page, so the page being left stays on
 * screen, intact, for the frames the load takes (one on a preloaded tab, two on the detail page
 * with its loader). Those frames repeat pixels already painted; anything longer is a stale page.
 */
const PREVIOUS_PAGE_FRAMES = 2;

interface Frame {
  readonly t: number;
  readonly path: string;
  readonly heading: string | null;
  readonly outlet: boolean;
  /** Product of the opacities from the outlet up to the root. */
  readonly opacity: number;
  readonly visibility: string;
  readonly transform: string;
  /** Characters of rendered text inside the outlet (0 = nothing painted). */
  readonly text: number;
  /** Images, canvases and icons inside the outlet: the reader paints pages, not text. */
  readonly media: number;
  readonly pending: boolean;
  readonly canvas: string;
  /** The outlet's markup on a frame with nothing painted in it, for the failure report. */
  readonly dom: string;
}

const FRAME_SAMPLER = `
(() => {
  const w = window;
  w.__frames = [];
  const outletOf = () =>
    document.querySelector('[data-route-outlet]') ||
    document.querySelector('#main-content > div:last-child') ||
    document.querySelector('main > div > div:last-child');
  const sample = () => {
    if (document.body) {
      const outlet = outletOf();
      let opacity = 1;
      for (let el = outlet; el && el.nodeType === 1; el = el.parentElement) {
        opacity *= Number(getComputedStyle(el).opacity);
      }
      const h1 = Array.from(document.querySelectorAll('main h1')).find((el) => el.getClientRects().length > 0);
      const html = getComputedStyle(document.documentElement).backgroundColor;
      const body = getComputedStyle(document.body).backgroundColor;
      w.__frames.push({
        t: Math.round(performance.now()),
        path: location.pathname,
        heading: h1 ? h1.textContent.trim() : null,
        outlet: !!outlet,
        opacity: Math.round(opacity * 1000) / 1000,
        visibility: outlet ? getComputedStyle(outlet).visibility : 'none',
        transform: outlet ? getComputedStyle(outlet).transform : 'none',
        text: outlet ? outlet.innerText.trim().length : 0,
        media: outlet ? outlet.querySelectorAll('img, canvas, svg').length : 0,
        pending: !!document.querySelector('output[aria-label="Loading page"]'),
        canvas: html + ' | ' + body,
        dom: outlet && outlet.innerText.trim().length === 0 ? outlet.innerHTML.slice(0, 600) : '',
      });
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
})();
`;

async function startFrames(page: Page): Promise<void> {
  await page.addInitScript(FRAME_SAMPLER);
}

async function takeFrames(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __frames: Frame[] };
    const frames = w.__frames;
    w.__frames = [];
    return frames;
  });
}

/**
 * Every problem frame of one navigation, from the first frame under the destination URL. The
 * settled (last) frame defines the destination's heading and canvas.
 */
function badFrames(
  frames: readonly Frame[],
  to: string,
  previousHeading: string | null,
  still = false,
): string[] {
  const at = frames.findIndex((frame) => frame.path === to);
  if (at === -1) return [`never reached ${to}`];
  const settled = frames.at(-1)!;
  const problems: string[] = [];
  let previousFrames = 0;
  for (const frame of frames.slice(at)) {
    const why: string[] = [];
    const showsPrevious =
      previousHeading !== null &&
      frame.heading !== settled.heading &&
      frame.heading === previousHeading;
    if (showsPrevious) previousFrames += 1;
    if (!frame.outlet) why.push('no outlet');
    else if (frame.text === 0 && frame.media === 0) why.push('blank outlet');
    if (frame.visibility === 'hidden') why.push('hidden');
    if (frame.opacity < (still ? 1 : ENTER_FROM_OPACITY)) why.push(`opacity ${frame.opacity}`);
    // Reduced motion: the page is drawn at its final place at once, never mid-slide.
    if (still && frame.transform !== 'none') why.push(`transform ${frame.transform}`);
    if (frame.canvas !== settled.canvas) why.push(`canvas ${frame.canvas}`);
    if (showsPrevious && previousFrames > PREVIOUS_PAGE_FRAMES) {
      why.push(`previous page "${previousHeading}" under ${to} (frame ${previousFrames})`);
    }
    if (why.length > 0) {
      const state = `heading=${frame.heading} text=${frame.text} pending=${frame.pending} dom=${frame.dom}`;
      problems.push(`${frame.t}ms ${frame.path}: ${why.join(', ')} (${state})`);
    }
  }
  return problems;
}

/** A phone: Pixel 7 without its browser pin, which a describe-level `use` may not set. */
const PIXEL_7 = devices['Pixel 7'];
const PHONE = {
  viewport: PIXEL_7.viewport,
  screen: PIXEL_7.screen,
  userAgent: PIXEL_7.userAgent,
  deviceScaleFactor: PIXEL_7.deviceScaleFactor,
  isMobile: PIXEL_7.isMobile,
  hasTouch: PIXEL_7.hasTouch,
};

interface Hop {
  readonly to: string;
  /** Taps the control that leads to `to`. */
  readonly go: (page: Page) => Promise<void>;
}

const tab = (label: string) => (page: Page) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: label }).tap();
const more = (label: string) => async (page: Page) => {
  await page.getByRole('button', { name: 'Open navigation menu' }).tap();
  await page.getByRole('dialog').getByRole('link', { name: label }).tap();
};

const TOUR: readonly Hop[] = [
  { to: '/discover', go: tab('Discover') },
  { to: '/search', go: tab('Search') },
  { to: '/settings', go: tab('Settings') },
  { to: '/extensions', go: more('Extensions') },
  { to: '/backup', go: more('Backup') },
  { to: '/advanced', go: more('Advanced') },
  { to: '/advanced/diagnostics', go: more('Diagnostics') },
  { to: '/library', go: tab('Library') },
];

async function settle(page: Page, to: string): Promise<string | null> {
  await expect(page).toHaveURL(new RegExp(`${to}(?:\\?|$)`));
  await expect(page.locator('main h1:visible').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('status', { name: 'Loading page' })).toHaveCount(0);
  // Long enough for the enter tween (180 ms) and a few idle frames after it.
  await page.waitForTimeout(600);
  return page.locator('main h1:visible').first().textContent();
}

async function failShot(page: Page, name: string, problems: readonly string[]): Promise<void> {
  if (problems.length === 0) return;
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll('/', '_')}.png`) });
}

test.describe('mobile navigation paint', () => {
  test.use(PHONE);

  // A hub (a route with child pages) used to pick its index view from the URL. The URL moves when
  // a navigation starts, so the hub swapped itself for an empty outlet until the next page
  // committed: the black flash. Holding the destination's code keeps that gap open long enough
  // that every run samples it instead of only the runs where a frame lands inside it.
  for (const leave of [
    { from: '/settings', to: '/backup', go: more('Backup'), chunk: '**/assets/backup.lazy-*.js' },
    {
      from: '/advanced',
      to: '/advanced/diagnostics',
      go: more('Diagnostics'),
      chunk: '**/assets/advanced.diagnostics.lazy-*.js',
    },
    { from: '/extensions', to: '/backup', go: more('Backup'), chunk: '**/assets/backup.lazy-*.js' },
  ]) {
    test(`Given ${leave.from} on a phone and ${leave.to} still loading, When it is opened, Then ${leave.from} stays painted until ${leave.to} paints`, async ({
      page,
      localQuickOnboarding,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await startFrames(page);
      await page.goto(leave.from);
      const from = await settle(page, leave.from);

      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(leave.chunk, async (route) => {
        await held;
        await route.continue();
      });
      await takeFrames(page);
      await leave.go(page);
      await expect(page).toHaveURL(new RegExp(`${leave.to}$`));
      // A dozen painted frames under the new URL while the destination's code is held.
      await expect
        .poll(() =>
          page.evaluate(
            (to) =>
              (window as unknown as { __frames: Frame[] }).__frames.filter(
                (frame) => frame.path === to,
              ).length,
            leave.to,
          ),
        )
        .toBeGreaterThan(12);
      release();
      await settle(page, leave.to);

      const frames = await takeFrames(page);
      // Held frames keep the page being left (the router shows it until its pending delay); none
      // may be blank, hidden or faded, and the destination must arrive.
      const problems = badFrames(frames, leave.to, null, true);
      await failShot(page, `leave${leave.from}`, problems);
      expect(problems).toEqual([]);
      const kept = frames.filter((frame) => frame.path === leave.to && frame.heading === from);
      expect(
        kept.length,
        'the page being left stays painted while the next one loads',
      ).toBeGreaterThan(0);
    });
  }

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`Given a phone (${reducedMotion} motion), When the tabs and the More sheet are toured, then Back, Forward and reload, Then every frame paints the destination without a black, blank, faded or wrong-route frame and nothing shifts`, async ({
      page,
      localQuickOnboarding,
      mockMangaDex,
    }) => {
      await page.emulateMedia({ reducedMotion });
      const still = reducedMotion === 'reduce';
      await startFrames(page);
      await observeLayoutShift(page);

      // Cold load.
      await page.goto('/library');
      let heading = await settle(page, '/library');
      const cold = badFrames(await takeFrames(page), '/library', null, still).filter(
        // Before hydration the server markup is the page; only frames after the outlet exists count.
        (problem) => !problem.includes('no outlet'),
      );
      await failShot(page, 'cold', cold);
      expect(cold, 'cold load').toEqual([]);

      const report: Record<string, string[]> = {};
      for (const hop of TOUR) {
        await hop.go(page);
        const previous = heading;
        heading = await settle(page, hop.to);
        const problems = badFrames(await takeFrames(page), hop.to, previous, still);
        await failShot(page, hop.to, problems);
        if (problems.length > 0) report[hop.to] = problems;
      }

      // Detail and reader: a card from Discover, then the first chapter.
      await tab('Discover')(page);
      heading = await settle(page, '/discover');
      await takeFrames(page);
      const card = page.getByRole('button', { name: /Kuro no Shoukanshi/ }).first();
      await card.scrollIntoViewIfNeeded();
      const main = page.locator('#main-content');
      const listTop = await main.evaluate((el) => el.scrollTop);
      await card.tap();
      await expect(page).toHaveURL(/\/manga\//);
      const detailPath = new URL(page.url()).pathname;
      const previousDetail = heading;
      heading = await settle(page, detailPath);
      const detail = badFrames(await takeFrames(page), detailPath, previousDetail, still);
      await failShot(page, 'detail', detail);
      if (detail.length > 0) report.detail = detail;

      // History: Back to Discover, Forward to the detail, then reload it.
      for (const [name, move, to] of [
        ['back', () => page.goBack(), '/discover'],
        ['forward', () => page.goForward(), detailPath],
      ] as const) {
        const previous = heading;
        await move();
        heading = await settle(page, to);
        const problems = badFrames(await takeFrames(page), to, previous, still);
        await failShot(page, name, problems);
        if (problems.length > 0) report[name] = problems;
        // Back restores the list where it was left; Forward opens the detail at its top.
        const top = await main.evaluate((el) => el.scrollTop);
        expect(
          Math.abs(top - (name === 'back' ? listTop : 0)),
          `${name} scroll`,
        ).toBeLessThanOrEqual(1);
      }
      // The reload starts a new document (and a new shift record): keep the tour's first.
      const shifts = await readShifts(page);
      await page.reload();
      await settle(page, detailPath);
      const reload = badFrames(await takeFrames(page), detailPath, null, still).filter(
        (problem) => !problem.includes('no outlet'),
      );
      await failShot(page, 'reload', reload);
      if (reload.length > 0) report.reload = reload;
      shifts.push(...(await readShifts(page)));

      // Into the reader (its own layout) and back out to the detail.
      await page
        .getByRole('button', { name: /Ch\. 1 - The Summoner/ })
        .first()
        .tap();
      await expect(page).toHaveURL(/\/reader\//);
      await expect(page.getByTestId('reader-page-number')).toBeAttached({ timeout: 30_000 });
      await page.waitForTimeout(600);
      const readerPath = new URL(page.url()).pathname;
      const reader = badFrames(await takeFrames(page), readerPath, null, still);
      await failShot(page, 'reader', reader);
      if (reader.length > 0) report.reader = reader;
      await page.goBack();
      await settle(page, detailPath);
      const leaveReader = badFrames(await takeFrames(page), detailPath, null, still);
      await failShot(page, 'leave-reader', leaveReader);
      if (leaveReader.length > 0) report['leave-reader'] = leaveReader;
      shifts.push(...(await readShifts(page)));

      expect(report).toEqual({});
      // The whole tour, cold load and reload included, moves nothing that was already painted.
      expect(sumShifts(shifts), JSON.stringify(shifts)).toBe(0);
    });
  }
});
