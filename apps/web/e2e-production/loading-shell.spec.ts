import { devices, expect, type Locator, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, readerPageCounter, test, waitForPingQuiet } from './helpers.js';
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
  await expect(page.getByText('In library', { exact: true })).toBeVisible();
  await waitForPingQuiet(page);
}

test('Given the local database is slow, When /library loads, Then only the neutral gate surface paints until the session resolves and the library lands without moving', async ({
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

  // --- Pending frame: the web account gate cannot read the session before the local
  // database answers, so the whole app surface is the neutral loading document; no
  // heading, navigation, card grid or placeholder may paint (gate decision 6d1280f9).
  // The surface is a bare marker (the sr-only text gives it no box), so it is attached,
  // not visible.
  await expect(page.locator('output[aria-label="Loading page"]')).toBeAttached();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
  await expect(page.locator('[data-app-shell]')).toHaveCount(0);
  await expect(page.locator('main')).toHaveCount(0);
  await expect(page.locator('[data-library-card]')).toHaveCount(0);
  await expect(page.locator('[data-library-loading]')).toHaveCount(0);
  await expect(page.getByText('0 titles')).toHaveCount(0);
  await expect(page.getByText('Open the store')).toHaveCount(0);
  await shot(page, 'library.gate-pending');
  const pendingShifts = sumShifts(await readShifts(page));

  // --- Landed frame: releasing the database resolves the session, the gate hands the
  // library over and it renders its loaded state.
  gate.release();
  const title = page.getByRole('heading', { level: 1, name: 'Library' });
  await expect(title).toBeVisible({ timeout: 30_000 });
  const filters = page.getByRole('button', { name: /^Filters/ });
  // The fixture's only title was never opened: one card that offers to start it.
  const firstShelf = page.getByRole('region', { name: 'Start reading' });
  await expect(filters).toBeVisible();
  await expect(firstShelf).toBeVisible();

  const card = page.locator('[data-library-card]').first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-library-loading]')).toHaveCount(0);
  await page.waitForTimeout(1_000);
  await shot(page, 'library.loaded');

  // The cover sits in the 2:3 ratio the page always renders it in.
  const loadedCard = await boxOf(card.locator('.aspect-2\\/3').first());
  expect(Math.abs(loadedCard.height - (loadedCard.width * 3) / 2)).toBeLessThanOrEqual(
    SHELL_TOLERANCE_PX + 1,
  );

  // Once the library is painted, resolving its rows must not move anything that is already
  // drawn. The gate's own hand-over is a surface swap; "good" CLS bounds the data settle.
  // The shelves, the saved views and the last report all land in one swap with the rows.
  const afterLanding = sumShifts(await readShifts(page));
  await page.waitForTimeout(1_000);
  const shifts = await readShifts(page);
  test.info().annotations.push({
    type: 'library-cls',
    description: JSON.stringify({ pendingShifts, settle: sumShifts(shifts) - afterLanding }),
  });
  expect(pendingShifts, JSON.stringify(shifts)).toBeLessThanOrEqual(CLS_BUDGET);
  expect(sumShifts(shifts) - afterLanding, JSON.stringify(shifts)).toBeLessThanOrEqual(
    LIBRARY_CLS_BUDGET,
  );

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
  test(`Given the local database is slow, When ${route.path} loads, Then the neutral gate surface paints until the session resolves and the header and first section stay put`, async ({
    page,
    localQuickOnboarding,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await observeLayoutShift(page);
    const gate = await holdLocalDatabase(page);
    await page.goto(route.path, { waitUntil: 'domcontentloaded' });

    // Pending: the session is unknown, so the gate owns the surface and no route
    // chrome (heading or section) may paint.
    await expect(page.locator('output[aria-label="Loading page"]')).toBeAttached();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0);
    await expect(page.locator('main')).toHaveCount(0);
    const pendingShifts = sumShifts(await readShifts(page));

    gate.release();
    const heading = page.getByRole('heading', { level: 1, name: route.heading });
    await expect(heading).toBeVisible({ timeout: 30_000 });
    // The first group under the header: the real section now that the gate handed over.
    const firstCard = page
      .locator(`section[aria-label="${route.section}"] [data-settings-section]`)
      .first();
    await expect(firstCard).toBeVisible({ timeout: 30_000 });
    const header = await boxOf(heading);
    const first = await boxOf(firstCard);
    await shot(page, `${route.path.replaceAll('/', '_')}.loaded`);
    const afterLanding = sumShifts(await readShifts(page));

    // The header and its first section settle where they were painted; a late
    // placeholder or a swapped section must not move them.
    await page.waitForTimeout(500);
    const headerAfter = await boxOf(heading);
    const firstAfter = await boxOf(firstCard);
    expect(Math.abs(headerAfter.y - header.y)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);
    expect(Math.abs(headerAfter.x - header.x)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);
    expect(Math.abs(firstAfter.y - first.y)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);
    expect(Math.abs(firstAfter.x - first.x)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);
    expect(Math.abs(firstAfter.width - first.width)).toBeLessThanOrEqual(SHELL_TOLERANCE_PX);

    const shifts = await readShifts(page);
    expect(pendingShifts, JSON.stringify(shifts)).toBeLessThanOrEqual(CLS_BUDGET);
    expect(sumShifts(shifts) - afterLanding, JSON.stringify(shifts)).toBeLessThanOrEqual(
      CLS_BUDGET,
    );
    await gate.dispose();
  });
}

test('Given a route chunk is slow, When the router shows its pending component, Then the shell stays and no card grid is painted for the page that has not loaded', async ({
  page,
  localQuickOnboarding,
  browserName,
}) => {
  // WebKit serves this code-split route chunk from its module cache, so page.route cannot hold
  // it and the router never enters its pending state: the frame is Chromium-verified.
  test.skip(browserName === 'webkit', 'WebKit caches the route module; the chunk hold is inert');
  // Hold the library's code (route and lazy chunks) before landing on /discover so idle
  // route preloading cannot warm the chunk before the route interceptor is active.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/assets/library.lazy-*.js', async (route) => {
    await held;
    await route.continue();
  });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/discover');
  await expect(page.getByRole('heading', { level: 1, name: 'Discover' })).toBeVisible();

  await page.getByRole('link', { name: 'Library' }).click();
  // Past the router's pending threshold, so the pending component is on screen.
  await page.waitForTimeout(1_600);
  await shot(page, 'route-pending');

  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  // The unloaded destination never paints its content.
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toHaveCount(0);
  await expect(page.locator('[data-library-card]')).toHaveCount(0);
  await expect(page.locator('[data-library-loading]')).toHaveCount(0);
  // The pending region has no box of its own (it is empty on purpose), so it is attached, not visible.
  await expect(page.getByRole('status', { name: 'Loading page' })).toBeAttached();
  // A library-shaped card grid here would be wrong for every route that is not the library.
  // (Suspense keeps the outgoing page in the DOM with display:none, so only visible nodes count.)
  await expect(page.locator('main .animate-pulse:visible')).toHaveCount(0);
  await expect(page.locator('main .aspect-2\\/3:visible')).toHaveCount(0);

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
 * below the enter-from opacity), the previous page after the destination had painted, or a canvas
 * colour that differs from the settled one.
 */

