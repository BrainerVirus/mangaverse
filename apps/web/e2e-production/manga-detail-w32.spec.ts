import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, test, waitForPingQuiet } from './helpers.js';

// W3.2 acceptance (proposal §3.5 + §4 m7/m9 + W3.2 row): first chapter row reach, sticky
// CTA thumb reach, two tab stops per chapter row, and the frame-sampled cover morph.
test.describe.configure({ timeout: 120_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const TITLE = 'Kuro no Shoukanshi';

interface MorphFrame {
  readonly dt: number;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly concurrent: number;
}

async function gotoDetail(page: Page): Promise<void> {
  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
}

test('Given a phone viewport, When the detail page loads, Then the first chapter row is within 1.5 screens', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoDetail(page);
  await waitForPingQuiet(page);

  const firstRow = page.locator('ol[aria-label="Chapters"] > li').first();
  await expect(firstRow).toBeVisible({ timeout: 30_000 });
  const box = await firstRow.boundingBox();
  const { top, scrollWidth, innerWidth } = await page.evaluate(() => ({
    top:
      window.scrollY +
      (document.querySelector('ol[aria-label="Chapters"] > li')?.getBoundingClientRect().top ?? 0),
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));

  expect(box).not.toBeNull();
  // 1.5 screens at 390x844 from the document top.
  expect(top).toBeLessThan(1.5 * 844);
  if (process.env.W32_EVIDENCE_DIR !== undefined) {
    await mkdir(process.env.W32_EVIDENCE_DIR, { recursive: true });
    await writeFile(
      join(process.env.W32_EVIDENCE_DIR, 'first-row.json'),
      JSON.stringify(
        { firstChapterRowTopPx: top, limitPx: 1.5 * 844, viewportHeight: 844 },
        null,
        2,
      ),
    );
  }
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth + 1);
});

/** The shell scrolls `<main>`, not the window: drive that scroller (or the document). */
async function scrollDetailTo(page: Page, where: 'top' | 'bottom'): Promise<void> {
  await page.evaluate((position) => {
    const scroller = document.querySelector('main') ?? document.scrollingElement;
    if (scroller === null) return;
    scroller.scrollTo(0, position === 'bottom' ? scroller.scrollHeight : 0);
  }, where);
}

test('Given a phone viewport, When the hero action scrolls off, Then the sticky CTA rises in thumb reach and leaves again at the top', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Shorter than 844 here, with a taller chapter panel: the one-chapter fixture page is too short
  // for the hero action to scroll off. The bar geometry is asserted against this height.
  const height = 560;
  await page.setViewportSize({ width: 390, height });
  await gotoDetail(page);
  await waitForPingQuiet(page);

  await page.addStyleTag({ content: '[role="tabpanel"] { min-height: 1200px }' });
  const sticky = page.locator('[data-detail-sticky-cta]');
  // Mounts lazily on first show (see StickyContinueCta): nothing to duplicate the hero action.
  await expect(sticky).toHaveCount(0);

  await scrollDetailTo(page, 'bottom');
  await expect(sticky).toHaveAttribute('data-state', 'open', { timeout: 10_000 });
  const barBox = await sticky.boundingBox();
  expect(barBox).not.toBeNull();
  // Thumb reach: in the bottom third of the viewport, fully on screen (above the bottom nav).
  expect(barBox!.y).toBeGreaterThan(height * 0.6);
  expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(height);

  await scrollDetailTo(page, 'top');
  await expect(sticky).toHaveAttribute('data-state', 'closed', { timeout: 10_000 });

  // The sticky bar is a real action: reopen it and follow it into the reader.
  await scrollDetailTo(page, 'bottom');
  await expect(sticky).toHaveAttribute('data-state', 'open', { timeout: 10_000 });
  await sticky.getByRole('button', { name: /^(Continue|Start reading) · Ch\./ }).click();
  await expect(page).toHaveURL(/\/reader\//, { timeout: 20_000 });
});

test('Given a chapter row, When tabbing through it, Then its stops are open, more actions and download', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoDetail(page);

  const firstRow = page.locator('ol[aria-label="Chapters"] > li').first();
  await expect(firstRow.getByRole('button')).toHaveCount(3);
  const open = firstRow.getByRole('button', { name: /^Open / });
  const overflow = firstRow.getByRole('button', { name: /^More actions for chapter/ });
  await open.focus();
  await expect(open).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(overflow).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(firstRow.getByRole('button', { name: /^Download chapter/ })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(open).toBeFocused();
});

test('Given a chapter row, When it is right-clicked or Shift+F10 is pressed, Then the same overflow menu opens without opening the chapter', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoDetail(page);
  await page.getByRole('tab', { name: 'Chapters' }).click();

  const firstRow = page.locator('ol[aria-label="Chapters"] > li').first();
  const open = firstRow.getByRole('button', { name: /^Open / });
  const overflow = firstRow.getByRole('button', { name: /^More actions for chapter/ });

  await overflow.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const overflowItems = await menu.getByRole('menuitem').allTextContents();
  expect(overflowItems.length).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await open.click({ button: 'right' });
  await expect(menu).toBeVisible();
  expect(await menu.getByRole('menuitem').allTextContents()).toEqual(overflowItems);
  await expect(page).toHaveURL(/\/manga\//);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await open.focus();
  await expect(open).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  expect(await menu.getByRole('menuitem').allTextContents()).toEqual(overflowItems);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
});

test.describe('touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  // iOS sends no `contextmenu` for a hold, so the timer alone must open the actions.
  test(
    'Given a chapter row on a phone, When it is held, Then its actions open, and only the download icon shows',
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }) => {
      await gotoDetail(page);
      const row = page.locator('ol[aria-label="Chapters"] > li').first();
      const open = row.getByRole('button', { name: /^Open / });
      const more = row.getByRole('button', { name: /^More actions for chapter/ });
      await open.scrollIntoViewIfNeeded();
      // Its scroll event lands a frame later, and any scroll cancels a hold.
      await page.waitForTimeout(300);
      expect((await row.locator('[data-chapter-menu]').boundingBox())!.width).toBeLessThanOrEqual(
        1,
      );
      const icon = (await row.getByRole('button', { name: /^Download chapter/ }).boundingBox())!;
      expect(Math.min(icon.width, icon.height)).toBeGreaterThanOrEqual(44);

      const press = (type: 'pointerdown' | 'pointerup' | 'click') =>
        open.dispatchEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerType: 'touch',
          isPrimary: true,
          detail: type === 'click' ? 1 : 0,
        });
      await press('pointerdown');
      await page.waitForTimeout(700);
      await press('pointerup');
      await press('click');
      const sheet = page.getByRole('dialog', { name: /^Chapter \S+ actions$/ });
      await expect(sheet.getByRole('button', { name: 'Mark read' })).toBeVisible();
      await expect(page).toHaveURL(/\/manga\//);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      // The way in for a screen reader and for a keyboard on a touch device.
      await more.focus();
      await page.keyboard.press('Enter');
      await expect(sheet).toBeVisible();
    },
  );
});

