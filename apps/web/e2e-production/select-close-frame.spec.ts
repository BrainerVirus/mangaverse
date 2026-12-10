import { devices, expect, type Page } from '@playwright/test';

import { clickContinue, test } from './helpers.js';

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

/** A tap on the page heading, away from the trigger and the popup. */
async function tapOutside(page: Page) {
  const box = await page.locator('main h1').first().boundingBox();
  if (box === null) throw new Error('no heading to tap outside the popup');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

const DISMISSALS = [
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
  ['an outside tap', (page: Page) => tapOutside(page)],
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
] as const;

async function closeOnce(page: Page, name: string, dismiss: (typeof DISMISSALS)[number][1]) {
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
  await expect(page.getByRole('combobox', { name: 'Sort results' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('combobox', { name: 'Content rating' })).toBeVisible();
  // Let the results and the install banner settle so the sample holds only the close.
  await page.waitForTimeout(800);
}

async function openReadingStep(page: Page) {
  await page.goto('/onboarding');
  const direction = page.getByRole('combobox', { name: 'Reading direction' });
  for (let step = 0; step < 4 && !(await direction.isVisible()); step += 1) {
    await clickContinue(page);
    await page.waitForTimeout(400);
  }
  await expect(direction).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('combobox', { name: 'Page layout' })).toBeVisible();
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
    const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 14 Pro'];
    const { defaultBrowserType: _chromium, ...pixel } = devices['Pixel 7'];
    const browser = await playwright[engine].launch();
    const context = await browser.newContext({
      ...(engine === 'webkit'
        ? // As the webkit-mobile project: Playwright WebKit routes provider fetches
          // through the service worker, where `page.route` does not see them.
          { ...iphone, serviceWorkers: 'block' as const }
        : pixel),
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
      for (const [how, dismiss] of DISMISSALS) {
        engineTest(`Given the Search ${name} select open, When it is closed by ${how}, Then it exits once with no reopen frame and the next tap opens it once`, async ({
          page,
          quickOnboarding,
          mockMangaDex,
        }, testInfo) => {
          await openSearchFilters(page);
          const { frames } = await closeOnce(page, name, dismiss);
          await testInfo.attach('close-frames.json', {
            body: JSON.stringify(frames, null, 1),
            contentType: 'application/json',
          });
          expectSingleExit(frames);
          await expectNextTapOpensOnce(page, name);
        });
      }
    }

    for (const name of ['Reading direction', 'Page layout']) {
      for (const [how, dismiss] of DISMISSALS) {
        engineTest(`Given the onboarding ${name} select open, When it is closed by ${how}, Then it exits once with no reopen frame and the next tap opens it once`, async ({
          page,
        }, testInfo) => {
          await openReadingStep(page);
          const { frames } = await closeOnce(page, name, dismiss);
          await testInfo.attach('close-frames.json', {
            body: JSON.stringify(frames, null, 1),
            contentType: 'application/json',
          });
          expectSingleExit(frames);
          await expectNextTapOpensOnce(page, name);
        });
      }
    }
  });
}
