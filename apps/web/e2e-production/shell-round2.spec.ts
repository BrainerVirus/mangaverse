import { expect, type Locator, type Page } from '@playwright/test';

import { test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

/**
 * Mobile shell navigation, frame by frame (owner round-2 retest). Every animation frame
 * from just before a tap until the page settles records the route, the page heading,
 * the More sheet's painted parts and the outlet, so a flash that lasts one frame fails:
 * the sheet coming back after it left, another page's heading under the closing sheet,
 * an outlet that paints nothing, two pages at once, or a tab bar that marks the wrong tab.
 *
 * Runs on the chromium project with phone emulation; the WebKit run uses the same file on
 * the iPhone 14 Pro device (`webkit-mobile`), where the viewport below matches it.
 */
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

test.use({
  userAgent: IPHONE_UA,
  viewport: { width: 393, height: 659 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});

interface Frame {
  t: number;
  path: string;
  /** The panel or the scrim renders a box. */
  sheet: boolean;
  open: boolean;
  closed: boolean;
  top: number;
  scrim: number;
  /** Every `main h1` on screen, in order. */
  headings: string[];
  /** The outlet paints nothing: no text, or only the route's loading placeholder. */
  blank: boolean;
  outletOpacity: string;
  /** Tabs the bar marks current. */
  current: string[];
  palette: boolean;
}

declare global {
  interface Window {
    shellFrames?: { frames: Frame[]; stop: () => void };
    /** The path the armed `tapDuringExit` press landed on, once it has. */
    tappedDuringExit?: string;
  }
}

/** Samples now and on every animation frame until `stopFrames`. */
async function startFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const frames: Frame[] = [];
    const t0 = performance.now();
    let running = true;
    // A part counts only while it renders a box: a finished part is hidden a beat
    // before it unmounts and paints nothing in between.
    const rendered = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      return element !== null && element.getClientRects().length > 0 ? element : null;
    };
    const read = () => {
      const main = document.querySelector('main');
      const outlet = main?.lastElementChild as HTMLElement | null | undefined;
      const popup = rendered('[role="dialog"]');
      const scrim = rendered('.glass-scrim');
      const headings = [...(main?.querySelectorAll('h1') ?? [])]
        .filter((h1) => h1.getClientRects().length > 0)
        .map((h1) => h1.textContent.trim());
      const text = outlet?.innerText.trim() ?? '';
      frames.push({
        t: performance.now() - t0,
        path: location.pathname,
        sheet: popup !== null || scrim !== null,
        open: popup?.hasAttribute('data-open') ?? false,
        closed: popup?.hasAttribute('data-closed') ?? false,
        top: popup === null ? Number.NaN : popup.getBoundingClientRect().top,
        scrim: scrim === null ? Number.NaN : Number(getComputedStyle(scrim).opacity),
        headings,
        blank:
          outlet === null ||
          outlet === undefined ||
          text === '' ||
          main?.querySelector('output[aria-label="Loading page"]') !== null,
        outletOpacity:
          outlet === null || outlet === undefined ? '' : getComputedStyle(outlet).opacity,
        current: [
          ...document.querySelectorAll('[data-mobile-bottom-nav] [aria-current="page"]'),
        ].map((link) => link.getAttribute('aria-label') ?? ''),
        palette: document.querySelector('[aria-label="Command palette"]') !== null,
      });
      if (running) requestAnimationFrame(read);
    };
    read();
    window.shellFrames = {
      frames,
      stop: () => {
        running = false;
      },
    };
  });
}

async function stopFrames(page: Page, attach?: (frames: Frame[]) => Promise<void>) {
  const frames = await page.evaluate(() => {
    const sampler = window.shellFrames;
    if (sampler === undefined) throw new Error('frame sampling was not started');
    sampler.stop();
    return sampler.frames;
  });
  await attach?.(frames);
  return frames;
}

function attachTo(testInfo: { attach: (name: string, options: object) => Promise<void> }) {
  return (frames: Frame[]) =>
    testInfo.attach('frames.json', {
      body: JSON.stringify(frames, null, 1),
      contentType: 'application/json',
    });
}

