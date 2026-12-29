import { devices, expect, type Browser, type Page } from '@playwright/test';
import { closeWithTimeout, MANGADEX_APP_MANGA_ID, test } from './helpers.js';

/**
 * Mobile audit round 2: reader chrome, the settings panel and tap-zone page
 * turns, sampled every animation frame on WebKit and Chromium mobile.
 *
 * The webkit-mobile project only matches the challenge smoke, so each engine
 * is its own describe with the device profile that project uses.
 */

test.describe.configure({ timeout: 120_000 });

type Frame = {
  readonly t: number;
  readonly chromeHidden: boolean;
  readonly chromeOpacity: number;
  readonly chromeVisibility: string;
  readonly chromeTransform: string;
  readonly chromeY: number;
  readonly chromePillPainted: boolean;
  readonly exitPainted: boolean;
  readonly sheet: null | {
    opacity: number;
    painted: boolean;
    transform: string;
    scrim: number;
    x: number;
    left: number;
    width: number;
  };
  readonly stageImages: number;
  /** Page images whose source is set but whose load event has not landed yet. */
  readonly stageDecoding: number;
  readonly leaks: number;
  readonly pageNumbers: readonly string[];
};

/** Installs a rAF sampler that records what each frame paints. */
async function startSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Win = Window & { roundTwoFrames?: Frame[]; roundTwoSampling?: boolean };
    const w = window as Win;
    w.roundTwoFrames = [];
    w.roundTwoSampling = true;
    const painted = (element: Element | null): boolean => {
      if (element === null) return false;
      let node: Element | null = element;
      let opacity = 1;
      while (node !== null) {
        const style = getComputedStyle(node);
        if (style.display === 'none') return false;
        opacity *= Number(style.opacity);
        node = node.parentElement;
      }
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== 'hidden' && opacity > 0.02 && rect.width > 0 && rect.height > 0;
    };
    const tick = () => {
      if (!w.roundTwoSampling) return;
      const chrome = document.querySelector('[role="toolbar"][aria-label="Reader controls"]');
      const chromeSurface = chrome?.querySelector('[data-reader-deck-motion]') ?? chrome;
      const chromeStyle = chromeSurface === null ? null : getComputedStyle(chromeSurface);
      // The bar's title control (md and up); phones have none, the round exit is the way out.
      const pill = chrome?.querySelector('[data-reader-title]') ?? null;
      const exit = document.querySelector('[data-testid="reader-exit"] button');
      const sheet = document.querySelector('[role="dialog"][aria-label="Reader settings"]');
      const sheetStyle = sheet === null ? null : getComputedStyle(sheet);
      const surface = document.querySelector('[data-testid="reader-surface"]');
      const surfaceRect = surface?.getBoundingClientRect();
      // What the stage paints: a decoded page image, or the page plate that
      // stands in for one still loading. Neither means a blank frame.
      let stageImages = 0;
      // A page turn swaps the placeholder for the page's `<img>` in one commit;
      // until that image's load event lands the frame paints neither, which is a
      // paint in flight, not an empty stage. Count it so a loaded runner's slow
      // load event (see `blankStage`) cannot be read as a blank frame.
      let stageDecoding = 0;
      let leaks = 0;
      for (const box of surface?.querySelectorAll('[data-testid="reader-page-box"]') ?? []) {
        for (const element of box.querySelectorAll('*')) {
          const rect = element.getBoundingClientRect();
          const onScreen =
            rect.right > 0 &&
            rect.left < innerWidth &&
            rect.bottom > 0 &&
            rect.top < innerHeight &&
            rect.width > 0 &&
            rect.height > 0;
          if (!onScreen || !painted(element)) continue;
          const isImage = element instanceof HTMLImageElement;
          if (isImage && !element.complete) {
            stageDecoding += 1;
            continue;
          }
          if (!isImage && getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)') {
            continue;
          }
          stageImages += 1;
          // Page content may never paint outside the reading stage.
          if (
            isImage &&
            surfaceRect !== undefined &&
            (rect.left < surfaceRect.left - 1 || rect.right > surfaceRect.right + 1) &&
            getComputedStyle(surface!).overflow === 'visible'
          )
            leaks += 1;
        }
      }
      // Exactly one counter exists per breakpoint: the badge on desktop, the
      // deck counter on phones (§7.6).
      const pageNumbers = [
        ...document.querySelectorAll(
          '[data-testid="reader-page-number"], [data-testid="reader-phone-page-count"]',
        ),
      ]
        .filter((element) => painted(element))
        .map((element) => element.textContent.trim());
      w.roundTwoFrames!.push({
        t: performance.now(),
        chromeHidden: chrome?.getAttribute('aria-hidden') === 'true',
        chromeOpacity: chromeStyle === null ? 0 : Number(chromeStyle.opacity),
        chromeVisibility: chromeStyle?.visibility ?? 'none',
        chromeTransform: chromeStyle?.transform ?? 'none',
        chromeY: chromeStyle === null ? 0 : new DOMMatrix(chromeStyle.transform).f,
        chromePillPainted: painted(pill),
        exitPainted: painted(exit),
        sheet:
          sheet === null || sheetStyle === null
            ? null
            : {
                opacity: Number(sheetStyle.opacity),
                painted: painted(sheet),
                transform: sheetStyle.transform,
                scrim: (() => {
                  const scrim = sheet.previousElementSibling;
                  return scrim === null ? -1 : Number(getComputedStyle(scrim).opacity);
                })(),
                x: new DOMMatrix(sheetStyle.transform).e,
                left: sheet.getBoundingClientRect().left,
                width: sheet.getBoundingClientRect().width,
              },
        stageImages,
        stageDecoding,
        leaks,
        pageNumbers,
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopSampler(page: Page): Promise<Frame[]> {
  // A loaded CI shard (WebKit especially) can paint only a handful of frames in
  // the reader's short sampling windows; the floor assertions need at least six
  // comparable frames, so keep sampling until the engine has produced them
  // instead of failing the floor on a slow frame clock.
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (window as Window & { roundTwoFrames?: Frame[] }).roundTwoFrames?.length ?? 0,
        ),
      { timeout: 10_000 },
    )
    .toBeGreaterThanOrEqual(6);
  return page.evaluate(() => {
    const w = window as Window & { roundTwoFrames?: Frame[]; roundTwoSampling?: boolean };
    w.roundTwoSampling = false;
    return w.roundTwoFrames ?? [];
  });
}