test('Given a card on Discover, When it is tapped, Then its cover morphs into the detail hero cover (frame-sampled)', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/discover');
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible({ timeout: 30_000 });

  const card = page.locator('[data-manga-card]').filter({ hasText: TITLE }).first();
  const sourceCover = card.locator(`[data-flip-id="${MANGADEX_APP_MANGA_ID}"]`);
  await expect(sourceCover).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () =>
        sourceCover.evaluate((element) => {
          const img = element.querySelector('img');
          return img?.complete === true && img.naturalWidth > 0;
        }),
      { timeout: 20_000 },
    )
    .toBe(true);
  const sourceBox = await sourceCover.boundingBox();
  expect(sourceBox).not.toBeNull();

  // Frame sampler (method): rAF deltas + hero-cover rect + how many elements changed their
  // inline transform since the previous frame (the concurrent-motion count), from the tap
  // until ~240 frames have been sampled. The morph window starts at the first frame that
  // sees the hero cover, so route-load frames are excluded from the budget math.
  await page.evaluate(() => {
    const store = window as unknown as { __morphFrames?: MorphFrame[]; __pressed?: DOMRect };
    const frames: MorphFrame[] = [];
    store.__morphFrames = frames;
    // The card's cover where it is pressed: the click may scroll the list first.
    document.addEventListener(
      'pointerdown',
      (event) => {
        const pressed = (event.target as Element).closest('[data-manga-card]');
        const cover = pressed?.querySelector('[data-flip-id]');
        if (cover) store.__pressed = cover.getBoundingClientRect();
      },
      { capture: true, once: true },
    );
    const previous = new Map<Element, string>();
    let last = performance.now();
    let heroSeen = false;
    const loop = (now: number): void => {
      const rect = document.querySelector('[data-detail-cover]')?.getBoundingClientRect();
      let concurrent = 0;
      for (const element of document.querySelectorAll<HTMLElement>('*')) {
        const transform = element.style.transform;
        if (previous.get(element) !== transform) {
          previous.set(element, transform);
          if (transform !== '' && transform !== 'none') concurrent += 1;
        }
      }
      frames.push({
        dt: now - last,
        concurrent,
        ...(rect === undefined ? {} : { x: rect.x, y: rect.y, w: rect.width, h: rect.height }),
      });
      // The hero's first frame can carry a timestamp from before the route commit that mounted it
      // (the commit ran while the frame was queued). Its next interval counts from here, so the
      // route load stays out of the morph; every later interval is timestamp to timestamp. The
      // loading skeleton's cover has no flip id, so it is not the hero yet.
      const hero = document.querySelector('[data-detail-cover][data-flip-id]') !== null;
      last = hero && !heroSeen ? Math.max(now, performance.now()) : now;
      heroSeen ||= hero;
      if (frames.length < 240) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });

  await card
    .getByRole('button', { name: /Kuro no Shoukanshi/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_200);

  const { frames, finalRect, pressed } = await page.evaluate(() => {
    const store = window as unknown as { __morphFrames?: MorphFrame[]; __pressed?: DOMRect };
    const rect = document.querySelector('[data-detail-cover]')?.getBoundingClientRect();
    return {
      frames: store.__morphFrames ?? [],
      pressed: store.__pressed && { x: store.__pressed.x, y: store.__pressed.y },
      finalRect:
        rect === undefined ? undefined : { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    };
  });
  expect(finalRect).toBeDefined();

  const withRect = frames.filter((frame) => frame.w !== undefined);
  const firstHero = withRect.findIndex(
    (frame) =>
      Math.abs((frame.w ?? 0) - finalRect!.w) > 0.5 ||
      Math.abs((frame.x ?? 0) - finalRect!.x) > 0.5,
  );
  expect(firstHero).toBeGreaterThanOrEqual(0);
  // The morph window ends once the rect settles at the final box for good.
  let settle = withRect.length;
  for (let i = firstHero; i < withRect.length; i += 1) {
    const settled = [0, 1, 2].every((offset) => {
      const frame = withRect[i + offset];
      return (
        frame !== undefined &&
        Math.abs((frame.w ?? 0) - finalRect!.w) <= 0.5 &&
        Math.abs((frame.x ?? 0) - finalRect!.x) <= 0.5
      );
    });
    if (settled) {
      settle = i;
      break;
    }
  }
  const morphFrames = withRect.slice(firstHero, settle);
  // It really travelled: intermediate frames sit away from the final box, between the
  // source card box and the hero box.
  expect(morphFrames.length).toBeGreaterThanOrEqual(4);
  // Distance on both axes: this card sits right below the hero slot at nearly its width, so the
  // travel is vertical and x/w alone stay within a few px of the final box.
  const travel = (frame: MorphFrame | undefined) =>
    Math.hypot((frame?.x ?? 0) - finalRect!.x, (frame?.y ?? 0) - finalRect!.y);
  const firstTravel = travel(morphFrames[0]);
  expect(firstTravel).toBeGreaterThan(8);
  // It starts on the card: the route commit must not use up the travel before the first paint.
  expect(firstTravel).toBeGreaterThan(
    0.9 * Math.hypot(pressed!.x - finalRect!.x, pressed!.y - finalRect!.y),
  );
  expect(firstTravel).toBeGreaterThan(travel(morphFrames.at(-1)));

  const deltas = morphFrames
    .slice(1)
    .map((frame) => frame.dt)
    .sort((a, b) => a - b);
  const median = deltas[Math.floor(deltas.length / 2)] ?? 0;
  const max = deltas[deltas.length - 1] ?? 0;
  const concurrent = Math.max(...morphFrames.map((frame) => frame.concurrent), 0);
  testInfo.annotations.push({
    type: 'morph-frames',
    description: `frames=${morphFrames.length} medianDt=${median.toFixed(2)}ms maxDt=${max.toFixed(2)}ms maxConcurrent=${concurrent} source=${JSON.stringify(sourceBox)} final=${JSON.stringify(finalRect)}`,
  });
  const evidence = JSON.stringify(
    {
      frames: morphFrames,
      medianDt: median,
      maxDt: max,
      maxConcurrent: concurrent,
      sourceBox,
      finalRect,
    },
    null,
    2,
  );
  await testInfo.attach('morph-frames.json', { body: evidence, contentType: 'application/json' });
  if (process.env.W32_EVIDENCE_DIR !== undefined) {
    await mkdir(process.env.W32_EVIDENCE_DIR, { recursive: true });
    await writeFile(join(process.env.W32_EVIDENCE_DIR, 'morph-frames.json'), evidence);
  }
  // 60fps budget, sampled headless: the median frame holds 16.7ms and no frame in the
  // morph window drops more than ~3 frames; at most 12 elements animate at once (m7+m8).
  expect(median).toBeLessThanOrEqual(17.5);
  expect(max).toBeLessThanOrEqual(50);
  expect(concurrent).toBeLessThanOrEqual(12);
});

test('Given a morph in flight, When the user goes back, Then it cancels cleanly with no errors', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/discover');
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible({ timeout: 30_000 });
  const card = page.locator('[data-manga-card]').filter({ hasText: TITLE }).first();
  await expect(card.locator(`[data-flip-id="${MANGADEX_APP_MANGA_ID}"]`)).toBeVisible({
    timeout: 30_000,
  });
  await card
    .getByRole('button', { name: /Kuro no Shoukanshi/ })
    .first()
    .click();
  await page.waitForTimeout(70);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-detail-cover]')).toHaveCount(0);
  expect(errors.filter((message) => /flip|gsap/i.test(message))).toEqual([]);
});
