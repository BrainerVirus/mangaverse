import { expect, type Page } from '@playwright/test';

import { goToSettings, test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

/**
 * #497 More-sheet navigation flicker (owner iPhone 14 Pro Safari). A sheet link
 * used to route on the same click that started the sheet's 200 ms slide-out and
 * scrim fade, so the next page (and its GSAP route enter) painted under the
 * still-fading scrim: a double exposure that read as a full re-render.
 *
 * The contract measured here, frame by frame: the page under the sheet does not
 * change while any part of the sheet (panel or scrim) is on screen; the route
 * changes after the sheet is gone, and the next page enters once.
 *
 * Emulation limits: Chromium mobile has no Safari toolbar, so the iOS bar
 * returning on scroll-lock release is not observable here; it is the owner's
 * post-merge physical retest.
 */
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

test.use({
  userAgent: IPHONE_UA,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});

interface Frame {
  t: number;
  path: string;
  sheet: boolean;
  heading: string;
  outletOpacity: string;
  mainScrollTop: number;
  shellHeight: number;
}

declare global {
  interface Window {
    sheetFrameSampler?: { frames: Frame[]; stop: () => void };
  }
}

/** Samples every animation frame from now until `stopFrames`. */
async function startFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const frames: Frame[] = [];
    const t0 = performance.now();
    let running = true;
    const read = () => {
      const main = document.querySelector('main');
      const outlet = main?.lastElementChild ?? null;
      // A part counts only while it renders a box. The SDK hides a finished
      // part (display:none) a beat before React unmounts it; a hidden part
      // is still in the DOM but paints nothing, so counting DOM presence
      // reported sheet frames long after the sheet was gone (CI false red).
      const rendered = (selector: string) => {
        const element = document.querySelector<HTMLElement>(selector);
        return element !== null && element.getClientRects().length > 0;
      };
      frames.push({
        t: performance.now() - t0,
        path: location.pathname,
        // The panel and the scrim both count: either one over the next page is the flicker.
        sheet: rendered('[role="dialog"]') || rendered('.glass-scrim'),
        heading: document.querySelector('main h1')?.textContent.trim() ?? '',
        outletOpacity: outlet === null ? '' : getComputedStyle(outlet).opacity,
        mainScrollTop: main?.scrollTop ?? 0,
        shellHeight:
          document.querySelector('[data-app-shell]')?.getBoundingClientRect().height ?? 0,
      });
      if (running) requestAnimationFrame(read);
    };
    requestAnimationFrame(read);
    window.sheetFrameSampler = {
      frames,
      stop: () => {
        running = false;
      },
    };
  });
}

async function stopFrames(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const sampler = window.sheetFrameSampler;
    if (sampler === undefined) throw new Error('frame sampling was not started');
    sampler.stop();
    return sampler.frames;
  });
}

async function openMore(page: Page) {
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const sheet = page.getByRole('dialog', { name: 'More' });
  await expect(sheet).toBeVisible();
  // Let the 300 ms slide-in settle so the sampled window holds only the exit.
  await page.waitForTimeout(450);
  return sheet;
}

/** Every frame where the sheet is on screen still shows the page it was opened over. */
function expectNoDoubleExposure(frames: Frame[], fromPath: string, fromHeading: string) {
  expect(frames.length, 'sampled frames').toBeGreaterThan(5);
  expect(frames[0]?.sheet, 'the sheet is open when sampling starts').toBe(true);
  const overlap = frames.filter(
    (frame) => frame.sheet && (frame.path !== fromPath || frame.heading !== fromHeading),
  );
  expect(overlap, 'frames with the next route under the closing sheet').toEqual([]);

  const lastSheet = frames.findLastIndex((frame) => frame.sheet);
  const firstRoute = frames.findIndex((frame) => frame.path !== fromPath);
  expect(lastSheet, 'the sheet closes').toBeGreaterThanOrEqual(0);
  expect(firstRoute, 'the route changes').toBeGreaterThan(lastSheet);
}