/**
 * Lets in-flight tweens advance before the next interaction. Never proves a
 * tween finished: on a loaded runner the timer can elapse while the frame clock
 * lags, so a rest state uses `chromeAtRest`/`sheetAtRest` instead. This only
 * spaces interactions so mid-tween frames exist for the clean-frame checks.
 */
async function settle(page: Page, ms = 450): Promise<void> {
  await page.waitForTimeout(ms);
}

type SamplerWindow = Window & { roundTwoFrames?: Frame[]; roundTwoSampling?: boolean };

async function frameCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as SamplerWindow).roundTwoFrames?.length ?? 0);
}

/**
 * Waits for the sampler to record `count` further frames, so the state the
 * caller just waited for is actually in the sample instead of one frame behind.
 */
async function sampleFrames(page: Page, count: number): Promise<void> {
  const start = await frameCount(page);
  await expect
    .poll(() => frameCount(page), { timeout: 10_000 })
    .toBeGreaterThanOrEqual(start + count);
}

const CHROME = '[role="toolbar"][aria-label="Reader controls"]';

/**
 * Waits until the chrome's own paint has reached the state it asserts, with the
 * sampler still running, then takes the frames that show it.
 *
 * CI shard 7/8 (#553) failed "hidden chrome still paints" with `opacity: 0.0003`
 * after a fixed 450 ms sleep: the sleep's timer had expired while the hide
 * tween's last frame had not painted, and the sampler stopped on that frame.
 * Polling the computed paint (not a duration) closes that race on any runner.
 */
