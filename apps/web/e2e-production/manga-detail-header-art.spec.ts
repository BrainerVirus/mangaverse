import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

import {
  fixturesDir,
  grayscalePng,
  MANGADEX_APP_MANGA_ID,
  stubCapableHardware,
  switchToSpanish,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { observeLayoutShift, readShifts } from './loading-shift.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

// #772, Option A: on a phone the cover is the title page's art and fades into the theme's page.
test.describe.configure({ timeout: 180_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const PHONE = { width: 390, height: 844 };
const NAV_HEIGHT = 56;
const TOP_BAR = 56;
const LONG_TITLE =
  'The Clockwork Academy’s Laziest Wizard: A Disgraced Noble Became a Teacher and Was Secretly the Hero of the Strongest Order All Along';
const SHOTS = process.env.HEADER_ART_SHOTS_DIR;
/** A real cover for the screenshots; the assertions use flat white and black ones. */
const COVER_FILE = process.env.HEADER_ART_COVER;

const THEMES = [
  'Hanko Pop',
  'Sumi & Tone',
  'Sumi Glass',
  'Gekiga',
  'Shōjo Bloom',
  'Neon Yatai',
  'Mecha Draft',
] as const;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await mkdir(SHOTS, { recursive: true });
  const engine = page.context().browser()?.browserType().name() ?? 'browser';
  await page.screenshot({ path: join(SHOTS, `${engine}-${name}.png`) });
}

/** An iPhone gets the one-time install strip above the page; these specs look at the page itself. */
async function dismissInstallStrip(page: Page): Promise<void> {
  if (page.context().browser()?.browserType().name() !== 'webkit') return;
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByText('Add MangaVerse to your Home Screen')).toHaveCount(0);
}

/** Serves the recorded title under a long name. */
async function serveLongTitle(page: Page, until?: Promise<void>): Promise<void> {
  const detail = JSON.parse(readFileSync(`${fixturesDir}/detail.json`, 'utf8')) as {
    data: { attributes: { title: Record<string, string>; altTitles: Record<string, string>[] } };
  };
  detail.data.attributes.title = { en: LONG_TITLE };
  detail.data.attributes.altTitles = [{ ja: '黒の召喚士' }, { fr: 'Le Sorcier le plus paresseux' }];
  await routeMangaDex(page, 'detail', async (route, url) => {
    if (!/\/manga\/[^/?]+(\?|$)/.test(url)) return route.fallback();
    await until;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(detail),
    });
  });
}

async function serveCover(page: Page, body: Buffer, until?: Promise<void>): Promise<void> {
  await routeMangaDexImages(page, 'covers', async (route) => {
    await until;
    await route.fulfill({ status: 200, contentType: 'image/png', body });
  });
}

const artCover = (): Buffer =>
  COVER_FILE === undefined ? grayscalePng(256, 384, 0x60) : readFileSync(COVER_FILE);

async function openTitle(page: Page): Promise<void> {
  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-detail-cover] img')).toBeVisible({ timeout: 30_000 });
  await waitForPingQuiet(page);
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect).not.toBeNull();
  return rect!;
}

const titleLines = (page: Page): Promise<number> =>
  page.locator('h1').evaluate((heading) => {
    const style = getComputedStyle(heading);
    const inner = heading.clientHeight - Number.parseFloat(style.paddingBottom);
    return Math.round(inner / Number.parseFloat(style.lineHeight));
  });

const primaryAction = (page: Page): Locator =>
  page.locator('[data-detail-reading-action]').getByRole('button');

async function scrollMain(page: Page, top: number): Promise<void> {
  await page.evaluate((position) => document.querySelector('main')?.scrollTo(0, position), top);
}

/** The fixture has one chapter; a taller panel gives the bars room to stick in. */
async function growChapters(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[role="tabpanel"] { min-height: 1600px }' });
}