test('Given the More sheet on an iPhone, When Diagnostics is tapped, Then the sheet is gone before the route changes and the page enters once', async ({
  page,
  quickOnboarding,
}, testInfo) => {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  const shellBefore = await page
    .locator('[data-app-shell]')
    .evaluate((shell) => shell.getBoundingClientRect().height);

  const sheet = await openMore(page);
  await startFrames(page);
  // Origin heading is read inside the sampled window (after the sheet and any
  // install-guidance banner settled), or a late banner reads as a page swap.
  const fromHeading =
    (await page.evaluate(() => document.querySelector('main h1')?.textContent.trim())) ?? '';
  await sheet.getByRole('link', { name: 'Diagnostics', exact: true }).click();
  await expect(page).toHaveURL(/\/advanced\/diagnostics$/, { timeout: 20_000 });
  await expect(sheet).toHaveCount(0);
  // Let the route enter finish so the sample holds the whole sequence.
  await page.waitForTimeout(700);
  const frames = await stopFrames(page);
  await testInfo.attach('frames.json', {
    body: JSON.stringify(frames, null, 1),
    contentType: 'application/json',
  });
  await page.screenshot({ path: testInfo.outputPath('iphone-sheet-diagnostics.png') });

  expectNoDoubleExposure(frames, '/library', fromHeading);

  // The next page enters once, after the sheet: its outlet fades in from below 1 and
  // settles at 1, and never dips again once it has settled. The URL moves a frame
  // before the outlet swaps, so the entry is keyed on the destination's heading.
  const firstPaint = frames.findIndex((frame) => frame.heading === 'Diagnostics');
  expect(firstPaint, 'the destination paints').toBeGreaterThan(0);
  const entered = frames.slice(firstPaint);
  const settled = entered.findIndex((frame) => frame.outletOpacity === '1');
  expect(settled, 'the route enter settles').toBeGreaterThanOrEqual(0);
  expect(
    entered.slice(settled).filter((frame) => frame.outletOpacity !== '1'),
    'frames where the entered page dips again',
  ).toEqual([]);
  // Navigating from the sheet does not resize the shell.
  for (const frame of frames) expect(frame.shellHeight).toBeCloseTo(shellBefore, 0);
});

test('Given reduced motion, When a sheet link is tapped, Then it still closes before routing, at once', async ({
  page,
  quickOnboarding,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });

  const sheet = await openMore(page);
  await startFrames(page);
  const fromHeading =
    (await page.evaluate(() => document.querySelector('main h1')?.textContent.trim())) ?? '';
  await sheet.getByRole('link', { name: 'Backup', exact: true }).click();
  await expect(page).toHaveURL(/\/backup$/, { timeout: 20_000 });
  await page.waitForTimeout(300);
  const frames = await stopFrames(page);

  expectNoDoubleExposure(frames, '/library', fromHeading);
  // No exit animation to wait for: the route follows well inside the 200 ms slide.
  const firstRoute = frames.find((frame) => frame.path !== '/library');
  expect(firstRoute?.t ?? Number.POSITIVE_INFINITY).toBeLessThan(200);
});

test('Given a scrolled page, When a sheet link routes away and back, Then the destination starts at the top and Back restores the scroll', async ({
  page,
  quickOnboarding,
}) => {
  // Reached in-app: loading /onboarding directly replays onboarding, and its gate then
  // holds every other route.
  await goToSettings(page);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible({
    timeout: 30_000,
  });
  // The iOS guidance banner arrives after hydration and lengthens the page.
  await expect(page.getByText('Add MangaVerse to your Home Screen')).toBeVisible({
    timeout: 30_000,
  });
  await page.waitForTimeout(500);
  const main = page.locator('main');
  await main.evaluate((element) => {
    element.scrollTop = 200;
  });
  const before = await main.evaluate((element) => element.scrollTop);
  // There is scroll to restore, so the Back check cannot pass trivially.
  expect(before).toBeGreaterThan(0);

  const sheet = await openMore(page);
  await startFrames(page);
  await sheet.getByRole('link', { name: 'Backup', exact: true }).click();
  await expect(page).toHaveURL(/\/backup$/, { timeout: 20_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'Backup' })).toBeVisible();
  await page.waitForTimeout(500);
  const frames = await stopFrames(page);

  // While the sheet closes over the old page, its scroll position holds.
  for (const frame of frames.filter((f) => f.sheet)) {
    expect(frame.mainScrollTop, `scroll under the closing sheet at ${frame.t} ms`).toBeCloseTo(
      before,
      0,
    );
  }
  expect(await main.evaluate((element) => element.scrollTop)).toBe(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await expect
    .poll(() => main.evaluate((element) => element.scrollTop), { timeout: 10_000 })
    .toBeCloseTo(before, 0);
});