const describe = (frame: Frame) =>
  `${frame.t.toFixed(0)}ms ${frame.path} [${frame.headings.join('|')}] sheet=${frame.sheet} blank=${frame.blank}`;

/** No frame paints an empty outlet or two pages at once. */
function expectNoBlankOrDoublePage(frames: Frame[]) {
  expect(frames.filter((frame) => frame.blank).map(describe), 'frames with a blank outlet').toEqual(
    [],
  );
  expect(
    frames.filter((frame) => frame.headings.length > 1).map(describe),
    'frames with two page headings',
  ).toEqual([]);
}

/** The heading sequence: each distinct heading, in the order it appeared. */
function headingRuns(frames: Frame[]): string[] {
  return frames.reduce<string[]>((runs, frame) => {
    const heading = frame.headings.join('|');
    return runs.at(-1) === heading ? runs : [...runs, heading];
  }, []);
}

function pathRuns(frames: Frame[]): string[] {
  return frames.reduce<string[]>(
    (runs, frame) => (runs.at(-1) === frame.path ? runs : [...runs, frame.path]),
    [],
  );
}

/** One exit: the sheet leaves once, only moving down and fading while it shows. */
function expectSingleExit(frames: Frame[], fromPath: string, fromHeading: string) {
  expect(frames[0]?.sheet, 'the sheet is open when sampling starts').toBe(true);
  const gone = frames.findIndex((frame) => !frame.sheet);
  expect(gone, 'the sheet leaves').toBeGreaterThan(0);
  expect(
    frames
      .slice(gone)
      .filter((frame) => frame.sheet)
      .map(describe),
    'frames where the sheet is back after it left',
  ).toEqual([]);
  const firstClosed = frames.findIndex((frame) => frame.closed);
  if (firstClosed >= 0) {
    expect(
      frames
        .slice(firstClosed)
        .filter((frame) => frame.open)
        .map(describe),
      'frames that read open after the sheet read closed',
    ).toEqual([]);
  }
  const shown = frames.slice(0, gone);
  for (let index = 1; index < shown.length; index += 1) {
    const previous = shown[index - 1]!;
    const frame = shown[index]!;
    if (Number.isFinite(previous.top) && Number.isFinite(frame.top)) {
      expect(frame.top, `panel moves back up at ${frame.t.toFixed(0)} ms`).toBeGreaterThanOrEqual(
        previous.top - 1,
      );
    }
    if (Number.isFinite(previous.scrim) && Number.isFinite(frame.scrim)) {
      expect(frame.scrim, `scrim darkens again at ${frame.t.toFixed(0)} ms`).toBeLessThanOrEqual(
        previous.scrim + 0.01,
      );
    }
  }
  expect(
    shown
      .filter((frame) => frame.path !== fromPath || frame.headings.join('|') !== fromHeading)
      .map(describe),
    'frames with another page under the sheet',
  ).toEqual([]);
}

const bar = (page: Page) => page.locator('[data-mobile-bottom-nav]');
const tab = (page: Page, name: string) => bar(page).getByRole('link', { name, exact: true });
const moreButton = (page: Page) => page.getByRole('button', { name: 'Open navigation menu' });
const moreSheet = (page: Page) => page.getByRole('dialog', { name: 'More' });

const readHeading = (page: Page) =>
  page.evaluate(() =>
    [...(document.querySelector('main')?.querySelectorAll('h1') ?? [])]
      .filter((h1) => h1.getClientRects().length > 0)
      .map((h1) => h1.textContent.trim())
      .join('|'),
  );

/** The page has painted its own heading and its route enter has finished. */
async function settle(page: Page, path: RegExp, heading: string) {
  await expect(page).toHaveURL(path, { timeout: 20_000 });
  await expect(page.locator('main h1').filter({ hasText: heading }).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const outlet = document.querySelector('main')?.lastElementChild;
        return outlet === null || outlet === undefined ? '' : getComputedStyle(outlet).opacity;
      }),
    )
    .toBe('1');
}

async function openMore(page: Page) {
  await moreButton(page).tap();
  await expect(moreSheet(page)).toBeVisible();
  // Past the 300 ms slide-in, so the sample holds only the exit.
  await page.waitForTimeout(450);
}