test('@webkit Given a long title at 390x844, Then the art bleeds to the edges and the title, main action and tabs are on the first screen', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await page.setViewportSize(PHONE);
  await serveLongTitle(page);
  await serveCover(page, artCover());
  await openTitle(page);

  const fold = PHONE.height - NAV_HEIGHT;
  const art = await box(page.locator('[data-detail-cover]'));
  expect(art).toMatchObject({ x: 0, y: 0, width: PHONE.width });
  expect(art.height).toBeGreaterThan(400);
  expect(await titleLines(page)).toBe(3);

  const tabs = page.getByRole('tablist', { name: 'Manga details' });
  const inView = async () => {
    const heading = await box(page.locator('h1'));
    const action = await box(primaryAction(page));
    const list = await box(tabs);
    expect(heading.y).toBeGreaterThanOrEqual(TOP_BAR);
    expect(action.y).toBeGreaterThanOrEqual(heading.y + heading.height);
    expect(list.y).toBeGreaterThanOrEqual(action.y + action.height);
    expect(list.y + list.height).toBeLessThanOrEqual(fold);
    return { action, list };
  };
  await inView();
  await shot(page, 'long-title');

  // Saving a title fills its heart and moves nothing: its reading facts are in the About tab.
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByRole('button', { name: 'In library' })).toBeVisible();
  await expect(page.locator('[data-detail-facts]')).toHaveCount(0);
  const before = await inView();
  await shot(page, 'long-title-library');

  // The title is a disclosure: it unfolds over the art, and what follows it stays put.
  const toggle = page.getByRole('button', { name: `Full title: ${LONG_TITLE}` });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await titleLines(page)).toBeGreaterThan(3);
  await expect(page.locator('h1')).toHaveCSS('-webkit-line-clamp', 'none');
  expect((await box(page.locator('h1'))).y).toBeGreaterThanOrEqual(TOP_BAR);
  const after = await inView();
  expect(Math.abs(after.action.y - before.action.y)).toBeLessThanOrEqual(1);
  await shot(page, 'long-title-expanded');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  expect(await titleLines(page)).toBe(3);
});

test('@webkit Given a phone, When the title scrolls away, Then a solid bar shows it on one line and the tabs stick under it', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await page.setViewportSize(PHONE);
  await serveLongTitle(page);
  await serveCover(page, artCover());
  await openTitle(page);
  await growChapters(page);

  const bar = page.locator('[data-detail-top-bar]');
  const surface = page.locator('[data-detail-top-surface]');
  const barTitle = page.locator('[data-detail-bar-title]');
  const back = page.getByRole('button', { name: 'Back' });
  const backAtRest = await box(back);
  // At rest it hangs 20px under the screen's edge; in the bar it is centred.
  expect(backAtRest.y).toBe(20);
  await expect(bar).not.toHaveAttribute('data-collapsed', '');
  await expect(surface).toHaveCSS('opacity', '0');
  await expect(barTitle).toHaveCSS('opacity', '0');

  // Between the title leaving and the tabs arriving: the bar alone.
  const heading = await box(page.locator('h1'));
  await scrollMain(page, heading.y + heading.height - TOP_BAR + 4);
  await expect(bar).toHaveAttribute('data-collapsed', '');
  await expect(surface).toHaveCSS('opacity', '1');
  await expect(barTitle).toHaveCSS('opacity', '1');
  const canvas = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await expect(surface).toHaveCSS('background-color', canvas);
  expect(await box(surface)).toMatchObject({ x: 0, y: 0, width: PHONE.width, height: TOP_BAR });
  expect((await box(barTitle)).height).toBeLessThan(32);
  await expect.poll(() => box(back)).toEqual({ ...backAtRest, y: 6 });
  await shot(page, 'collapsed');

  await scrollMain(page, 900);
  const tabsBar = page.locator('[data-detail-tabs-bar]');
  await expect(tabsBar).toHaveAttribute('data-stuck', '');
  expect((await box(tabsBar)).y).toBeCloseTo(TOP_BAR, 0);
  await shot(page, 'collapsed-tabs');

  await scrollMain(page, 0);
  await expect(bar).not.toHaveAttribute('data-collapsed', '');
  await expect(tabsBar).not.toHaveAttribute('data-stuck', '');
  await expect(surface).toHaveCSS('opacity', '0');
});

