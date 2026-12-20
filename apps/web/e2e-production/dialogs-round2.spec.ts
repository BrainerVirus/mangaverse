import { expect, type Locator, type Page } from '@playwright/test';

import {
  clickContinue,
  MANGADEX_APP_MANGA_ID,
  openOnboarding,
  signInOnLanding,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

test.describe.configure({ timeout: 90_000 });

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  reducedMotion: 'no-preference',
});

interface SheetFrame {
  panels: number;
  scrims: number;
  offset: number;
  dim: number;
  content: string;
}

declare global {
  interface Window {
    round2SheetFrames?: { read: () => SheetFrame[] };
    round2NoticeFrames?: { read: () => NoticeFrame[] };
    round2OfferUpdate?: () => void;
    round2BlockSnapshot?: boolean;
  }
}

async function startSheetFrames(page: Page, side: 'right' | 'bottom') {
  await page.evaluate((edge) => {
    const frames: SheetFrame[] = [];
    let nextFrame: number;
    const tick = () => {
      const panels = [...document.querySelectorAll<HTMLElement>('[data-sheet-popup]')].filter(
        (node) => node.getClientRects().length > 0,
      );
      const scrims = [...document.querySelectorAll<HTMLElement>('.glass-scrim')].filter(
        (node) => node.getClientRects().length > 0,
      );
      const [panel] = panels;
      const [scrim] = scrims;
      const rect = panel?.getBoundingClientRect();
      frames.push({
        panels: panels.length,
        scrims: scrims.length,
        offset: rect ? (edge === 'right' ? rect.right - innerWidth : rect.bottom - innerHeight) : 0,
        dim: scrim ? Number(getComputedStyle(scrim).opacity) : 0,
        content: panel?.textContent ?? '',
      });
      nextFrame = requestAnimationFrame(tick);
    };
    tick();
    window.round2SheetFrames = {
      read: () => {
        cancelAnimationFrame(nextFrame);
        return frames;
      },
    };
  }, side);
}

async function readSheetFrames(page: Page) {
  return page.evaluate(() => {
    if (!window.round2SheetFrames) throw new Error('Sheet sampling was not started');
    return window.round2SheetFrames.read();
  });
}

async function openSheet(
  page: Page,
  sheet: Locator,
  side: 'right' | 'bottom',
  open: () => Promise<void>,
) {
  await startSheetFrames(page, side);
  await open();
  await expect(sheet).toBeVisible();
  await sheet.evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((animation) => animation.finished));
  });
  const frames = await readSheetFrames(page);
  expect(frames[0]).toMatchObject({ panels: 0, scrims: 0 });
  expect(frames.at(-1)).toMatchObject({ panels: 1, scrims: 1 });
  for (const [index, frame] of frames.entries()) {
    expect(frame.panels).toBeLessThanOrEqual(1);
    expect(frame.scrims).toBeLessThanOrEqual(1);
    const prior = frames[index - 1];
    if (!prior) continue;
    expect(frame.panels).toBeGreaterThanOrEqual(prior.panels);
    expect(frame.scrims).toBeGreaterThanOrEqual(prior.scrims);
  }
}

async function expectSheetExit(page: Page, sheet: Locator, content: string, label: string) {
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.glass-scrim')).toHaveCount(0);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const frames = await readSheetFrames(page);
  await test.info().attach(`${label}-frames.json`, {
    body: JSON.stringify(frames),
    contentType: 'application/json',
  });
  expect(frames[0]?.panels).toBe(1);
  expect(frames[0]?.scrims).toBe(1);
  expect(frames[0]?.content).toContain(content);
  expect(frames.at(-1)).toMatchObject({ panels: 0, scrims: 0 });
  const exit = frames.filter(({ offset }) => offset > 2);
  expect(exit.length, 'at least one sampled slide-out frame').toBeGreaterThan(0);
  for (const [index, frame] of frames.entries()) {
    expect(frame.panels).toBeLessThanOrEqual(1);
    expect(frame.scrims).toBeLessThanOrEqual(1);
    if (frame.panels) expect(frame.content, `content on frame ${index}`).toBe(frames[0]?.content);
    const prior = frames[index - 1];
    if (!prior) continue;
    if (frame.panels) expect(frame.offset).toBeGreaterThanOrEqual(prior.offset - 2);
    expect(frame.dim).toBeLessThanOrEqual(prior.dim + 0.02);
    expect(frame.panels).toBeLessThanOrEqual(prior.panels);
    expect(frame.scrims).toBeLessThanOrEqual(prior.scrims);
  }
}

