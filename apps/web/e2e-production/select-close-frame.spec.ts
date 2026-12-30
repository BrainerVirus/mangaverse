import { devices, expect, type Page } from '@playwright/test';

import { clickContinue, openOnboarding, signInOnLanding, test } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

/**
 * The Select close-reopen flash (owner repro on an iPhone: the Search Sort
 * select closes, shows again for a frame, then closes, like the More sheet
 * before #542). tw-animate's `animate-out` keeps `fill-mode: none`, so an exit
 * that ends before the engine hides the popup repaints it at rest (full
 * opacity, full scale) for a frame.
 *
 * Each frame of the close records whether the popup renders a box, its state
 * attributes, its opacity and its scale. One exit means: once the popup reads
 * closed it never reads open again, while it is on screen it only fades and
 * shrinks, it leaves once and never comes back, and a later tap opens it once.
 *
 * The whole file runs from the `chromium` project: each engine is pinned per
 * describe (`browserName`), because the `webkit-mobile` project only matches the
 * challenge smoke specs.
 */
interface CloseFrame {
  t: number;
  present: boolean;
  open: boolean;
  closed: boolean;
  opacity: number;
  scale: number;
}

declare global {
  interface Window {
    selectCloseSampler?: { frames: CloseFrame[]; stop: () => void };
  }
}

async function startCloseFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const frames: CloseFrame[] = [];
    const t0 = performance.now();
    let running = true;
    const read = () => {
      // The popup is the listbox's parent. It counts only while it renders a box:
      // the engine hides a finished popup (`hidePopover`, so `display: none`) a beat
      // before React unmounts it, and a hidden popup reports its resting opacity
      // without painting it.
      const popup = document.querySelector('[role="listbox"]')?.parentElement ?? null;
      const shown = popup !== null && popup.getClientRects().length > 0 ? popup : null;
      const style = shown === null ? null : getComputedStyle(shown);
      const matrix =
        style === null || style.transform === 'none' ? null : new DOMMatrix(style.transform);
      frames.push({
        t: performance.now() - t0,
        present: shown !== null,
        open: shown?.hasAttribute('data-open') ?? false,
        closed: shown?.hasAttribute('data-closed') ?? false,
        opacity: style === null ? Number.NaN : Number(style.opacity),
        scale: style === null ? Number.NaN : matrix === null ? 1 : Math.hypot(matrix.a, matrix.b),
      });
      if (running) requestAnimationFrame(read);
    };
    // The first sample is taken now, so a fast close cannot land before it.
    read();
    window.selectCloseSampler = {
      frames,
      stop: () => {
        running = false;
      },
    };
  });
}

async function stopCloseFrames(page: Page): Promise<CloseFrame[]> {
  return page.evaluate(() => {
    const sampler = window.selectCloseSampler;
    if (sampler === undefined) throw new Error('close sampling was not started');
    sampler.stop();
    return sampler.frames;
  });
}

/** Exactly one exit: on screen, then gone for good, fading and shrinking one way only. */
function expectSingleExit(frames: CloseFrame[]) {
  expect(frames.length, 'sampled frames').toBeGreaterThan(5);
  expect(frames[0]?.present, 'the popup is open when sampling starts').toBe(true);
  const gone = frames.findIndex((frame) => !frame.present);
  expect(gone, 'the popup leaves').toBeGreaterThan(0);
  expect(
    frames.slice(gone).filter((frame) => frame.present),
    'frames where the popup is back after it left',
  ).toEqual([]);

  const firstClosed = frames.findIndex((frame) => frame.closed);
  if (firstClosed >= 0) {
    expect(
      frames.slice(firstClosed).filter((frame) => frame.open),
      'frames that read open after the popup read closed',
    ).toEqual([]);
  }

  const shown = frames.slice(0, gone);
  for (let index = 1; index < shown.length; index += 1) {
    const previous = shown[index - 1]!;
    const frame = shown[index]!;
    expect(
      frame.opacity,
      `popup opacity at ${frame.t.toFixed(0)} ms brightens again (was ${previous.opacity})`,
    ).toBeLessThanOrEqual(previous.opacity + 0.01);
    expect(
      frame.scale,
      `popup scale at ${frame.t.toFixed(0)} ms grows again (was ${previous.scale})`,
    ).toBeLessThanOrEqual(previous.scale + 0.001);
  }
}

