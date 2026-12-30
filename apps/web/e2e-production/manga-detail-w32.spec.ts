import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, test, waitForPingQuiet } from './helpers.js';

// W3.2 acceptance (proposal §3.5 + §4 m7/m9 + W3.2 row): first chapter row reach, sticky
// CTA thumb reach, two tab stops per chapter row, and the cover travel.
test.describe.configure({ timeout: 120_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const TITLE = 'Kuro no Shoukanshi';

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

interface CoverFlight {
  readonly from: string;
  readonly to: string;
  /** How strongly the lifted picture shows as the flight starts; "0" is a flight nobody sees. */
  readonly shown: string;
}

/** Every flight of the travelling cover since the page opened, as the browser was asked to run it. */
async function recordFlights(page: Page) {
  await page.addInitScript(() => {
    const store = window as unknown as { __flights: { from: string; to: string; shown: string }[] };
    store.__flights = [];
    // oxlint-disable-next-line typescript/unbound-method -- called back with its element below
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if (typeof options === 'object' && options.pseudoElement?.includes('group(cover-travel)')) {
        const [from, to] = frames as Keyframe[];
        if (from?.['transform'] === undefined) return animate.call(this, frames, options);
        const box = (frame: Keyframe | undefined) =>
          `${frame?.['transform']} ${frame?.['width']} ${frame?.['height']}`;
        const { opacity } = getComputedStyle(this, '::view-transition-old(cover-travel)');
        store.__flights.push({ from: box(from), to: box(to), shown: opacity });
      }
      return animate.call(this, frames, options);
    };
  });
  return () =>
    page.evaluate(() => (window as unknown as { __flights: CoverFlight[] }).__flights.slice());
}

async function boxOf(cover: Locator) {
  const box = await cover.boundingBox();
  if (box === null) throw new Error('The cover is not on screen.');
  return `translate(${box.x}px, ${box.y}px) ${box.width}px ${box.height}px`;
}

test('Given a card on Discover, When its title, a chapter and Back twice follow, Then the cover travels each way and lands where the page shows it', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  const flights = await recordFlights(page);
  await page.goto('/discover');
  const card = page.locator('[data-manga-card]').filter({ hasText: TITLE }).first();
  const cardCover = card.locator(`[data-flip-id="${MANGADEX_APP_MANGA_ID}"]`);
  await expect(cardCover).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(() => cardCover.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  // Where the cover is when it is pressed: the click may scroll the list first.
  await page.evaluate(() => {
    document.addEventListener(
      'pointerdown',
      (event) => {
        const cover = (event.target as Element)
          .closest('[data-manga-card]')
          ?.querySelector('[data-flip-id]');
        const box = cover?.getBoundingClientRect();
        const store = window as unknown as { __pressed: string };
        store.__pressed = `translate(${box?.x}px, ${box?.y}px) ${box?.width}px ${box?.height}px`;
      },
      { capture: true, once: true },
    );
  });

  await card
    .getByRole('button', { name: /Kuro no Shoukanshi/ })
    .first()
    .click();
  const hero = page.locator('[data-detail-cover][data-flip-id]');
  const read = page.getByRole('button', { name: /^(Start|Continue) reading/ }).first();
  await expect(read).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await flights()).length).toBe(1);
  // On phones the art ends above its box; the cover lands on the art.
  const onHero = await boxOf(hero.locator('img').first());
  const onCard = await page.evaluate(() => (window as unknown as { __pressed: string }).__pressed);
  expect((await flights())[0]).toEqual({ from: onCard, to: onHero, shown: '1' });

  await read.click();
  const reader = page.locator('[data-reader-shell]');
  await expect(reader).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await flights()).length).toBe(2);
  const onReader = await boxOf(reader);
  expect((await flights())[1]).toEqual({ from: onHero, to: onReader, shown: '1' });

  await page.goBack();
  await expect.poll(async () => (await flights()).length).toBe(3);
  expect((await flights())[2]).toEqual({ from: onReader, to: onHero, shown: '1' });

  await page.goBack();
  await expect.poll(async () => (await flights()).length).toBe(4);
  expect((await flights())[3]).toEqual({ from: onHero, to: await boxOf(cardCover), shown: '1' });
});

test('Given a cover in flight, When a button under it is pressed, Then the button answers at once', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  const flights = await recordFlights(page);
  await page.goto('/discover');
  const card = page.locator('[data-manga-card]').filter({ hasText: TITLE }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  // The flight held open, so the press surely comes while the cover is over the page.
  await page.evaluate(() => {
    // oxlint-disable-next-line typescript/unbound-method -- called back with its element below
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const running = animate.call(this, frames, options);
      if (typeof options === 'object' && options.pseudoElement?.includes('cover-travel')) {
        running.pause();
        running.currentTime = 120;
      }
      return running;
    };
  });
  await card
    .getByRole('button', { name: /Kuro no Shoukanshi/ })
    .first()
    .click();
  await expect.poll(async () => (await flights()).length, { timeout: 30_000 }).toBe(1);
  const back = await page.locator('[data-detail-top-bar] button').first().boundingBox();
  await page.mouse.click(back!.x + back!.width / 2, back!.y + back!.height / 2);
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible({ timeout: 30_000 });
});

test('Given reduced motion, When a card is opened, Then nothing travels', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const flights = await recordFlights(page);
  await page.goto('/discover');
  const card = page.locator('[data-manga-card]').filter({ hasText: TITLE }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card
    .getByRole('button', { name: /Kuro no Shoukanshi/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  expect(await flights()).toEqual([]);
});

test('Given a cover in flight, When the user goes back, Then it cancels cleanly with no errors', async ({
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
  expect(errors).toEqual([]);
});