test('@webkit Given tabs below the fold, When one jump takes them past the top edge, Then they stick on their own background', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await serveLongTitle(page);
  await serveCover(page, artCover());
  await page.setViewportSize({ width: 320, height: 568 });
  await openTitle(page);
  // In the library, so the wide sizes below have their reading facts too.
  await page.getByRole('button', { name: 'Add to library' }).click();
  await waitForPingQuiet(page);

  const tabsBar = page.locator('[data-detail-tabs-bar]');
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 568, height: 320 },
    { width: 667, height: 375 },
    { width: 844, height: 390 },
  ]) {
    const label = `${viewport.width}x${viewport.height}`;
    await page.setViewportSize(viewport);
    await openTitle(page);
    await growChapters(page);
    // The point is the jump, so the tabs start under the fold at every size.
    await page.addStyleTag({ content: '[data-detail-synopsis] { min-height: 260px }' });
    const fold = await box(page.locator('main'));
    expect((await box(tabsBar)).y, label).toBeGreaterThan(fold.y + fold.height);
    await expect(tabsBar).not.toHaveAttribute('data-stuck', '');

    // One step: the bar is never on screen between the two positions.
    await scrollMain(page, 900);
    await expect(tabsBar, label).toHaveAttribute('data-stuck', '');
    await expect(page.locator('[data-detail-stuck-surface]'), label).toHaveCSS('opacity', '1');
    const phone = viewport.width < 600;
    expect((await box(tabsBar)).y, label).toBeCloseTo(phone ? TOP_BAR : 0, 0);
    if (phone) {
      await expect(page.locator('[data-detail-top-bar]'), label).toHaveAttribute(
        'data-collapsed',
        '',
      );
    }
    await shot(page, `jump-${label}`);

    await scrollMain(page, 0);
    await expect(tabsBar, label).not.toHaveAttribute('data-stuck', '');
  }
});

test('@webkit Given a phone turned to landscape and back, When the page scrolls under the title bar, Then the tabs and the reading action still follow its edge', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await page.setViewportSize(PHONE);
  await serveLongTitle(page);
  await serveCover(page, artCover());
  await openTitle(page);
  await growChapters(page);
  const tabsBar = page.locator('[data-detail-tabs-bar]');
  const controls = page.locator('[data-detail-controls-slot] > *');
  await expect(controls).toHaveCount(0);
  await page.setViewportSize({ width: PHONE.height, height: PHONE.width });
  await expect(controls).not.toHaveCount(0);
  await page.setViewportSize(PHONE);
  await expect(controls).toHaveCount(0);
  await scrollMain(page, 0);

  // Both stop 20px below the screen's top, so under the 56px bar. A landscape observer
  // left behind watches the screen's top instead, and would call them visible there.
  const action = await box(primaryAction(page));
  const stickyAction = page.locator('[data-detail-sticky-cta]');
  await scrollMain(page, action.y + action.height + 200);
  await expect(stickyAction).toBeVisible();
  await scrollMain(page, action.y + action.height - 20);
  await page.waitForTimeout(500);
  await expect.soft(stickyAction).toBeVisible();

  await scrollMain(page, 0);
  const tabs = await box(tabsBar);
  await scrollMain(page, tabs.y + 200);
  await expect(tabsBar).toHaveAttribute('data-stuck', '');
  await scrollMain(page, tabs.y - 20);
  await page.waitForTimeout(500);
  await expect(tabsBar).toHaveAttribute('data-stuck', '');
});

test('Given a slow source and a slower cover, When the title and its art arrive, Then nothing moves', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize(PHONE);
  let showCover = (): void => {};
  let showTitle = (): void => {};
  await serveLongTitle(page, new Promise((resolve) => (showTitle = resolve)));
  await serveCover(page, artCover(), new Promise((resolve) => (showCover = resolve)));
  await observeLayoutShift(page);
  await page.goto(MANGA_PATH);
  const back = page.getByRole('button', { name: 'Back' });
  await expect(back).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('region', { name: 'Manga details' })).toHaveAttribute(
    'aria-busy',
    'true',
  );
  await page.waitForTimeout(800);
  const places = async () => ({
    back: await box(back),
    art: await box(page.locator('[data-detail-cover]')),
    actions: await box(page.locator('[data-detail-actions]')),
  });
  const skeleton = await places();
  await shot(page, 'skeleton');

  showTitle();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 40_000 });
  await expect(primaryAction(page)).toBeVisible();
  await waitForPingQuiet(page);
  expect(await places()).toEqual(skeleton);
  const tabs = page.locator('[data-detail-tabs-bar]');
  const withoutArt = await box(tabs);
  await expect(page.locator('[data-detail-cover] img')).toHaveCount(0);

  showCover();
  await expect(page.locator('[data-detail-cover] img')).toBeVisible({ timeout: 30_000 });
  await waitForPingQuiet(page);
  expect(await places()).toEqual(skeleton);
  expect(await box(tabs)).toEqual(withoutArt);
  expect(await readShifts(page)).toEqual([]);
});