test('Given a provider update fails, When Details closes, Then the original content stays in the sheet through exit', async ({
  page,
  localQuickOnboarding,
  mockMangaDex,
}) => {
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library', { exact: true })).toBeVisible();
  await waitForPingQuiet(page);
  await routeMangaDex(page, 'feed', (route) =>
    route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' } }),
  );
  // The phone digest (W3.3) is a Review row whose sheet holds "Check for updates", so the
  // check starts from the inline digest at tablet width: opening the failure sheet over the
  // digest sheet would stack two panels and break this spec's one-panel invariant. The sheet
  // under test ("Provider unreachable") is a right Sheet at every width.
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto('/library');
  const updates = page.getByRole('region', { name: 'Library updates' });
  await updates.getByRole('button', { name: 'Check for updates' }).click();
  const action = page.getByRole('button', { name: 'Details', exact: true });
  await expect(action).toHaveCount(1, { timeout: 30_000 });
  const sheet = page.getByRole('dialog', { name: 'Provider unreachable' });
  await openSheet(page, sheet, 'right', () => action.tap());
  await startSheetFrames(page, 'right');
  await page.keyboard.press('Escape');
  await expectSheetExit(page, sheet, 'MangaDex could not be reached.', 'provider');
});

test('Given install steps are open, When dismissed with Escape, a scrim tap or Close, Then focus returns without a second sheet', async ({
  page,
  localQuickOnboarding,
}) => {
  const trigger = page.getByRole('button', { name: 'Add to Home Screen', exact: true });
  const sheet = page.getByRole('dialog', { name: 'Add to Home Screen' });
  const dismiss = async (method: 'escape' | 'scrim' | 'close', close: () => Promise<void>) => {
    await openSheet(page, sheet, 'bottom', () => trigger.tap());
    await startSheetFrames(page, 'bottom');
    await close();
    await expectSheetExit(page, sheet, 'Three quick steps in Safari.', method);
    await expect(trigger).toBeFocused();
  };
  await dismiss('escape', () => page.keyboard.press('Escape'));
  await dismiss('scrim', () => page.touchscreen.tap(20, 50));
  await dismiss('close', () => sheet.getByRole('button', { name: 'Close', exact: true }).tap());
});

const INSTALL = 'Add MangaVerse to your Home Screen';
const UPDATE = 'A new version is ready';
const PERSISTENCE = 'Saving locally failed';

interface NoticeFrame {
  counts: number[];
  stack: number;
  overlays: number;
}

async function startNoticeFrames(page: Page, labels: string[]) {
  await page.evaluate((titles) => {
    const frames: NoticeFrame[] = [];
    let nextFrame: number;
    const tick = () => {
      const selectors = '[data-alert-title], h1, h2';
      const headings = [...document.querySelectorAll(selectors)].filter(
        (node) => node.getClientRects().length > 0,
      );
      frames.push({
        counts: titles.map((title) => headings.filter((node) => node.textContent === title).length),
        stack: document.querySelectorAll('[data-app-notices]').length,
        overlays: [...document.querySelectorAll('[role="dialog"], .glass-scrim')].filter(
          (node) => node.getClientRects().length > 0,
        ).length,
      });
      nextFrame = requestAnimationFrame(tick);
    };
    tick();
    window.round2NoticeFrames = {
      read: () => {
        cancelAnimationFrame(nextFrame);
        return frames;
      },
    };
  }, labels);
}

async function readNoticeFrames(page: Page, label: string) {
  const frames = await page.evaluate(
    () =>
      new Promise<NoticeFrame[]>((resolve, reject) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (!window.round2NoticeFrames) reject(new Error('Notice sampling was not started'));
            else resolve(window.round2NoticeFrames.read());
          }),
        ),
      ),
  );
  await test.info().attach(`${label}-frames.json`, {
    body: JSON.stringify(frames),
    contentType: 'application/json',
  });
  expect(frames.length).toBeGreaterThan(2);
  for (const frame of frames) {
    expect(frame.stack).toBeLessThanOrEqual(1);
    expect(frame.overlays).toBe(0);
    expect(Math.max(...frame.counts)).toBeLessThanOrEqual(1);
  }
  return frames;
}

// Only the browser boundary is simulated. The real app still registers its update
// listeners, deduplicates waiting workers and renders/dismisses the shell prompt.
async function stubWaitingWorker(page: Page) {
  await page.addInitScript(() => {
    // Keep writes on the IndexedDB path that the quota test controls.
    Object.defineProperty(navigator, 'locks', { value: undefined });
    const parked = Object.assign(new EventTarget(), {
      scriptURL: new URL('/sw.js', location.origin).href,
      state: 'installing',
    });
    const registration = Object.assign(new EventTarget(), {
      waiting: null as typeof parked | null,
      installing: null as typeof parked | null,
      active: parked,
      update: async () => undefined,
    });
    const serviceWorker = Object.assign(new EventTarget(), {
      controller: parked,
      getRegistration: async () => registration,
    });
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorker });
    window.round2OfferUpdate = () => {
      registration.installing = parked;
      registration.waiting = parked;
      registration.dispatchEvent(new Event('updatefound'));
      parked.state = 'installed';
      parked.dispatchEvent(new Event('statechange'));
    };
  });
}