/** The route enter starts from this opacity; nothing on screen may ever be fainter. */
const ENTER_FROM_OPACITY = 0.85;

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
 * settled (last) frame defines the canvas every frame must share.
 *
 * The router commits the URL before it resolves and mounts the next page, and by design it keeps
 * the page being left on screen until then (`defaultPendingMs`, 1 s; the detail route's loader may
 * also wait up to 400 ms for its data). Those frames repeat pixels already painted, at full
 * opacity, so they are not a flash, and how many there are depends on the machine, not the page:
 * the paint invariant starts at the first frame that paints the destination, and the destination
 * is the heading the tour navigated to, never one the sample itself reported. Otherwise a leg
 * where the page never arrives would define its own success (the tautology the verifier found).
 * From that frame on, the previous page may never appear again, and the destination must paint.
 */
function badFrames(
  frames: readonly Frame[],
  to: string,
  /** The destination's own heading, known before the leg; `null` for a page that paints none. */
  expected: string | null,
  previousHeading: string | null,
  still = false,
  /** The reader paints the window in its own colour (#901), so a hand-over keeps the old one. */
  recolours = false,
): string[] {
  const at = frames.findIndex((frame) => frame.path === to);
  if (at === -1) return [`never reached ${to}`];
  const settled = frames.at(-1)!;
  const settledCanvasAt = frames.findIndex(
    (frame, index) => index >= at && frame.canvas === settled.canvas,
  );
  const problems: string[] = [];
  // The first frame under `to` that paints the expected destination. The reader paints no
  // heading (its page number is the proof), so its leg has no such marker.
  const paintedAt =
    expected === null
      ? -1
      : frames.findIndex((frame, index) => index >= at && frame.heading === expected);
  if (expected !== null && paintedAt === -1) {
    problems.push(`${to} never painted "${expected}"`);
  }
  // The leg is only over once the destination is what is on screen: `settle` accepts any
  // visible heading, so a leg that ends on the page it left (or a third one) would otherwise pass.
  if (expected !== null && settled.heading !== expected) {
    problems.push(`${to} settled on "${settled.heading ?? ''}" instead of "${expected}"`);
  }
  for (let index = at; index < frames.length; index += 1) {
    const frame = frames[index]!;
    const why: string[] = [];
    // A page left on screen before the destination paints is the router's hand-over; the same
    // page coming back after the destination painted is a flash of stale content.
    const showsStalePrevious =
      paintedAt !== -1 &&
      index > paintedAt &&
      previousHeading !== null &&
      frame.heading !== expected &&
      frame.heading === previousHeading;
    if (showsStalePrevious) {
      why.push(`previous page "${previousHeading}" back after ${to} painted`);
    }
    if (!frame.outlet) why.push('no outlet');
    else if (frame.text === 0 && frame.media === 0) why.push('blank outlet');
    if (frame.visibility === 'hidden') why.push('hidden');
    if (frame.opacity < (still ? 1 : ENTER_FROM_OPACITY)) why.push(`opacity ${frame.opacity}`);
    // Reduced motion: the page is drawn at its final place at once, never mid-slide.
    if (still && frame.transform !== 'none') why.push(`transform ${frame.transform}`);
    const handOver =
      recolours &&
      index >= at &&
      index < settledCanvasAt &&
      (paintedAt === -1 || index < paintedAt) &&
      frame.canvas === frames[at]!.canvas;
    if (frame.canvas !== settled.canvas && !handOver) why.push(`canvas ${frame.canvas}`);
    if (why.length > 0) {
      const state = `heading=${frame.heading} text=${frame.text} pending=${frame.pending} dom=${frame.dom}`;
      problems.push(`${frame.t}ms ${frame.path}: ${why.join(', ')} (${state})`);
    }
  }
  return problems;
}