for (const [how, dismiss] of [
  ['the Close button', (page: Page) => page.getByRole('button', { name: 'Close' }).click()],
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ['an outside press', (page: Page) => page.mouse.click(195, 60)],
] as const) {
  test(`Given the More sheet, When it is dismissed with ${how}, Then nothing routes and focus returns to More`, async ({
    page,
    quickOnboarding,
  }) => {
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({
      timeout: 30_000,
    });
    const sheet = await openMore(page);
    await dismiss(page);
    await expect(sheet).toHaveCount(0, { timeout: 10_000 });
    // Past the 400 ms routing fallback: a dismissal never schedules a route.
    await page.waitForTimeout(600);
    await expect(page).toHaveURL(/\/library$/);
    await expect(page.getByRole('button', { name: 'Open navigation menu' })).toBeFocused();
  });
}

/**
 * The close-reopen flash (owner repro: More closes, shows again for a few ms, then
 * closes). Each frame of the exit records the panel's painted top edge, the scrim's
 * opacity and the popup's state attributes. One exit means: the panel only moves
 * down and the scrim only fades while they are on screen, both leave once and never
 * come back, and the popup never reads open again once it read closed.
 */
interface ExitFrame {
  t: number;
  present: boolean;
  open: boolean;
  closed: boolean;
  top: number;
  scrim: number;
  path: string;
  heading: string;
}

declare global {
  interface Window {
    sheetExitSampler?: { frames: ExitFrame[]; stop: () => void };
  }
}

async function startExitFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const frames: ExitFrame[] = [];
    const t0 = performance.now();
    let running = true;
    const read = () => {
      // A part counts while it renders a box. The engine hides a finished part
      // (`hidePopover`, so `display: none`) a beat before React unmounts it, and a
      // hidden part reports its resting opacity without painting it.
      const rendered = (element: HTMLElement | null) =>
        element !== null && element.getClientRects().length > 0 ? element : null;
      const popup = rendered(document.querySelector<HTMLElement>('[role="dialog"]'));
      const scrim = rendered(document.querySelector<HTMLElement>('.glass-scrim'));
      frames.push({
        t: performance.now() - t0,
        present: popup !== null || scrim !== null,
        open: popup?.hasAttribute('data-open') ?? false,
        closed: popup?.hasAttribute('data-closed') ?? false,
        top: popup === null ? Number.NaN : popup.getBoundingClientRect().top,
        scrim: scrim === null ? Number.NaN : Number(getComputedStyle(scrim).opacity),
        path: location.pathname,
        heading: document.querySelector('main h1')?.textContent.trim() ?? '',
      });
      if (running) requestAnimationFrame(read);
    };
    // The first sample is taken now, so an instant (reduced-motion) close cannot
    // land before it; every later one is a frame.
    read();
    window.sheetExitSampler = {
      frames,
      stop: () => {
        running = false;
      },
    };
  });
}

async function stopExitFrames(page: Page): Promise<ExitFrame[]> {
  return page.evaluate(() => {
    const sampler = window.sheetExitSampler;
    if (sampler === undefined) throw new Error('exit sampling was not started');
    sampler.stop();
    return sampler.frames;
  });
}

/** Exactly one exit: present, then gone for good, moving and fading one way only. */
function expectSingleExit(frames: ExitFrame[]) {
  expect(frames.length, 'sampled frames').toBeGreaterThan(5);
  expect(frames[0]?.present, 'the sheet is open when sampling starts').toBe(true);
  const gone = frames.findIndex((frame) => !frame.present);
  expect(gone, 'the sheet leaves').toBeGreaterThan(0);
  expect(
    frames.slice(gone).filter((frame) => frame.present),
    'frames where the sheet is back after it left',
  ).toEqual([]);

  const firstClosed = frames.findIndex((frame) => frame.closed);
  if (firstClosed >= 0) {
    expect(
      frames.slice(firstClosed).filter((frame) => frame.open),
      'frames that read open after the popup read closed',
    ).toEqual([]);
  }

  const shown = frames.slice(0, gone);
  const openTop = shown[0]?.top ?? Number.NaN;
  const openScrim = shown[0]?.scrim ?? Number.NaN;
  // Once the exit has started (moved or faded), no later frame may return toward open.
  for (let index = 1; index < shown.length; index += 1) {
    const previous = shown[index - 1]!;
    const frame = shown[index]!;
    if (Number.isFinite(previous.top) && Number.isFinite(frame.top)) {
      expect(
        frame.top,
        `panel top at ${frame.t.toFixed(0)} ms (open at ${openTop}) moves back up`,
      ).toBeGreaterThanOrEqual(previous.top - 1);
    }
    if (Number.isFinite(previous.scrim) && Number.isFinite(frame.scrim)) {
      expect(
        frame.scrim,
        `scrim opacity at ${frame.t.toFixed(0)} ms (open at ${openScrim}) darkens again`,
      ).toBeLessThanOrEqual(previous.scrim + 0.01);
    }
  }
}