async function failSnapshotWrites(page: Page) {
  await page.evaluate(() => {
    window.round2BlockSnapshot = true;
    // oxlint-disable-next-line typescript/unbound-method -- preserve the receiver when forwarding unblocked transactions
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, options) {
      if (window.round2BlockSnapshot && mode === 'readwrite' && String(stores) === 'snapshots') {
        throw new DOMException('Test quota limit', 'QuotaExceededError');
      }
      return original.call(this, stores, mode, options);
    };
  });
}

test('Given storage, update and install notices stack, When requests repeat and the notices dismiss, Then each stays single and stays gone', async ({
  page,
}) => {
  await stubWaitingWorker(page);
  // The account gate (owner decision 6d1280f9) turns a signed-out /onboarding
  // into the landing. Sign in first; the notice/stack/dismissal invariants below
  // are unchanged and run on the signed-in setup the gate serves.
  await signInOnLanding(page);
  await openOnboarding(page);
  await clickContinue(page);
  await clickContinue(page);
  await clickContinue(page);
  await clickContinue(page);
  await clickContinue(page);
  await page.getByRole('button', { name: 'Open Library' }).click();
  await expect(page).toHaveURL(/\/library/);
  await page.goto('/settings/app');
  const notice = (title: string) =>
    page.locator('[data-alert]').filter({ has: page.getByText(title, { exact: true }) });
  const explicit = page.getByRole('switch', { name: 'Explicit content' });
  await expect(explicit).toBeEnabled();
  await expect(notice(INSTALL)).toBeVisible();
  await startNoticeFrames(page, [INSTALL, UPDATE, PERSISTENCE]);
  await page.evaluate(() => window.round2OfferUpdate?.());
  await expect(notice(UPDATE)).toBeVisible();
  await failSnapshotWrites(page);
  await explicit.tap();
  await expect(notice(PERSISTENCE)).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => window.round2OfferUpdate?.());
  const expectNoticeCounts = (count: number) =>
    Promise.all(
      [INSTALL, UPDATE, PERSISTENCE].map((title) => expect(notice(title)).toHaveCount(count)),
    );
  await expectNoticeCounts(1);

  await notice(UPDATE).getByRole('button', { name: 'Later' }).tap();
  await page.evaluate(() => window.round2OfferUpdate?.());
  await notice(INSTALL).getByRole('button', { name: 'Not now' }).tap();
  await page.evaluate(() => {
    window.round2BlockSnapshot = false;
  });
  await notice(PERSISTENCE).getByRole('button', { name: 'Retry' }).tap();
  await expectNoticeCounts(0);

  const frames = await readNoticeFrames(page, 'notices');
  expect(frames.some(({ counts }) => counts.every((count) => count === 1))).toBe(true);
  expect(frames.at(-1)?.counts).toEqual([0, 0, 0]);
  for (const index of [0, 1, 2]) {
    const first = frames.findIndex(({ counts }) => counts[index] === 1);
    const last = frames.findLastIndex(({ counts }) => counts[index] === 1);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(frames.slice(first, last + 1).every(({ counts }) => counts[index] === 1)).toBe(true);
  }
});

for (const status of [
  { title: 'Page not found', path: '/this/does/not/exist' },
  { title: 'Something went wrong', path: '/advanced/diagnostics' },
]) {
  test(`Given "${status.title}", When leaving for the library, Then the status page stays gone`, async ({
    page,
    noServiceWorkerOnboarding,
  }) => {
    if (status.path === '/advanced/diagnostics') {
      await page.route(/\/assets\/advanced\.diagnostics[^/]*\.js/, (route) =>
        route.fulfill({
          contentType: 'text/javascript',
          body: 'throw new Error("Test route failure");',
        }),
      );
    }
    await page.goto(status.path);
    const back = page.getByRole('link', { name: 'Back to library' });
    await expect(back).toBeVisible();
    await startNoticeFrames(page, [status.title, 'Library']);
    await back.tap();
    await expect(page.getByRole('heading', { name: 'Library', exact: true }).first()).toBeVisible();
    await expect(back).toHaveCount(0);
    const frames = await readNoticeFrames(page, status.title);
    expect(frames[0]?.counts).toEqual([1, 0]);
    expect(frames.at(-1)?.counts).toEqual([0, 1]);
    const firstWithoutStatus = frames.findIndex(({ counts }) => counts[0] === 0);
    expect(frames.slice(firstWithoutStatus).every(({ counts }) => counts[0] === 0)).toBe(true);
    expect(frames.some(({ counts }) => counts[0] === 1 && counts[1] === 1)).toBe(false);
  });
}