test('A reader hand-over ends at the first destination canvas or heading', () => {
  const frame = (canvas: string, heading: string | null = null): Frame => ({
    canvas,
    heading,
    t: 0,
    path: '/detail',
    outlet: true,
    opacity: 1,
    visibility: 'visible',
    transform: 'none',
    text: 1,
    media: 0,
    pending: false,
    dom: '',
  });
  const reader = frame('black');
  const detail = frame('paper', 'Detail');
  const problems = (...frames: Frame[]) =>
    badFrames(frames, '/detail', 'Detail', null, false, true);
  expect(problems(reader, detail)).toEqual([]);
  expect(problems(reader, frame('paper'), reader, detail)).toHaveLength(1);
  expect(problems(reader, frame('black', 'Detail'), detail)).toHaveLength(1);
});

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
  /** The destination page's own heading: the tour knows where it goes before it goes there. */
  readonly heading: string;
  /** Taps the control that leads to `to`. */
  readonly go: (page: Page) => Promise<void>;
}

const tab = (label: string) => (page: Page) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: label }).tap();
const more = (label: string) => async (page: Page) => {
  await page.getByRole('button', { name: 'Open navigation menu' }).tap();
  await page.getByRole('dialog').getByRole('link', { name: label }).tap();
};

/** The fixture title the detail leg opens; its page's only heading. */
const DETAIL_HEADING = 'Kuro no Shoukanshi';