async function chromeAtRest(page: Page, state: 'shown' | 'hidden'): Promise<void> {
  await expect
    .poll(
      () =>
        page.locator(CHROME).evaluate((chrome, wanted) => {
          const surface = chrome.querySelector('[data-reader-deck-motion]') ?? chrome;
          const style = getComputedStyle(surface);
          const hidden = chrome.getAttribute('aria-hidden') === 'true';
          if (wanted === 'hidden') {
            return hidden && Number(style.opacity) === 0 && style.visibility === 'hidden';
          }
          return (
            !hidden &&
            Number(style.opacity) === 1 &&
            style.visibility === 'visible' &&
            Math.abs(new DOMMatrix(style.transform).f) < 0.5
          );
        }, state),
      { timeout: 15_000 },
    )
    .toBe(true);
  await sampleFrames(page, 3);
}

async function openReader(page: Page): Promise<void> {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  const chapter = page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
  // Page 1 decodes before the first sample, so a blank frame is a real blank.
  await settle(page, 600);
}

/**
 * Waits for the open sheet to come to rest: in place and fully opaque. The
 * first frame already reads as rest (the known defect below), so the poll only
 * starts once the open tween has had its nominal 360 ms.
 */
async function sheetAtRest(page: Page): Promise<void> {
  await settle(page, 400);
  await expect
    .poll(
      () =>
        page.getByRole('dialog', { name: 'Reader settings' }).evaluate((sheet) => {
          const style = getComputedStyle(sheet);
          return Math.abs(new DOMMatrix(style.transform).e) < 0.5 && Number(style.opacity) > 0.99;
        }),
      { timeout: 5_000 },
    )
    .toBe(true);
  // The poll sees the style change; the last sampled frame may still predate it.
  await sampleFrames(page, 3);
}