test('Given the source name arrives after the title, Then it moves nothing on its line at 320, 360 and 390px', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize(PHONE);
  await serveCover(page, artCover());
  await openTitle(page);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(
    page.locator('[data-detail-actions]').getByRole('button', { name: 'In library' }),
  ).toBeVisible();
  await waitForPingQuiet(page);

  const source = page.locator('[data-detail-source]');
  await expect(source).toContainText('MangaDex');
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: PHONE.height });
    // The line before its text, with it, and with a name longer than the screen.
    const layouts = await source.evaluate((line) => {
      const summary = line.closest('[data-detail-summary]')!;
      const text = line.textContent ?? '';
      const measure = (value: string) => {
        line.textContent = value;
        return [
          ...summary.querySelectorAll('h1, [data-detail-source], [data-detail-source] ~ div *'),
        ]
          .map((element) => element.getBoundingClientRect())
          .map(({ x, y, width: w, height }) => [x, y, w, height].map(Math.round).join(' '));
      };
      return [measure(''), measure('A source name '.repeat(12)), measure(text)];
    });
    // The title and the source line.
    expect(layouts[0]).toHaveLength(2);
    expect(layouts[1], `${width}px, long name`).toEqual(layouts[0]);
    expect(layouts[2], `${width}px, name`).toEqual(layouts[0]);
  }
});

type DownloadsRead = 'held' | 'failed';

/**
 * Stops the saved-downloads read on its way to the data host: held until `release`, or failed
 * first with its retry held. The page only gets an answer when the test says so.
 */
async function stopDownloadsRead(page: Page): Promise<{
  arm: (mode: DownloadsRead) => Promise<void>;
  release: () => Promise<void>;
}> {
  await page.addInitScript(() => {
    const post = Reflect.get(MessagePort.prototype, 'postMessage') as (...args: unknown[]) => void;
    const held: (() => void)[] = [];
    let mode = localStorage.getItem('e2e-downloads-read');
    MessagePort.prototype.postMessage = function (this: MessagePort, ...args: [never, never]) {
      const message = args[0] as { method?: string } | null;
      if (mode === null || message?.method !== 'listDownloadsForManga') {
        return post.apply(this, args);
      }
      document.documentElement.dataset.downloadsRead = mode;
      if (mode === 'failed') {
        mode = 'held';
        return post.call(this, { ...message, method: 'e2eNoSuchProcedure' });
      }
      held.push(() => post.apply(this, args));
    };
    Object.assign(window, {
      releaseDownloads: () => {
        mode = null;
        for (const send of held.splice(0)) send();
      },
    });
  });
  return {
    arm: (mode) =>
      page.evaluate((value) => localStorage.setItem('e2e-downloads-read', value), mode),
    release: () =>
      page.evaluate(() =>
        (window as unknown as { releaseDownloads: () => void }).releaseDownloads(),
      ),
  };
}

test('Given the saved-downloads read is slow or fails, Then the saved title does not wait for it and its late answer moves nothing at any width', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveCover(page, artCover());
  await observeLayoutShift(page);
  const downloads = await stopDownloadsRead(page);
  await openTitle(page);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await page.getByRole('button', { name: 'More actions for chapter 1' }).click();
  await page.getByRole('menuitem', { name: 'Download', exact: true }).click();
  const badge = page.locator('[data-detail-header]').getByLabel('1 of 1 chapter offline');
  await expect(badge).toBeVisible({ timeout: 60_000 });
  await waitForPingQuiet(page);

  const places = () =>
    page
      .locator(
        '[data-detail-summary], [data-detail-summary] *, [data-detail-cover], [data-detail-actions], [data-slot="fact"], [data-detail-synopsis], [data-detail-tabs-bar], li[data-position]',
      )
      .evaluateAll((elements) =>
        elements.map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          const name = element.getAttributeNames().find((key) => key.startsWith('data-'));
          return `${element.tagName} ${name} ${[x, y, width, height].map(Math.round).join(' ')}`;
        }),
      );

  for (const mode of ['held', 'failed'] as const) {
    await downloads.arm(mode);
    for (const width of [320, 360, 390, 667, 834, 1440]) {
      const label = `${mode}, ${width}px`;
      await page.setViewportSize({ width, height: 844 });
      await page.goto(MANGA_PATH);
      // The read never answers here, so a title that waits for it never shows.
      await expect(page.getByRole('heading', { level: 1 }), label).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('[data-detail-cover] img')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-downloads-read', 'held');
      await waitForPingQuiet(page);
      await expect(badge).toHaveCount(0);
      await page.locator('[data-detail-source]').evaluate((line) => {
        line.textContent = 'A source name '.repeat(12);
      });
      // The swapped name may wrap on a wide page: let that shift report before counting.
      await page.waitForTimeout(300);
      const before = await places();
      const shifts = (await readShifts(page)).length;

      await downloads.release();
      await expect(badge, label).toBeVisible();
      if (width >= 600) {
        await expect(page.locator('[data-detail-facts]')).toContainText('1 of 1 chapter offline');
      }
      await page.waitForTimeout(300);
      expect.soft(await places(), label).toEqual(before);
      expect.soft((await readShifts(page)).slice(shifts), label).toEqual([]);
      await shot(page, `late-downloads-${mode}-${width}`);
    }
  }
});