const TOUR: readonly Hop[] = [
  { to: '/discover', heading: 'Discover', go: tab('Discover') },
  { to: '/search', heading: 'Search', go: tab('Search') },
  { to: '/library/history', heading: 'History', go: tab('History') },
  { to: '/settings', heading: 'Settings', go: more('Settings') },
  { to: '/extensions', heading: 'Store', go: more('Store') },
  { to: '/backup', heading: 'Backup & Restore', go: more('Backup') },
  { to: '/advanced', heading: 'Advanced', go: more('Advanced') },
  { to: '/advanced/diagnostics', heading: 'Diagnostics', go: more('Diagnostics') },
  { to: '/library', heading: 'Library', go: tab('Library') },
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
    {
      from: '/settings',
      to: '/backup',
      heading: 'Backup & Restore',
      go: more('Backup'),
      chunk: '**/assets/backup.lazy-*.js',
    },
    {
      from: '/advanced',
      to: '/advanced/diagnostics',
      heading: 'Diagnostics',
      go: more('Diagnostics'),
      chunk: '**/assets/advanced.diagnostics.lazy-*.js',
    },
    {
      from: '/extensions',
      to: '/backup',
      heading: 'Backup & Restore',
      go: more('Backup'),
      chunk: '**/assets/backup.lazy-*.js',
    },
  ]) {
    test(`Given ${leave.from} on a phone and ${leave.to} still loading, When it is opened, Then ${leave.from} stays painted until ${leave.to} paints`, async ({
      page,
      localQuickOnboarding,
    }) => {
      // Hold the destination chunk before navigating to leave.from so idle route preloading
      // cannot warm the destination chunk before the route interceptor is active.
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(leave.chunk, async (route) => {
        await held;
        await route.continue();
      });

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await startFrames(page);
      await page.goto(leave.from);
      const from = await settle(page, leave.from);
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
      const problems = badFrames(frames, leave.to, leave.heading, null, true);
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
      const cold = badFrames(await takeFrames(page), '/library', 'Library', null, still).filter(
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
        const problems = badFrames(await takeFrames(page), hop.to, hop.heading, previous, still);
        await failShot(page, hop.to, problems);
        if (problems.length > 0) report[hop.to] = problems;
      }

      // Detail and reader: a card from Discover, then the first chapter.
      await tab('Discover')(page);
      heading = await settle(page, '/discover');
      await takeFrames(page);
      const card = page
        .locator('[data-discover-section-rail]')
        .getByRole('button', { name: new RegExp(DETAIL_HEADING) })
        .first();
      // Clear of the floating source pill, or the tap itself would scroll the list.
      await card.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      const main = page.locator('#main-content');
      const listTop = await main.evaluate((el) => el.scrollTop);
      await card.tap();
      await expect(page).toHaveURL(/\/manga\//);
      const detailPath = new URL(page.url()).pathname;
      const previousDetail = heading;
      heading = await settle(page, detailPath);
      const detail = badFrames(
        await takeFrames(page),
        detailPath,
        DETAIL_HEADING,
        previousDetail,
        still,
      );
      await failShot(page, 'detail', detail);
      if (detail.length > 0) report.detail = detail;

      // History: Back to Discover, Forward to the detail, then reload it.
      for (const [name, move, to, expected] of [
        ['back', () => page.goBack(), '/discover', 'Discover'],
        ['forward', () => page.goForward(), detailPath, DETAIL_HEADING],
      ] as const) {
        const previous = heading;
        await move();
        heading = await settle(page, to);
        const problems = badFrames(await takeFrames(page), to, expected, previous, still);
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
      const reload = badFrames(
        await takeFrames(page),
        detailPath,
        DETAIL_HEADING,
        null,
        still,
      ).filter((problem) => !problem.includes('no outlet'));
      await failShot(page, 'reload', reload);
      if (reload.length > 0) report.reload = reload;
      shifts.push(...(await readShifts(page)));

      // Into the reader (its own layout) and back out to the detail.
      await page
        .getByRole('button', { name: /Chapter 1 · The Summoner/ })
        .first()
        .tap();
      await expect(page).toHaveURL(/\/reader\//);
      await expect(readerPageCounter(page)).toBeAttached({ timeout: 30_000 });
      await page.waitForTimeout(600);
      const readerPath = new URL(page.url()).pathname;
      // The reader paints no page heading; its page number above is the arrival proof.
      const reader = badFrames(await takeFrames(page), readerPath, null, null, still, true);
      await failShot(page, 'reader', reader);
      if (reader.length > 0) report.reader = reader;
      await page.goBack();
      await settle(page, detailPath);
      const leaveReader = badFrames(
        await takeFrames(page),
        detailPath,
        DETAIL_HEADING,
        null,
        still,
        true,
      );
      await failShot(page, 'leave-reader', leaveReader);
      if (leaveReader.length > 0) report['leave-reader'] = leaveReader;
      shifts.push(...(await readShifts(page)));

      expect(report).toEqual({});
      // The whole tour, cold load and reload included, moves nothing that was already painted.
      expect(sumShifts(shifts), JSON.stringify(shifts)).toBe(0);
    });
  }

  // The chapter language chip waits for the app and provider settings, so on a slow phone it
  // lands after the chapters have painted.
  test('Given a slow phone, When a title with a language choice loads, Then the chip lands without moving the chapters', async ({
    page,
    localQuickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
    await expect(page.locator('[data-chapter-language]')).toBeVisible({ timeout: 30_000 });
    await waitForPingQuiet(page);

    await observeLayoutShift(page);
    // What each frame showed, so a pass also proves that the chip really came after the chapters.
    await page.addInitScript(() => {
      const frames = { withoutChip: 0, withChip: 0 };
      Object.assign(window, { __chipFrames: frames });
      const sample = () => {
        if (document.querySelector('li[data-position]') !== null) {
          const chip = document.querySelector('[data-chapter-language]');
          frames[chip === null ? 'withoutChip' : 'withChip'] += 1;
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    const client = await page.context().newCDPSession(page);
    await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.reload();
    await expect(page.locator('[data-chapter-language]')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(600);
    const frames = await page.evaluate(
      () =>
        (window as unknown as { __chipFrames: { withoutChip: number; withChip: number } })
          .__chipFrames,
    );
    expect(frames.withoutChip, 'chapters painted before the chip').toBeGreaterThan(0);
    expect(frames.withChip).toBeGreaterThan(0);
    const shifts = await readShifts(page);
    expect(sumShifts(shifts), JSON.stringify(shifts)).toBe(0);
  });
});