/** Opens the select with a tap and waits for its entry to finish. */
async function openSelect(page: Page, name: string) {
  const trigger = page.getByRole('combobox', { name });
  await trigger.scrollIntoViewIfNeeded();
  await trigger.tap();
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  await list.evaluate(async (element) => {
    // Only time-based animations finish: the list's scroll-linked edge fades never do.
    const animations = (element.parentElement?.getAnimations({ subtree: true }) ?? []).filter(
      (animation) => animation.timeline instanceof DocumentTimeline,
    );
    await Promise.all(animations.map((animation) => animation.finished));
  });
  return { trigger, list };
}

/**
 * A tap on plain page content, outside the popup and its trigger.
 *
 * The page heading is not a safe target. The filter bar sits below the fold on a
 * phone (the install banner makes the page taller still), so opening the select
 * scrolls the heading above the viewport; tapping its measured centre then sent
 * the touch to a negative `y`, where nothing received it, and the popup never
 * dismissed (the CI-only failure). Instead, scan the visible page for a point
 * that hit-tests to a non-interactive element inside `main`, outside the popup
 * and the trigger, preferring the area above the popup that a late layout shift
 * cannot push under it.
 */
async function tapOutside(page: Page) {
  const point = await page.evaluate(() => {
    const main = document.querySelector('main#main-content');
    const popup = document.querySelector('[role="listbox"]')?.parentElement ?? null;
    const trigger = document.querySelector('[role="combobox"][aria-expanded="true"]');
    if (main === null || popup === null) throw new Error('the select popup is not open');
    const popupRect = popup.getBoundingClientRect();
    const triggerRect = trigger?.getBoundingClientRect() ?? null;
    // Anything focusable or clickable would change state instead of dismissing,
    // and the fixed title bar / bottom nav / notice stack sit outside `main`.
    const blocked =
      'a, button, input, textarea, select, label, header, nav, footer, [role="button"], [role="option"], [role="combobox"], [role="link"], [role="dialog"], [role="alert"], [data-app-notices]';
    const hits = (rect: DOMRect, x: number, y: number): boolean =>
      x >= rect.left - 8 && x <= rect.right + 8 && y >= rect.top - 8 && y <= rect.bottom + 8;
    const clear = (x: number, y: number): boolean => {
      const element = document.elementFromPoint(x, y);
      if (element === null) return false;
      // Tap a content descendant, not the scroller or the page section: a touch on the
      // section's own padding does not produce the outside-press dismissal in Chromium.
      if (element === main || element.tagName === 'SECTION') return false;
      if (popup.contains(element) || trigger?.contains(element) === true) return false;
      if (element.closest(blocked) !== null) return false;
      return element.closest('main#main-content') === main;
    };
    const inset = 8;
    const step = 12;
    const bands = [
      { from: inset, to: popupRect.top - 8 },
      { from: popupRect.bottom + 8, to: window.innerHeight - inset },
    ];
    for (const band of bands) {
      for (let y = band.from; y <= band.to; y += step) {
        for (let x = inset; x <= window.innerWidth - inset; x += step) {
          if (hits(popupRect, x, y) || (triggerRect !== null && hits(triggerRect, x, y))) continue;
          if (clear(x, y)) return { x, y };
        }
      }
    }
    throw new Error(
      `no uncovered page point to tap outside the popup: ${JSON.stringify({
        popup: popupRect.toJSON(),
        trigger: triggerRect?.toJSON() ?? null,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      })}`,
    );
  });
  await page.touchscreen.tap(point.x, point.y);
}

/**
 * A tap inside the open sheet but outside the Select popup and its trigger.
 *
 * The Search filters are a bottom sheet on a phone (W3.5) and the sheet is modal: a tap on
 * the page behind it lands on the scrim and closes the sheet itself, not just the select.
 * The faithful outside press for a Select inside the sheet is a tap on the sheet's own
 * surface — its header or padding — which is still "outside the popup" to the select while
 * the surface that owns the filters stays open.
 */