/** Serves two chapters whose page images never load, so a download ends failed. */
async function serveTwoFailingChapters(page: Page): Promise<void> {
  const feed = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8')) as {
    data: { id: string; attributes: Record<string, unknown> }[];
  };
  const first = feed.data[0]!;
  const second = {
    ...first,
    id: 'e2e00000-0000-4000-8000-000000000099',
    attributes: { ...first.attributes, chapter: '2', title: 'Second Chapter' },
  };
  await routeMangaDex(page, 'feed', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...feed, data: [first, second], total: 2 }),
    }),
  );
  await routeMangaDexImages(page, 'pages', (route) => route.abort('failed'));
}

test('Given a failed download in German, When the saved downloads land late, Then no chapter row moves at 320, 360, 390 and 430px', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveCover(page, artCover());
  await serveTwoFailingChapters(page);
  const downloads = await stopDownloadsRead(page);
  await openTitle(page);
  await page.getByRole('button', { name: 'Add to library' }).click();
  await page.getByRole('button', { name: 'More actions for chapter 1' }).click();
  await page.getByRole('menuitem', { name: 'Download', exact: true }).click();
  const rows = page.locator('li[data-position]');
  const row = rows.filter({ hasText: 'The Summoner' });
  await expect(row.getByText('Download failed', { exact: true })).toBeVisible({ timeout: 60_000 });
  await page.goto('/settings/app');
  await page.getByRole('combobox', { name: 'Locale' }).click();
  await page.getByRole('option', { name: 'German', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await waitForPingQuiet(page);

  // The title's width is left out: it gives way to the badge on its own line.
  const places = () =>
    rows.evaluateAll((items) =>
      items.map((item) =>
        [item, item.querySelector('button')!, item.querySelector('[id^="chapter-title-"]')!].map(
          (element) => {
            const { x, y, height } = element.getBoundingClientRect();
            return [x, y, height].map((value) => value.toFixed(1)).join(' ');
          },
        ),
      ),
    );
  const openHeld = async (width: number) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(MANGA_PATH);
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await expect(page.locator('[data-detail-cover] img')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-downloads-read', 'held');
    await waitForPingQuiet(page);
    await expect(row.getByText(/fehlgeschlagen/i)).toHaveCount(0);
  };
  const badge = row.locator('[id^="chapter-download-"]');
  const press = row.locator('button').first();

  await downloads.arm('held');
  for (const width of [320, 360, 390, 430]) {
    const label = `${width}px`;
    await openHeld(width);
    const before = await places();
    await downloads.release();
    await expect(row.getByText(/fehlgeschlagen/i).filter({ visible: true }), label).toBeVisible();
    await page.waitForTimeout(300);
    expect.soft(await places(), label).toEqual(before);
    await expect.soft(row.getByText('Fehlgeschlagen', { exact: true }), label).toBeVisible();
    await expect.soft(press, label).toHaveAccessibleDescription(/Der Download ist fehlgeschlagen$/);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), label).toBe(width);
    expect.soft(await page.locator('main').evaluate((main) => main.scrollWidth), label).toBe(width);
    await shot(page, `late-failed-${width}`);

    if (width !== 320) continue;
    // A label longer than any translation is cut, never wrapped or pushed out of the row.
    await row.getByText('Fehlgeschlagen', { exact: true }).evaluate((text) => {
      text.textContent = 'Ein langes Wort '.repeat(4).slice(0, 60);
    });
    expect(await places(), 'long label').toEqual(before);
    const [inner, outer] = [await box(badge), await box(press)];
    expect(inner.x).toBeGreaterThanOrEqual(outer.x);
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  }

  // From the tablet class the badge has room for its full text and drops the icon.
  await openHeld(600);
  await downloads.release();
  await expect(badge.getByText('Der Download ist fehlgeschlagen')).toBeVisible();
  await expect(badge.getByText('Fehlgeschlagen', { exact: true })).toBeHidden();
  await expect(badge.locator('svg')).toBeHidden();
});