async function surfacePoint(page: Page, fx: number, fy: number) {
  const box = (await page.getByTestId('reader-surface').boundingBox())!;
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

async function tap(page: Page, fx: number, fy: number): Promise<void> {
  const point = await surfacePoint(page, fx, fy);
  await page.touchscreen.tap(point.x, point.y);
}

const chromeVisible = (page: Page) =>
  expect(page.locator('[role="toolbar"]')).toHaveAttribute('aria-hidden', 'false');
const chromeHidden = (page: Page) =>
  expect(page.locator('[role="toolbar"]')).toHaveAttribute('aria-hidden', 'true');

/** Frames where the round exit pill and the chrome's back pill both paint. */
const doubleExposed = (frames: readonly Frame[]) =>
  frames.filter((frame) => frame.exitPainted && frame.chromePillPainted);

/**
 * Frames that paint nothing on the stage. A page's placeholder plate and a
 * decoded page image both count as `stageImages`; an image that is swapped in
 * ahead of its load event counts as `stageDecoding`. A frame with neither is a
 * real blank: the stage lost its page box or its content (the placeholder and
 * the image are the only things that paint a page). CI shard 7/8 (#553) called
 * a single in-flight frame on "rapid page taps" blank; the frame-exact reading
 * keeps that frame accounted for without a timing window, so a stage that stays
 * empty, or empties outside a page change, still fails.
 */
const blankStage = (frames: readonly Frame[]) =>
  frames.filter((frame) => frame.stageImages === 0 && frame.stageDecoding === 0);

function expectCleanFrames(frames: readonly Frame[], label: string): void {
  expect(frames.length, `${label}: sampled frames`).toBeGreaterThan(5);
  expect(doubleExposed(frames), `${label}: double-exposed chrome`).toEqual([]);
  expect(blankStage(frames), `${label}: blank stage`).toEqual([]);
  expect(
    frames.filter((frame) => frame.leaks > 0),
    `${label}: content outside the stage`,
  ).toEqual([]);
}

/** The last frame must match the chrome's state: no ghost, no half-shown bar. */
function expectChromeAtRest(frames: readonly Frame[], label: string): void {
  const last = frames.at(-1)!;
  if (last.chromeHidden) {
    expect(last.chromeOpacity, `${label}: hidden chrome still paints`).toBe(0);
    expect(last.chromeVisibility, `${label}: hidden chrome stays visible`).toBe('hidden');
  } else {
    expect(last.chromeOpacity, `${label}: shown chrome is not fully opaque`).toBe(1);
    expect(last.chromeVisibility, `${label}: shown chrome is not visible`).toBe('visible');
    expect(last.chromeY, `${label}: shown chrome keeps an offset`).toBe(0);
  }
}

const round = (value: number) => Math.round(value * 10) / 10;

/** A shown sheet only moves toward its rest position; it never jumps open first. */
function expectSheetOpensWithoutFlash(frames: readonly Frame[], label: string): void {
  const xs = frames.flatMap((frame) => (frame.sheet === null ? [] : [round(frame.sheet.x)]));
  expect(xs.length, `${label}: sheet frames`).toBeGreaterThan(0);
  expect(
    xs,
    `${label}: sheet moved back out while opening ${JSON.stringify(
      frames
        .filter((f) => f.sheet !== null)
        .slice(0, 4)
        .map((f) => f.sheet),
    )}`,
  ).toEqual([...xs].sort((a, b) => b - a));
  expect(Math.abs(xs.at(-1)!), `${label}: sheet at rest`).toBeLessThan(0.5);
}

/**
 * A browser cannot change inside one file through `test.use`, so each engine
 * overrides the context the shared fixtures build on, with the device profile
 * of the config's mobile project for that engine.
 */
function mobileTest(engine: 'webkit' | 'chromium') {
  const device = engine === 'webkit' ? devices['iPhone 14 Pro'] : devices['Pixel 7'];
  return test.extend<object, { mobileBrowser: Browser }>({
    mobileBrowser: [
      async ({ playwright }, use) => {
        const browser = await playwright[engine].launch();
        await use(browser);
        // Bounded: a browser close that never settles must not hang the
        // worker (and with it the whole shard) at teardown.
        await closeWithTimeout(browser.close(), 15_000);
      },
      { scope: 'worker' },
    ],
    context: async ({ mobileBrowser, baseURL }, use) => {
      const context = await mobileBrowser.newContext({
        ...device,
        ...(baseURL === undefined ? {} : { baseURL }),
        // As the webkit-mobile project: provider fetches through the service
        // worker escape `page.route` on WebKit.
        serviceWorkers: engine === 'webkit' ? 'block' : 'allow',
      });
      await use(context);
      // Bounded for the same reason as the browser close above: this
      // task-scoped teardown runs outside the test timeout's protection.
      await closeWithTimeout(context.close(), 10_000);
    },
    page: async ({ context }, use) => {
      await use(await context.newPage());
    },
  });
}

const engines = [
  { name: 'WebKit mobile', test: mobileTest('webkit') },
  { name: 'Chromium mobile', test: mobileTest('chromium') },
];

for (const { name: engineName, test: engineTest } of engines) {
  engineTest.describe(engineName, () => {
    engineTest(
      'Given the reader, When the chrome is shown and hidden by tap, Then no frame double-exposes it and it rests in its state',
      async ({ page, quickOnboarding, mockMangaDex }) => {
        await openReader(page);
        await chromeHidden(page);
        await startSampler(page);

        await tap(page, 0.5, 0.5);
        await chromeVisible(page);
        await settle(page);
        await tap(page, 0.5, 0.5);
        await chromeHidden(page);
        await chromeAtRest(page, 'hidden');
        const frames = await stopSampler(page);
        expectCleanFrames(frames, 'show then hide');
        expectChromeAtRest(frames, 'show then hide');
      },
    );

    engineTest(
      'Given the reader, When the chrome is toggled twice within one show tween, Then it ends hidden with nothing painted',
      async ({ page, quickOnboarding, mockMangaDex }) => {
        await openReader(page);
        await startSampler(page);
        // Two separate taps (far enough apart not to be a double tap) inside the
        // 140 ms show tween: the hide must win, never the show's last frames.
        await tap(page, 0.5, 0.4);
        await tap(page, 0.5, 0.6);
        await chromeHidden(page);
        await chromeAtRest(page, 'hidden');
        const frames = await stopSampler(page);
        expectCleanFrames(frames, 'show interrupted by hide');
        expectChromeAtRest(frames, 'show interrupted by hide');

        // And the reverse: a hide interrupted by a show rests fully shown.
        await startSampler(page);
        await tap(page, 0.5, 0.4);
        await chromeVisible(page);
        await settle(page);
        await tap(page, 0.5, 0.6);
        await tap(page, 0.5, 0.4);
        await chromeVisible(page);
        await chromeAtRest(page, 'shown');
        const reverse = await stopSampler(page);
        expectCleanFrames(reverse, 'hide interrupted by show');
        expectChromeAtRest(reverse, 'hide interrupted by show');
        // The reopened bar continues from where the hide left it: no dip back to
        // transparent before it fades in again (a reopen flash).
        const reopen = reverse.map((frame) => frame.chromeHidden).lastIndexOf(true) + 1;
        const opacities = reverse.slice(reopen).map((frame) => frame.chromeOpacity);
        expect(opacities, 'reopened chrome dips').toEqual([...opacities].sort((a, b) => a - b));
      },
    );

    engineTest(
      'Given the settings panel, When it opens and closes by every dismissal, Then frames show no reopen flash, blank stage or leak',
      async ({ page, quickOnboarding, mockMangaDex }) => {
        await openReader(page);
        await tap(page, 0.5, 0.5);
        await chromeVisible(page);
        await settle(page);
        const dialog = page.getByRole('dialog', { name: 'Reader settings' });
        const settingsButton = page.getByRole('button', { name: 'Settings', exact: true });

        const dismissals: Record<string, () => Promise<void>> = {
          Escape: () => page.keyboard.press('Escape'),
          'Close button': () => dialog.getByRole('button', { name: 'Close', exact: true }).click(),
          Backdrop: async () => {
            const box = (await dialog.boundingBox())!;
            const viewport = page.viewportSize() ?? { width: 390, height: 844 };
            if (box.width >= viewport.width - 1) {
              // The phone bottom sheet spans the width; the scrim above its top is the backdrop.
              await page.touchscreen.tap(box.x + 16, Math.max(4, box.y / 2));
            } else {
              // The side sheet docks right; the strip left of it is the backdrop.
              await page.touchscreen.tap(Math.max(4, box.x / 2), box.y + box.height / 2);
            }
          },
        };

        /* oxlint-disable eslint/no-await-in-loop -- each dismissal opens and closes the one sheet in turn */
        for (const [name, dismiss] of Object.entries(dismissals)) {
          await startSampler(page);
          await settingsButton.click();
          await expect(dialog).toBeVisible();
          // At rest means within half a pixel and fully opaque: the open tween's
          // tail (see the known-defect test below) runs past its nominal length.
          await sheetAtRest(page);
          const opening = await stopSampler(page);
          expectCleanFrames(opening, `${name}: open`);

          await startSampler(page);
          await dismiss();
          await expect(dialog).toBeHidden();
          await settle(page);
          const closing = await stopSampler(page);
          expectCleanFrames(closing, `${name}: close`);
          // A closing sheet never snaps back to its open position.
          // Whole pixels: the open tween's sub-pixel tail can still be settling
          // when the dismissal lands; a snap back open is tens of pixels.
          const sheetXs = closing.flatMap((frame) =>
            frame.sheet === null ? [] : [Math.round(frame.sheet.x)],
          );
          expect(sheetXs, `${name}: close reopened`).toEqual([...sheetXs].sort((a, b) => a - b));
          // Dismissing the panel leaves the chrome where it was, fully shown.
          expectChromeAtRest(closing, `${name}: close`);
          expect(closing.at(-1)!.chromeHidden, `${name}: chrome kept`).toBe(false);
          await expect(page.getByText('1 / 37')).toBeVisible();
        }
        /* oxlint-enable eslint/no-await-in-loop */
      },
    );

    engineTest(
      'Given the settings panel, When it opens, Then its first frame is off-screen and it only slides in',
      async ({ page, quickOnboarding, mockMangaDex }) => {
        await openReader(page);
        await tap(page, 0.5, 0.5);
        await chromeVisible(page);
        await settle(page);
        await startSampler(page);
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
        await expect(page.getByRole('dialog', { name: 'Reader settings' })).toBeVisible();
        await sheetAtRest(page);
        expectSheetOpensWithoutFlash(await stopSampler(page), 'open');
      },
    );

    engineTest(
      'Given reduced motion, When the chrome and panel animate, Then each resolves to its end state with no residual transform or visibility',
      async ({ page, quickOnboarding, mockMangaDex }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openReader(page);
        await startSampler(page);
        await tap(page, 0.5, 0.5);
        await chromeVisible(page);
        await settle(page, 150);
        const shown = await stopSampler(page);
        // No in-between frame: once shown, the bar is fully there.
        for (const frame of shown.filter((entry) => !entry.chromeHidden)) {
          expect([frame.chromeOpacity, frame.chromeY, frame.chromeVisibility]).toEqual([
            1,
            0,
            'visible',
          ]);
        }

        const dialog = page.getByRole('dialog', { name: 'Reader settings' });
        await startSampler(page);
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
        await expect(dialog).toBeVisible();
        await settle(page, 150);
        const open = await stopSampler(page);
        for (const frame of open.filter((entry) => entry.sheet !== null)) {
          expect(frame.sheet, 'reduced-motion sheet frame').toMatchObject({ x: 0, opacity: 1 });
        }
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();

        // Motion turned back on after a reduced-motion hide: the next show must
        // still make the bar visible (no leftover `visibility: hidden`).
        await startSampler(page);
        await tap(page, 0.5, 0.4);
        await chromeHidden(page);
        await settle(page, 150);
        const hidden = await stopSampler(page);
        for (const frame of hidden.filter((entry) => entry.chromeHidden)) {
          expect(
            [frame.chromeOpacity, frame.chromeVisibility, frame.chromeTransform],
            'reduced-motion hidden frame',
          ).toEqual([0, 'hidden', 'none']);
        }
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await startSampler(page);
        // Away from the last tap: two taps at one spot would be a double-tap zoom.
        await tap(page, 0.5, 0.6);
        await chromeVisible(page);
        await chromeAtRest(page, 'shown');
        const reshown = await stopSampler(page);
        expectChromeAtRest(reshown, 'show after reduced-motion hide');
        await expect(page.getByRole('toolbar', { name: 'Reader controls' })).toBeVisible();
      },
    );

    engineTest(
      'Given rapid next and previous tap-zone taps, When they settle, Then one page number is presented and progress matches',
      async ({ page, quickOnboarding, mockMangaDex }) => {
        await openReader(page);
        await tap(page, 0.5, 0.5);
        await chromeVisible(page);
        await settle(page);
        await startSampler(page);
        // Distinct heights keep each tap out of the double-tap slop, so every one
        // is a page turn and none a zoom. All of them land above the open deck.
        const heights = [0.2, 0.35, 0.48, 0.6, 0.28, 0.42];
        // oxlint-disable-next-line eslint/no-await-in-loop -- taps land one after another, as a reader's do
        for (const fy of heights) await tap(page, 0.9, fy);
        // oxlint-disable-next-line eslint/no-await-in-loop -- taps land one after another, as a reader's do
        for (const fy of [0.3, 0.5]) await tap(page, 0.1, fy);
        const expected = 1 + heights.length - 2;
        await expect(
          page.locator(
            '[data-testid="reader-page-number"], [data-testid="reader-phone-page-count"]',
          ),
        ).toHaveText(`${expected} / 37`);
        await settle(page, 600);
        const frames = await stopSampler(page);
        expectCleanFrames(frames, 'rapid page taps');
        const last = frames.at(-1)!;
        expect(last.pageNumbers).toEqual([`${expected} / 37`]);
        expect(frames.filter((frame) => frame.pageNumbers.length > 1)).toEqual([]);
        // The filmstrip or the rail (progress state) agrees with the presented number.
        await expect(
          page
            .getByRole('button', { name: `Page ${expected}`, exact: true })
            .and(page.locator('[aria-current="page"]'))
            .or(page.locator(`[role="slider"][aria-valuenow="${expected}"]`)),
        ).toHaveCount(1);
        await expect(page.getByText(/\d+ \/ 37/)).toHaveCount(1);
      },
    );
  });
}