test.describe('the More sheet exit', () => {
  test.beforeEach(async ({ page, quickOnboarding }) => {
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({
      timeout: 30_000,
    });
  });

  for (const [how, dismiss] of [
    ['the Close button', (page: Page) => page.getByRole('button', { name: 'Close' }).click()],
    ['Escape', (page: Page) => page.keyboard.press('Escape')],
    ['an outside tap', (page: Page) => page.mouse.click(195, 60)],
    [
      'a link tap',
      (page: Page) =>
        page
          .getByRole('dialog', { name: 'More' })
          .getByRole('link', { name: 'Backup', exact: true })
          .click(),
    ],
  ] as const) {
    test(`Given the open More sheet, When it is closed by ${how}, Then it exits exactly once with no reopen frame`, async ({
      page,
    }, testInfo) => {
      const sheet = await openMore(page);
      await startExitFrames(page);
      // Capture the origin heading inside the sampled window, not before the
      // sheet settles — the install-guidance banner can change the first h1
      // while the sheet opens, which otherwise reads as a page swap.
      const fromHeading =
        (await page.evaluate(() => document.querySelector('main h1')?.textContent.trim())) ?? '';
      await dismiss(page);
      await expect(sheet).toHaveCount(0, { timeout: 10_000 });
      // Past the routing fallback, so a late reopen or route would be sampled.
      await page.waitForTimeout(600);
      const frames = await stopExitFrames(page);
      await testInfo.attach('exit-frames.json', {
        body: JSON.stringify(frames, null, 1),
        contentType: 'application/json',
      });

      expectSingleExit(frames);
      // While any part of the sheet shows, the page under it is the one it opened over.
      expect(
        frames.filter(
          (frame) => frame.present && (frame.path !== '/library' || frame.heading !== fromHeading),
        ),
        'frames with another page under the sheet',
      ).toEqual([]);
    });
  }

  test('Given reduced motion, When the More sheet is closed, Then it leaves at once with no reopen frame', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const sheet = await openMore(page);
    await startExitFrames(page);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0, { timeout: 10_000 });
    await page.waitForTimeout(300);
    const frames = await stopExitFrames(page);

    expectSingleExit(frames);
    const gone = frames.findIndex((frame) => !frame.present);
    expect(
      frames[gone]?.t ?? Number.POSITIVE_INFINITY,
      'gone without an exit animation',
    ).toBeLessThan(150);
  });

  test('Given an exiting More sheet, When More is tapped during the exit, Then it reopens once and stays open with focus inside', async ({
    page,
  }) => {
    const sheet = await openMore(page);
    await startExitFrames(page);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Open navigation menu' }).click({ noWaitAfter: true });
    // Past the exit and the routing fallback: the reopened sheet must still be open.
    await page.waitForTimeout(600);
    const frames = await stopExitFrames(page);
    await expect(sheet).toBeVisible();
    // Reopened, it is never torn down by the exit it interrupted.
    const reopened = frames.findIndex(
      (frame, index) => index > 0 && frame.open && frames[index - 1]!.closed,
    );
    if (reopened >= 0) {
      expect(
        frames.slice(reopened).filter((frame) => !frame.present),
        'frames where the reopened sheet vanished',
      ).toEqual([]);
    }
    await expect(page).toHaveURL(/\/library$/);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.querySelector('[role="dialog"]')?.contains(document.activeElement) ?? false,
        ),
      )
      .toBe(true);
  });
});