/** The lowest contrast between `target`'s ink and any pixel actually painted behind it. */
async function worstContrast(page: Page, target: Locator): Promise<number> {
  const ink = await target.evaluate((element) => getComputedStyle(element).color);
  const clip = await box(target);
  const hide = await page.addStyleTag({
    content: '[data-detail-summary] * { color: transparent !important }',
  });
  const image = (await page.screenshot({ clip })).toString('base64');
  await hide.evaluate((style) => (style as HTMLStyleElement).remove());
  return page.evaluate(
    async ({ source, color }) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${source}`;
      await picture.decode();
      const canvas = document.createElement('canvas');
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const luminance = (r: number, g: number, b: number) => {
        const [lr, lg, lb] = [r, g, b].map((value) => {
          const c = value / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
      };
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      const text = luminance(r!, g!, b!);
      context.drawImage(picture, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let worst = 21;
      for (let i = 0; i < data.length; i += 4) {
        const behind = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
        const ratio = (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
        worst = Math.min(worst, ratio);
      }
      return worst;
    },
    { source: image, color: ink },
  );
}

for (const [name, shade] of [
  ['white', 0xff],
  ['black', 0x00],
] as const) {
  test(`Given a ${name} cover, Then the header text clears 4.5:1 in every theme, light and dark`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    test.setTimeout(420_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stubCapableHardware(page);
    await page.setViewportSize(PHONE);
    await serveLongTitle(page);
    await serveCover(
      page,
      COVER_FILE === undefined ? grayscalePng(256, 384, shade) : readFileSync(COVER_FILE),
    );
    for (const theme of THEMES) {
      for (const mode of ['Light', 'Dark'] as const) {
        await page.goto('/theme');
        const select = page.getByRole('button', { name: `Select ${theme} theme` });
        await expect(select).toBeVisible({ timeout: 30_000 });
        await select.click();
        await page
          .getByRole('radiogroup', { name: 'Color mode' })
          .getByRole('radio', { name: mode, exact: true })
          .click();
        await waitForPingQuiet(page);
        await openTitle(page);
        const label = `${theme} ${mode}`;
        await expect(page.locator('html')).toHaveClass(
          mode === 'Dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
        );
        for (const text of ['h1', '[data-detail-summary] > p']) {
          const ratio = await worstContrast(page, page.locator(text).first());
          expect(ratio, `${label}: ${text}`).toBeGreaterThanOrEqual(4.5);
        }
        const tabs = await box(page.getByRole('tablist', { name: 'Manga details' }));
        expect(tabs.y + tabs.height, `${label}: tabs`).toBeLessThanOrEqual(
          PHONE.height - NAV_HEIGHT,
        );
        await shot(page, `theme-${theme.replaceAll(/[^a-z]+/gi, '-')}-${mode}`);
      }
    }
  });
}

test('Given reduced motion, Then the bar changes state with no transition', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize(PHONE);
  await openTitle(page);
  await growChapters(page);
  for (const part of ['[data-detail-top-surface]', '[data-detail-bar-title]']) {
    await expect(page.locator(part)).toHaveCSS('transition-property', 'none');
  }
  await scrollMain(page, 700);
  await expect(page.locator('[data-detail-top-surface]')).toHaveCSS('opacity', '1');
});

test('@webkit Given Spanish at 320, 360 and 390px, Then the header never widens the page and the main action keeps its label', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await serveLongTitle(page);
  await serveCover(page, artCover());
  await switchToSpanish(page);
  await waitForPingQuiet(page);
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await openTitle(page);
    const widths = await page.evaluate(() => {
      const main = document.querySelector('main')!;
      return { page: document.documentElement.scrollWidth, main: main.scrollWidth };
    });
    expect(widths).toEqual({ page: width, main: width });
    const action = primaryAction(page);
    expect(
      await action.evaluate((button) => button.scrollWidth - button.clientWidth),
    ).toBeLessThanOrEqual(0);
    await shot(page, `es-${width}`);
  }
});

test('Given 600px and wider, Then the cover is an object beside the title, not art behind it', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await serveCover(page, artCover());
  for (const viewport of [
    { width: 667, height: 375 },
    { width: 834, height: 1112 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await openTitle(page);
    const cover = await box(page.locator('[data-detail-cover]'));
    const heading = await box(page.locator('h1'));
    expect(cover.width).toBeLessThanOrEqual(300.5);
    expect(cover.height / cover.width).toBeCloseTo(1.5, 1);
    expect(heading.x).toBeGreaterThanOrEqual(cover.x + cover.width);
    await expect(page.locator('[data-detail-art-fade]')).toBeHidden();
    await expect(page.locator('[data-detail-top-surface]')).toBeHidden();
    await shot(page, `wide-${viewport.width}`);
  }
});

test('Given the first chapter behind the bottom bar at rest, When it is focused, scrolled to or tapped, Then nothing covers it and it opens', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Tall enough for the first row to start above the bottom bar.
  const screen = { width: PHONE.width, height: 890 };
  await page.setViewportSize(screen);
  await serveCover(page, artCover());
  await openTitle(page);

  const chapter = page.getByRole('button', { name: 'Open Chapter 1 · The Summoner' });
  const fold = screen.height - NAV_HEIGHT;
  const rest = await box(chapter);
  // The case under test: the row starts above the bar and ends behind it.
  expect(rest.y).toBeLessThan(fold);
  expect(rest.y + rest.height).toBeGreaterThan(fold);

  // The parts of the row a tap would miss, by what is on top at each point.
  const covered = () =>
    chapter.evaluate((row) => {
      const { left, top, width, height } = row.getBoundingClientRect();
      return [0.05, 0.5, 0.95].filter((part) => {
        const hit = document.elementFromPoint(left + width / 2, top + height * part);
        return hit === null || !row.contains(hit);
      });
    });

  await page.keyboard.press('Tab');
  await chapter.focus();
  await expect.poll(covered).toEqual([]);

  // The end of the page clears the bottom bar and the floating reading action.
  await scrollMain(page, 100_000);
  await expect.poll(covered).toEqual([]);

  await scrollMain(page, 0);
  await expect.poll(async () => (await box(chapter)).y).toBe(rest.y);
  await chapter.click();
  await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });
});

test('@webkit Given a phone, When a title is added, Then the toast leaves the reading action uncovered', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveCover(page, artCover());
  await switchToSpanish(page);
  for (const viewport of [PHONE, { width: 320, height: 568 }]) {
    await page.setViewportSize(viewport);
    await openTitle(page);
    await growChapters(page);
    // Scrolled, so the reading action is the floating one just above the navigation.
    const heading = await box(page.locator('h1'));
    const heart = page.locator('[data-detail-actions]').getByRole('button').last();
    await heart.click();
    const toast = page.locator('[data-sonner-toast]').first();
    await expect(toast).toBeVisible();
    await scrollMain(page, heading.y + 400);
    const action = page.locator('[data-detail-sticky-cta]').getByRole('button').first();
    await expect(action).toBeVisible();
    await expect
      .poll(async () => {
        const [over, under] = [await toast.boundingBox(), await action.boundingBox()];
        return over === null || under === null ? 0 : under.y - (over.y + over.height);
      })
      .toBeGreaterThanOrEqual(0);
    await shot(page, `toast-${viewport.width}`);
  }
});

test('@webkit Given a source that scores its titles, When one is opened directly, Then its score leads the source line', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await dismissInstallStrip(page);
  await page.setViewportSize(PHONE);
  await serveCover(page, artCover());
  await routeMangaDex(page, 'statistics', async (route, target) => {
    const ids = new URL(target).searchParams.getAll('manga[]');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        result: 'ok',
        statistics: Object.fromEntries(
          ids.map((id) => [id, { rating: { average: 9, bayesian: 8.71 } }]),
        ),
      }),
    });
  });
  await openTitle(page);
  const line = page.locator('[data-detail-summary] > p');
  await expect(line.locator('[data-community-score]')).toContainText('8.7');
  const [score, source] = [
    await box(line.locator('[data-community-score]')),
    await box(page.locator('[data-detail-source]')),
  ];
  expect(source.x).toBeGreaterThan(score.x + score.width);
  expect(source.height).toBeGreaterThan(0);
});