async function tapInsideSheetOutsideSelect(page: Page) {
  const point = await page.evaluate(() => {
    const popup = document.querySelector('[role="listbox"]')?.parentElement ?? null;
    const trigger = document.querySelector('[role="combobox"][aria-expanded="true"]');
    const sheet = trigger?.closest('[role="dialog"]') ?? null;
    if (popup === null || trigger === null || sheet === null) {
      throw new Error('the select popup or its sheet is not open');
    }
    const sheetRect = sheet.getBoundingClientRect();
    const popupRect = popup.getBoundingClientRect();
    const triggerRect = trigger.getBoundingClientRect();
    // Interactive descendants would change state instead of dismissing.
    const blocked =
      'a, button, input, textarea, select, label, [role="button"], [role="option"], [role="combobox"], [role="link"]';
    const hits = (rect: DOMRect, x: number, y: number): boolean =>
      x >= rect.left - 8 && x <= rect.right + 8 && y >= rect.top - 8 && y <= rect.bottom + 8;
    const clear = (x: number, y: number): boolean => {
      const element = document.elementFromPoint(x, y);
      if (element === null) return false;
      if (popup.contains(element) || trigger.contains(element)) return false;
      if (element.closest(blocked) !== null) return false;
      return sheet.contains(element);
    };
    const inset = 8;
    const step = 12;
    const bands = [
      { from: sheetRect.top + inset, to: popupRect.top - 8 },
      { from: popupRect.bottom + 8, to: sheetRect.bottom - inset },
    ];
    for (const band of bands) {
      for (let y = band.from; y <= band.to; y += step) {
        for (let x = sheetRect.left + inset; x <= sheetRect.right - inset; x += step) {
          if (hits(popupRect, x, y) || hits(triggerRect, x, y)) continue;
          if (clear(x, y)) return { x, y };
        }
      }
    }
    throw new Error(
      `no uncovered sheet surface to tap outside the popup: ${JSON.stringify({
        popup: popupRect.toJSON(),
        trigger: triggerRect.toJSON(),
        sheet: sheetRect.toJSON(),
      })}`,
    );
  });
  await page.touchscreen.tap(point.x, point.y);
}

type Dismiss = (page: Page, name: string) => Promise<void>;

/** The four close paths; `outside` is the surface a tap must land on to count as outside. */
function dismissals(
  outside: (page: Page) => Promise<void>,
): readonly (readonly [string, Dismiss])[] {
  return [
    [
      'an option tap',
      (page: Page) =>
        page
          .locator('[role="option"]:not([aria-selected="true"])')
          .first()
          .tap({ noWaitAfter: true }),
    ],
    [
      'a trigger tap',
      (page: Page, name: string) =>
        page.getByRole('combobox', { name }).tap({ noWaitAfter: true, force: true }),
    ],
    ['an outside tap', outside],
    ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ];
}

/**
 * The onboarding steps' selects. On a phone the list is a sheet that can cover its own trigger, so
 * a tap where the trigger was would choose an option: the dimmed page above it is the way out.
 */
const DISMISSALS = dismissals(tapOutside).filter(([how]) => how !== 'a trigger tap');
/** The Search filters are a modal sheet on a phone, so "outside" is the sheet's own surface. */
const SHEET_DISMISSALS = dismissals(tapInsideSheetOutsideSelect);

async function closeOnce(page: Page, name: string, dismiss: Dismiss) {
  const { trigger, list } = await openSelect(page, name);
  await startCloseFrames(page);
  await dismiss(page, name);
  await expect(list).toHaveCount(0, { timeout: 10_000 });
  // Past any exit and focus return, so a late reopen would be sampled.
  await page.waitForTimeout(600);
  const frames = await stopCloseFrames(page);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  return { frames, trigger };
}

/** The next tap opens the popup once, and it stays open. */
async function expectNextTapOpensOnce(page: Page, name: string) {
  const trigger = page.getByRole('combobox', { name });
  await trigger.tap();
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  await page.waitForTimeout(500);
  await expect(list).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0, { timeout: 10_000 });
}