/**
 * A sheet link's pick is held until the sheet's exit ends; anything the user does
 * in that window must win over it. The tab bar and the More button stay hit-testable
 * during the exit (measured in WebKit and Chromium), so a real tap can land there.
 */
test.describe('a pending sheet pick', () => {
  /** The distinct paths the page went through while frames were sampled. */
  function pathsOf(frames: Frame[]): string[] {
    return frames.reduce<string[]>(
      (paths, frame) => (paths.at(-1) === frame.path ? paths : [...paths, frame.path]),
      [],
    );
  }

  test.beforeEach(async ({ page, quickOnboarding }) => {
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({
      timeout: 30_000,
    });
  });

  test('Given a tapped sheet link, When More is reopened during the exit, Then the pick is cancelled and the sheet stays open', async ({
    page,
  }) => {
    const sheet = await openMore(page);
    await startFrames(page);
    await sheet.getByRole('link', { name: 'Backup', exact: true }).click({ noWaitAfter: true });
    await page.getByRole('button', { name: 'Open navigation menu' }).click({ noWaitAfter: true });
    // Past the 400 ms routing fallback, so a surviving pick would have routed.
    await page.waitForTimeout(700);
    const frames = await stopFrames(page);

    expect(pathsOf(frames)).toEqual(['/library']);
    await expect(page).toHaveURL(/\/library$/);
    await expect(page.getByRole('dialog', { name: 'More' })).toBeVisible();
  });

  test('Given two sheet links picked in a row, Then exactly one route runs, to the last pick, after the sheet is gone', async ({
    page,
  }) => {
    await openMore(page);
    await startFrames(page);
    const fromHeading =
      (await page.evaluate(() => document.querySelector('main h1')?.textContent.trim())) ?? '';
    // A second pointer tap cannot land on the closing panel (its links stop being
    // hit-testable as it slides out), so both picks are dispatched in one task: the
    // fastest a keyboard or assistive-technology user could repeat a pick.
    await page.evaluate(() => {
      const links = [...document.querySelectorAll<HTMLAnchorElement>('[role="dialog"] a')];
      links.find((link) => link.textContent.trim() === 'Diagnostics')?.click();
      links.find((link) => link.textContent.trim() === 'Backup')?.click();
    });
    await expect(page).toHaveURL(/\/backup$/, { timeout: 20_000 });
    await page.waitForTimeout(700);
    const frames = await stopFrames(page);

    expect(pathsOf(frames)).toEqual(['/library', '/backup']);
    expectNoDoubleExposure(frames, '/library', fromHeading);
  });

  test('Given a tapped sheet link, When a tab is tapped during the exit, Then the tab wins and the pick never routes', async ({
    page,
  }) => {
    const sheet = await openMore(page);
    await startFrames(page);
    // Tap Search right after Diagnostics begins the 200 ms sheet exit without burning
    // exit budget on a fixed sleep, so the click lands while the sheet is still closing (#909).
    await sheet
      .getByRole('link', { name: 'Diagnostics', exact: true })
      .click({ noWaitAfter: true });
    await page.getByRole('link', { name: 'Search', exact: true }).click({ noWaitAfter: true });
    await expect(page).toHaveURL(/\/search$/, { timeout: 20_000 });
    await page.waitForTimeout(700);
    const frames = await stopFrames(page);

    expect(pathsOf(frames)).toEqual(['/library', '/search']);
    await expect(page).toHaveURL(/\/search$/);
  });

  test('Given a tapped sheet link, When Back runs during the exit, Then Back wins and the pick never routes', async ({
    page,
  }) => {
    // An in-app history entry to go back to.
    await goToSettings(page);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

    const sheet = await openMore(page);
    await startFrames(page);
    await sheet.getByRole('link', { name: 'Backup', exact: true }).click({ noWaitAfter: true });
    await page.locator('[role="dialog"][data-closed]').waitFor({ state: 'attached' });
    await page.evaluate(() => history.back());
    await expect(page).toHaveURL(/\/library$/, { timeout: 20_000 });
    await page.waitForTimeout(700);
    const frames = await stopFrames(page);

    expect(pathsOf(frames)).toEqual(['/settings', '/library']);
    await expect(page).toHaveURL(/\/library$/);
  });
});