/**
 * Arms one press on `target` for the first frames of the sheet's exit. The exit lasts 200 ms and
 * a driver tap takes 100-200 ms on a busy machine, so one sent from the test can land after the
 * picked link has already routed. The press goes to whatever is on top at that point, so a scrim
 * that still blocks the tab bar fails the test.
 */
async function tapDuringExit(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  await page.evaluate(
    ({ x, y }) => {
      let closingFrames = 0;
      const watch = () => {
        if (document.querySelector('[role="dialog"][data-closed]') !== null) closingFrames += 1;
        if (closingFrames < 3) {
          requestAnimationFrame(watch);
          return;
        }
        window.tappedDuringExit = location.pathname;
        document
          .elementFromPoint(x, y)
          ?.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true, view: window }),
          );
      };
      requestAnimationFrame(watch);
    },
    { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 },
  );
}

const TABS = [
  { name: 'Discover', path: /\/discover$/, heading: 'Discover' },
  { name: 'Search', path: /\/search$/, heading: 'Search' },
  { name: 'History', path: /\/library\/history(\?.*)?$/, heading: 'Reading history' },
  { name: 'Library', path: /\/library$/, heading: 'Library' },
] as const;

test.beforeEach(async ({ page, quickOnboarding }) => {
  // The fixture hands off when the URL reads /library, and the router commits the URL
  // before React paints the destination: sampled under load, the setup page stayed
  // painted under the /library URL for ~100 ms. A sample started in that window began
  // on the setup heading, so the first tap read three runs (setup > library > Discover)
  // for a tab bar that never churned. Wait for the page this test starts from to be
  // painted and entered, the same steady state `settle` proves after every tap.
  await settle(page, /\/library$/, 'Library');
  await expect.poll(() => readHeading(page)).toBe('Library');
  await expect(bar(page)).toBeVisible();
});

test('Given the phone tab bar, When every tab is tapped in turn, Then each page replaces the last with no blank or doubled frame and the bar marks it', async ({
  page,
}, testInfo) => {
  for (const target of TABS) {
    const fromHeading = await readHeading(page);
    await startFrames(page);
    await tab(page, target.name).tap();
    await settle(page, target.path, target.heading);
    await page.waitForTimeout(200);
    const frames = await stopFrames(page, attachTo(testInfo));

    expectNoBlankOrDoublePage(frames);
    const runs = headingRuns(frames);
    expect(runs[0], `${target.name}: starts on the page it left`).toBe(fromHeading);
    expect(runs.at(-1), `${target.name}: ends on its own page`).toBe(target.heading);
    expect(runs.length, `${target.name}: heading sequence ${runs.join(' > ')}`).toBeLessThanOrEqual(
      2,
    );
    const last = frames.at(-1)!;
    expect(last.current, `${target.name}: the bar marks it`).toEqual([target.name]);
    // Once the bar marks the tab, it never marks another one again.
    const marked = frames.findIndex((frame) => frame.current.includes(target.name));
    expect(
      frames
        .slice(marked)
        .filter((frame) => frame.current.join() !== target.name)
        .map(describe),
      `${target.name}: the mark moves back`,
    ).toEqual([]);
  }
});

test('Given the phone tab bar, When tabs are tapped back and forth faster than pages enter, Then exactly the last tapped tab is presented', async ({
  page,
}, testInfo) => {
  await startFrames(page);
  // Taps land 40 ms apart: inside one route enter, and before a lazy chunk can resolve.
  const sequence = ['Search', 'Library', 'Discover', 'Search', 'History', 'Library', 'Search'];
  for (const name of sequence) {
    await tab(page, name).tap({ noWaitAfter: true });
    await page.waitForTimeout(40);
  }
  await settle(page, /\/search$/, 'Search');
  await page.waitForTimeout(800);
  const frames = await stopFrames(page, attachTo(testInfo));

  expectNoBlankOrDoublePage(frames);
  // The tail of the sample is all the last tap: one route, one page, one mark, fully entered.
  const settled = frames.slice(-10);
  for (const frame of settled) {
    expect(frame.path).toBe('/search');
    expect(frame.headings).toEqual(['Search']);
    expect(frame.current).toEqual(['Search']);
    expect(frame.outletOpacity).toBe('1');
  }
  // Nothing routes after the last page settled.
  const firstSettled = frames.findIndex(
    (frame, index) =>
      frame.headings.join() === 'Search' &&
      frames.slice(index).every((later) => later.headings.join() === 'Search'),
  );
  expect(firstSettled).toBeGreaterThanOrEqual(0);
  expect(new Set(frames.slice(firstSettled).map((frame) => frame.path))).toEqual(
    new Set(['/search']),
  );
  expect(await page.locator('main h1').count()).toBe(1);
  await expect(tab(page, 'Search')).toHaveAttribute('aria-current', 'page');
});