async function openSearchFilters(page: Page) {
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  await searchbox.fill('berserk');
  // The iOS guidance is a client-only fact and mounts after hydration. Dismiss it
  // before opening the filters: it sits on the page behind the sheet, and its height
  // must not insert (or leave) between measuring a tap point and sending the touch.
  // Chromium has no iOS banner, so this is a no-op there.
  await page.waitForTimeout(500);
  const notNow = page.getByRole('button', { name: 'Not now' });
  if (await notNow.isVisible().catch(() => false)) {
    await notNow.tap();
    await expect(page.getByText('Add MangaVerse to your Home Screen')).toHaveCount(0);
  }
  // W3.5: at phone width Sort and Content rating live in the bottom Filters sheet, not
  // inline. Open it once per case; the close behaviour under test is the Select's own.
  await page.getByRole('button', { name: /^Filters/ }).tap();
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Sort results' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('combobox', { name: 'Content rating' })).toBeVisible();
  // Let the results and the sheet's entry settle so the sample holds only the close.
  await page.waitForTimeout(800);
}

async function openOnboardingSelect(page: Page, name: 'Page fit' | 'App language') {
  // The account gate (owner decision 6d1280f9) turns a signed-out /onboarding
  // into the landing, so the select matrix signs in first and then walks the
  // signed-in Focused Flow; each case still pins one engine and one phone.
  await signInOnLanding(page);
  await openOnboarding(page);
  // Welcome, then Appearance, then Reading (Page fit) or Languages (App language).
  await clickContinue(page);
  await clickContinue(page);
  if (name === 'App language') await clickContinue(page);
  await expect(page.getByRole('combobox', { name })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(500);
}

type Engine = 'webkit' | 'chromium';

/**
 * Each test pins its engine and phone. Playwright cannot switch `browserName` per
 * describe, and the `webkit-mobile` project only matches the challenge smoke specs,
 * so the page comes from a browser launched for the engine the describe names.
 */
const engineTest = test.extend<{ engine: Engine }>({
  engine: ['chromium', { option: true }],
  page: async ({ engine, playwright, baseURL }, use) => {
    const browser = await playwright[engine].launch();
    const context = await browser.newContext({
      ...(engine === 'webkit'
        ? // As the webkit-mobile project: Playwright WebKit routes provider fetches
          // through the service worker, where `page.route` does not see them.
          { ...devices['iPhone 14 Pro'], serviceWorkers: 'block' as const }
        : devices['Pixel 7']),
      ...(baseURL === undefined ? {} : { baseURL }),
    });
    const page = await context.newPage();
    await use(page);
    await context.close();
    await browser.close();
  },
});

const ENGINES = [
  { name: 'WebKit iPhone', engine: 'webkit' },
  { name: 'Chromium phone', engine: 'chromium' },
] as const;

for (const { name: engineName, engine } of ENGINES) {
  engineTest.describe(`${engineName}: a Select closes once`, () => {
    engineTest.use({ engine });

    for (const name of ['Sort results', 'Content rating']) {
      for (const [how, dismiss] of SHEET_DISMISSALS) {
        engineTest(
          `Given the Search ${name} select open, When it is closed by ${how}, Then it exits once with no reopen frame and the next tap opens it once`,
          async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
            await openSearchFilters(page);
            const { frames } = await closeOnce(page, name, dismiss);
            await testInfo.attach('close-frames.json', {
              body: JSON.stringify(frames, null, 1),
              contentType: 'application/json',
            });
            expectSingleExit(frames);
            await expectNextTapOpensOnce(page, name);
          },
        );
      }
    }

    for (const name of ['Page fit', 'App language'] as const) {
      for (const [how, dismiss] of DISMISSALS) {
        engineTest(
          `Given the onboarding ${name} select open, When it is closed by ${how}, Then it exits once with no reopen frame and the next tap opens it once`,
          async ({ page }, testInfo) => {
            await openOnboardingSelect(page, name);
            const { frames } = await closeOnce(page, name, dismiss);
            await testInfo.attach('close-frames.json', {
              body: JSON.stringify(frames, null, 1),
              contentType: 'application/json',
            });
            expectSingleExit(frames);
            await expectNextTapOpensOnce(page, name);
          },
        );
      }
    }
  });
}