const DISMISSALS = [
  [
    'the Close button',
    (page: Page) => moreSheet(page).getByRole('button', { name: 'Close' }).tap(),
  ],
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ['a scrim tap', (page: Page) => page.touchscreen.tap(195, 60)],
] as const;

for (const [how, dismiss] of DISMISSALS) {
  test(`Given the open More sheet, When it is dismissed by ${how}, Then it exits once over an unchanged page and nothing routes`, async ({
    page,
  }, testInfo) => {
    await openMore(page);
    await startFrames(page);
    const fromHeading = await readHeading(page);
    await dismiss(page);
    await expect(moreSheet(page)).toHaveCount(0, { timeout: 10_000 });
    // Past the 400 ms routing fallback: a late reopen or route would be sampled.
    await page.waitForTimeout(600);
    const frames = await stopFrames(page, attachTo(testInfo));

    expectSingleExit(frames, '/library', fromHeading);
    expectNoBlankOrDoublePage(frames);
    expect(pathRuns(frames)).toEqual(['/library']);
    expect(headingRuns(frames)).toEqual([fromHeading]);
    if (testInfo.project.name.startsWith('webkit')) {
      // WebKit does not focus a tapped button, so there is no opener focus to give back;
      // focus must still land on a live element in the page, never the removed sheet.
      expect(
        await page.evaluate(
          () =>
            document.activeElement === document.body ||
            (document.activeElement?.isConnected === true &&
              document.activeElement.closest('[role="dialog"]') === null),
        ),
      ).toBe(true);
    } else {
      await expect(moreButton(page)).toBeFocused();
    }
  });
}

for (const link of [
  { name: 'Store', path: /\/extensions(\?.*)?$/, heading: 'Store' },
  { name: 'Backup', path: /\/backup$/, heading: 'Backup & Restore' },
  { name: 'Diagnostics', path: /\/advanced\/diagnostics$/, heading: 'Diagnostics' },
  { name: 'Settings', path: /\/settings$/, heading: 'Settings' },
] as const) {
  test(`Given the open More sheet, When ${link.name} is tapped, Then the sheet exits once, the old page holds under it, and the next page enters after it with no blank frame`, async ({
    page,
  }, testInfo) => {
    await openMore(page);
    await startFrames(page);
    const fromHeading = await readHeading(page);
    await moreSheet(page).getByRole('link', { name: link.name, exact: true }).tap();
    await settle(page, link.path, link.heading);
    await page.waitForTimeout(300);
    const frames = await stopFrames(page, attachTo(testInfo));

    expectSingleExit(frames, '/library', fromHeading);
    expectNoBlankOrDoublePage(frames);
    const lastSheet = frames.findLastIndex((frame) => frame.sheet);
    const firstRoute = frames.findIndex((frame) => frame.path !== '/library');
    expect(firstRoute, 'the route changes after the sheet is gone').toBeGreaterThan(lastSheet);
    expect(headingRuns(frames)).toEqual([fromHeading, link.heading]);
    expect(pathRuns(frames)).toHaveLength(2);
  });
}

test('Given an exiting More sheet, When More is tapped during the exit, Then it reopens and stays open without a second exit', async ({
  page,
}, testInfo) => {
  await openMore(page);
  await startFrames(page);
  const fromHeading = await readHeading(page);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  await moreButton(page).tap({ noWaitAfter: true });
  // Past the exit and the routing fallback: the reopened sheet must still be up.
  await page.waitForTimeout(700);
  const frames = await stopFrames(page, attachTo(testInfo));

  await expect(moreSheet(page)).toBeVisible();
  expectNoBlankOrDoublePage(frames);
  expect(pathRuns(frames)).toEqual(['/library']);
  expect(headingRuns(frames)).toEqual([fromHeading]);
  // The sheet either never left or left once and came back once; after the reopen it
  // never disappears again, and it never reads closed again.
  const goneRuns = frames.reduce<boolean[]>(
    (runs, frame) => (runs.at(-1) === frame.sheet ? runs : [...runs, frame.sheet]),
    [],
  );
  expect(goneRuns.filter((shown) => !shown).length, 'times the sheet vanished').toBeLessThanOrEqual(
    1,
  );
  expect(frames.at(-1)?.sheet).toBe(true);
  expect(frames.slice(-5).every((frame) => frame.open && !frame.closed)).toBe(true);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelector('[role="dialog"]')?.contains(document.activeElement) ?? false,
      ),
    )
    .toBe(true);

  // The reopened sheet then closes like any other.
  await startFrames(page);
  await page.keyboard.press('Escape');
  await expect(moreSheet(page)).toHaveCount(0, { timeout: 10_000 });
  await page.waitForTimeout(600);
  expectSingleExit(await stopFrames(page), '/library', fromHeading);
});

test('Given an exiting More sheet with a picked link, When a tab is tapped during the exit, Then only the tab routes and the outlet never blanks', async ({
  page,
}, testInfo) => {
  await openMore(page);
  await tapDuringExit(page, tab(page, 'Search'));
  await startFrames(page);
  await moreSheet(page)
    .getByRole('link', { name: 'Diagnostics', exact: true })
    .tap({ noWaitAfter: true });
  await settle(page, /\/search$/, 'Search');
  expect(
    await page.evaluate(() => window.tappedDuringExit),
    'the tab was tapped while the sheet was still leaving',
  ).toBe('/library');
  await page.waitForTimeout(700);
  const frames = await stopFrames(page, attachTo(testInfo));

  expectNoBlankOrDoublePage(frames);
  expect(pathRuns(frames)).toEqual(['/library', '/search']);
  expect(frames.at(-1)?.current).toEqual(['Search']);
});

test.describe('the command palette on a phone', () => {
  test('Given the phone layout, Then no palette trigger is shown and the shortcut arms nothing, even over the open More sheet', async ({
    page,
  }, testInfo) => {
    // No trigger on the phone shell: the sidebar that carries it is not drawn.
    await expect(page.getByRole('button', { name: 'Open command palette' })).toHaveCount(0);

    await startFrames(page);
    await page.keyboard.press('ControlOrMeta+k');
    await page.waitForTimeout(300);
    await openMore(page);
    // With the sheet up, the shortcut must not stack a hidden palette under or over it.
    await page.keyboard.press('ControlOrMeta+k');
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await expect(moreSheet(page)).toHaveCount(0, { timeout: 10_000 });
    await page.waitForTimeout(600);
    const frames = await stopFrames(page, attachTo(testInfo));

    expect(frames.filter((frame) => frame.palette).map(describe), 'palette frames').toEqual([]);
    expect(await page.locator('[role="dialog"]').count()).toBe(0);
    expect(await page.locator('[inert]').count()).toBe(0);
    expect(pathRuns(frames)).toEqual(['/library']);

    // Nothing was armed: widening the window to the desktop layout opens no palette.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(600);
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
    // The desktop trigger still works once it is shown, so the check above is live.
    await page.getByRole('button', { name: /Jump to/ }).click();
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  });

  test('Given the palette open on a wide window, When the window narrows to a phone, Then the palette goes with the trigger and no dialog or inert page is left behind', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('button', { name: /Jump to/ }).click();
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await page.setViewportSize({ width: 393, height: 659 });
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0, {
      timeout: 10_000,
    });
    await expect(page.locator('[inert]')).toHaveCount(0);
    // The phone shell is usable: the More sheet opens and closes, and a tab routes.
    await openMore(page);
    await page.keyboard.press('Escape');
    await expect(moreSheet(page)).toHaveCount(0, { timeout: 10_000 });
    await tab(page, 'Search').tap();
    await settle(page, /\/search$/, 'Search');
    // Widening again does not bring back a palette nobody reopened.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(600);
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
  });
});
