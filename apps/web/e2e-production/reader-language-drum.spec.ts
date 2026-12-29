import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import {
  fixturesDir,
  MANGADEX_APP_MANGA_ID,
  setAppContentLanguages,
  settledBox,
  showReaderControls,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

/**
 * The reader's chapter picker turns between the languages of the settings as the sides of one 3D
 * drum (DESIGN.md §7.6). Swipes are real touch input, so scrolling and `touch-action` take part.
 */
test.describe.configure({ timeout: 120_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const CHAPTERS = { es: 14, en: 12 };

interface Feed {
  /** How the next answers for English go. */
  english: 'answer' | 'hold' | 'fail';
  readonly release: () => void;
}

/** A title the source has in Spanish and English; each feed request gets the languages it asks. */
async function serveTitle(page: Page): Promise<Feed> {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const feed: Feed = { english: 'answer', release: () => release() };
  await routeMangaDex(page, 'detail', async (route, target) => {
    if (!/\/manga\/[^/?]+(\?|$)/.test(target)) return route.fallback();
    const detail = JSON.parse(readFileSync(`${fixturesDir}/detail.json`, 'utf8')) as {
      data: { attributes: Record<string, unknown> };
    };
    detail.data.attributes['availableTranslatedLanguages'] = Object.keys(CHAPTERS);
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify(detail),
    });
  });
  await routeMangaDex(page, 'all', async (route, target) => {
    if (!/\/manga\/[^/?]+\/feed/.test(target)) return route.fallback();
    const asked = new URL(target).searchParams.getAll('translatedLanguage[]');
    const languages = Object.entries(CHAPTERS).filter(
      ([tag]) => asked.length === 0 || asked.includes(tag),
    );
    if (languages.some(([tag]) => tag === 'en')) {
      if (feed.english === 'hold') await released;
      if (feed.english === 'fail') {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }
    }
    const body = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8')) as {
      total: number;
      data: { id: string; attributes: Record<string, unknown> }[];
    };
    const template = body.data[0]!;
    body.data = languages.flatMap(([tag, count]) =>
      Array.from({ length: count }, (_, index) => ({
        ...template,
        id: `${tag}-chapter-${index + 1}`,
        attributes: {
          ...template.attributes,
          translatedLanguage: tag,
          chapter: String(index + 1),
          title: `${tag.toUpperCase()} ${index + 1}`,
        },
      })),
    );
    body.total = body.data.length;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  });
  return feed;
}

/** The settings read Spanish, then English. */
async function readSpanishThenEnglish(page: Page) {
  await setAppContentLanguages(page, ['Spanish']);
  await setAppContentLanguages(page, ['Spanish', 'English']);
}

/** Opens the title, which saves the chapters of the settings' languages. */
async function saveTitle(page: Page) {
  await page.goto(MANGA_PATH);
  await expect(
    page.getByRole('list', { name: 'Chapters' }).getByRole('button').first(),
  ).toBeVisible({ timeout: 30_000 });
  await waitForPingQuiet(page);
}

/** Opens the reader from the title's list, then moves to `chapter` by its address. */
async function openReader(page: Page, chapter: string) {
  await page.goto(MANGA_PATH);
  await page
    .getByRole('list', { name: 'Chapters' })
    .getByRole('button', { name: /^Open Chapter/ })
    .first()
    .click();
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  await page.goto(page.url().replace(/(es|en)-chapter-\d+/, chapter));
  await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
    timeout: 30_000,
  });
}

const chaptersButton = (page: Page) =>
  page
    .getByRole('toolbar', { name: 'Reader controls' })
    .getByRole('button', { name: 'Chapters', exact: true });

async function openPicker(page: Page) {
  if (!(await page.getByRole('toolbar', { name: 'Reader controls' }).isVisible())) {
    await showReaderControls(page);
  }
  await chaptersButton(page).click();
  const sheet = page.getByRole('dialog', { name: 'Chapters' });
  await expect(sheet.locator('[data-chapter-drum]')).toBeVisible();
  await settledBox(sheet.locator('[data-chapter-drum]'));
  return sheet;
}

type Sheet = Awaited<ReturnType<typeof openPicker>>;

const front = (sheet: Sheet) => sheet.locator('[data-drum-face]:not([inert])');
const wheel = (sheet: Sheet) => front(sheet).getByRole('listbox', { name: 'Chapters' });
const centered = (sheet: Sheet) => wheel(sheet).locator('[aria-selected="true"]');
const tab = (sheet: Sheet, name: string) => sheet.getByRole('tab', { name, exact: true });
const faceTransforms = (sheet: Sheet) =>
  sheet
    .locator('[data-drum-face]')
    .evaluateAll((faces) => faces.map((face) => getComputedStyle(face).transform));
const scrollTop = (sheet: Sheet, language: string) =>
  sheet.locator(`[data-language="${language}"] [data-chapter-wheel]`).evaluate((el) => el.scrollTop);

/** A finger on the front wheel that travels by (`dx`, `dy`) and, unless `hold`, lifts. */
async function touchDrag(
  page: Page,
  sheet: Sheet,
  { dx, dy = 0, hold = false }: { dx: number; dy?: number; hold?: boolean },
) {
  const box = await settledBox(wheel(sheet));
  const x = box.x + box.width / 2 - dx / 2;
  const y = box.y + box.height / 2 - dy / 2;
  const session = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at: number) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx * at, y: y + dy * at }],
    });
  await touch('touchStart', 0);
  for (let step = 1; step <= 12; step += 1) {
    await touch('touchMove', step / 12);
    await page.waitForTimeout(16);
  }
  // A finger that stops before lifting is no flick: the drum goes to the nearer face.
  await page.waitForTimeout(150);
  const lift = () => touch('touchEnd', 1);
  if (!hold) await lift();
  return lift;
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('Given Spanish and English, When the reader swipes left on the wheel, Then the drum turns in 3D to English at the same number and closing changes nothing', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await serveTitle(page);
    await readSpanishThenEnglish(page);
    await saveTitle(page);
    await openReader(page, 'es-chapter-3');
    await showReaderControls(page);
    await expect(chaptersButton(page).locator('svg.lucide-list')).toBeVisible();
    await expect(page.locator('svg.lucide-languages')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('phone-bar.png') });

    const sheet = await openPicker(page);
    await expect(sheet.getByRole('tab')).toHaveText(['Spanish', 'English']);
    await expect(tab(sheet, 'Spanish')).toHaveAttribute('aria-selected', 'true');
    await expect(centered(sheet)).toContainText('ES 3');
    for (const each of await sheet.getByRole('tab').all()) {
      expect((await each.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const height = (await settledBox(sheet)).height;
    const row = await scrollTop(sheet, 'es');
    await page.screenshot({ path: testInfo.outputPath('phone-spanish.png') });

    const lift = await touchDrag(page, sheet, { dx: -170, hold: true });
    const held = await faceTransforms(sheet);
    expect(held).toHaveLength(2);
    for (const transform of held) expect(transform).toContain('matrix3d');
    await page.screenshot({ path: testInfo.outputPath('phone-mid-turn.png') });
    // Still Spanish until the finger lifts.
    await expect(tab(sheet, 'Spanish')).toHaveAttribute('aria-selected', 'true');
    await lift();
    // 170px of a 350px face is just short of half: the drum goes back.
    await expect(tab(sheet, 'Spanish')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => faceTransforms(sheet)).toEqual(['none', 'none']);

    await touchDrag(page, sheet, { dx: -220 });
    await expect(tab(sheet, 'English')).toHaveAttribute('aria-selected', 'true');
    await expect(centered(sheet)).toContainText('EN 3');
    await expect(sheet.getByRole('button', { name: /^Open .*EN 3$/ })).toBeVisible();
    await expect.poll(() => faceTransforms(sheet)).toEqual(['none', 'none']);
    // The sideways swipe moved no chapter row, and the sheet kept its height.
    expect(await scrollTop(sheet, 'es')).toBe(row);
    expect((await settledBox(sheet)).height).toBe(height);
    await page.screenshot({ path: testInfo.outputPath('phone-english.png') });

    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/es-chapter-3/);
    // It opens on the open chapter's language again.
    const again = await openPicker(page);
    await expect(tab(again, 'Spanish')).toHaveAttribute('aria-selected', 'true');
    await again.getByRole('button', { name: 'Close' }).click();
    await page.goto(MANGA_PATH);
    await expect(page.getByRole('button', { name: /^Chapter language:/ })).toHaveAccessibleName(
      /Spanish, English/,
    );
  });

  test('Given a mostly vertical drag, Then the language stays; given a mostly sideways one, Then the chapter row stays', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await serveTitle(page);
    await readSpanishThenEnglish(page);
    await saveTitle(page);
    await openReader(page, 'es-chapter-3');
    const sheet = await openPicker(page);
    const start = await scrollTop(sheet, 'es');

    await touchDrag(page, sheet, { dx: -60, dy: -150 });
    await expect.poll(() => scrollTop(sheet, 'es')).toBeGreaterThan(start + 40);
    await expect(tab(sheet, 'Spanish')).toHaveAttribute('aria-selected', 'true');
    const scrolled = await settledScrollTop(page, sheet, 'es');

    await touchDrag(page, sheet, { dx: -240, dy: 70 });
    await expect(tab(sheet, 'English')).toHaveAttribute('aria-selected', 'true');
    expect(await scrollTop(sheet, 'es')).toBe(scrolled);
    // Swiping back keeps the row the reader had scrolled to.
    await touchDrag(page, sheet, { dx: 240 });
    await expect(tab(sheet, 'Spanish')).toHaveAttribute('aria-selected', 'true');
    expect(await scrollTop(sheet, 'es')).toBe(scrolled);
    // The end resists: there is nothing before Spanish.
    await touchDrag(page, sheet, { dx: 240 });
    await expect(tab(sheet, 'Spanish')).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/es-chapter-3/);
  });

  test('Given a title set to Spanish, When an English chapter is opened from the drum, Then Next stays in English', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await serveTitle(page);
    await readSpanishThenEnglish(page);
    await saveTitle(page);
    await page.getByRole('button', { name: /^Chapter language:/ }).click();
    await page
      .getByRole('dialog', { name: 'Chapter language' })
      .getByRole('button', { name: /^Español/ })
      .click();
    await expect(page.getByRole('button', { name: /^Chapter language:/ })).toHaveAccessibleName(
      /^Chapter language: Spanish \(ES\)/,
    );
    await openReader(page, 'es-chapter-3');
    const sheet = await openPicker(page);

    await touchDrag(page, sheet, { dx: -240 });
    await sheet.getByRole('button', { name: /^Open .*EN 3$/ }).click();
    await expect(page).toHaveURL(/en-chapter-3/);
    await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
      timeout: 30_000,
    });
    await showReaderControls(page);
    await page
      .getByRole('toolbar', { name: 'Reader controls' })
      .getByRole('button', { name: 'Next chapter' })
      .click();
    await expect(page).toHaveURL(/en-chapter-4/);
    await page.goto(MANGA_PATH);
    await expect(page.getByRole('button', { name: /^Chapter language:/ })).toHaveAccessibleName(
      /^Chapter language: English \(EN\)/,
    );
  });

  test('Given one language for the title, Then the picker is only the wheel and a swipe turns nothing', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await serveTitle(page);
    await setAppContentLanguages(page, ['Spanish']);
    await saveTitle(page);
    await openReader(page, 'es-chapter-3');
    const sheet = await openPicker(page);

    await expect(sheet.getByRole('tablist')).toHaveCount(0);
    await expect(sheet.locator('[data-drum-face]')).toHaveCount(1);
    await touchDrag(page, sheet, { dx: -240 });
    await expect(centered(sheet)).toContainText('ES 3');
    expect(await faceTransforms(sheet)).toEqual(['none']);
    await page.screenshot({ path: testInfo.outputPath('phone-one-language.png') });
  });

  test('Given a language with no saved chapters, When it is turned to, Then it loads in place, and a failure or being offline is explained there', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    const feed = await serveTitle(page);
    await setAppContentLanguages(page, ['Spanish']);
    await saveTitle(page);
    await readSpanishThenEnglish(page);
    await openReader(page, 'es-chapter-3');
    feed.english = 'fail';
    const sheet = await openPicker(page);
    const height = (await settledBox(sheet)).height;

    await page.context().setOffline(true);
    await touchDrag(page, sheet, { dx: -240 });
    await expect(front(sheet).getByRole('status')).toHaveText(
      "You're offline. Connect to load the chapters in English.",
    );
    expect((await settledBox(sheet)).height).toBe(height);
    await page.screenshot({ path: testInfo.outputPath('phone-offline.png') });

    await page.context().setOffline(false);
    await expect(front(sheet).getByRole('alert')).toHaveText(
      'Could not load the chapters in English.',
      { timeout: 30_000 },
    );
    expect((await settledBox(sheet)).height).toBe(height);
    await page.screenshot({ path: testInfo.outputPath('phone-failed.png') });

    feed.english = 'hold';
    await front(sheet).getByRole('button', { name: 'Retry' }).click();
    await expect(front(sheet).getByRole('status')).toHaveText('Loading the chapters in English…');
    expect((await settledBox(sheet)).height).toBe(height);
    await page.screenshot({ path: testInfo.outputPath('phone-loading.png') });

    feed.release();
    await expect(centered(sheet)).toContainText('EN 3', { timeout: 30_000 });
    await expect(sheet.getByRole('button', { name: /^Open .*EN 3$/ })).toBeVisible();
    expect((await settledBox(sheet)).height).toBe(height);
  });

  test('Given reduced motion, When the language is swiped, Then it changes with no 3D transform', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await serveTitle(page);
    await readSpanishThenEnglish(page);
    await saveTitle(page);
    await openReader(page, 'es-chapter-3');
    const sheet = await openPicker(page);

    const lift = await touchDrag(page, sheet, { dx: -240, hold: true });
    expect(await faceTransforms(sheet)).toEqual(['none', 'none']);
    await lift();
    await expect(tab(sheet, 'English')).toHaveAttribute('aria-selected', 'true');
    expect(await faceTransforms(sheet)).toEqual(['none', 'none']);
    await expect(centered(sheet)).toContainText('EN 3');
  });
});

test.describe('on a desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('Given two languages, When a name is clicked or Left and Right are pressed, Then the drum turns with tab semantics and focus', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await serveTitle(page);
    await readSpanishThenEnglish(page);
    await saveTitle(page);
    await openReader(page, 'es-chapter-13');
    await showReaderControls(page);
    await expect(chaptersButton(page).locator('svg.lucide-list')).toBeVisible();
    await expect(page.locator('svg.lucide-languages')).toHaveCount(0);
    const sheet = await openPicker(page);
    await expect(sheet.getByRole('tablist', { name: 'Chapter language' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('desktop-spanish.png') });

    await tab(sheet, 'English').click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: testInfo.outputPath('desktop-mid-turn.png') });
    await expect(tab(sheet, 'English')).toHaveAttribute('aria-selected', 'true');
    await expect(sheet.getByRole('tabpanel', { name: 'English' })).toBeVisible();
    // English stops at 12, the closest to the 13 being read.
    await expect(centered(sheet)).toContainText('EN 12');
    await expect(sheet.getByRole('button', { name: /^Open .*EN 12$/ })).toBeVisible();
    await expect.poll(() => faceTransforms(sheet)).toEqual(['none', 'none']);
    await page.screenshot({ path: testInfo.outputPath('desktop-english.png') });

    await tab(sheet, 'English').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(tab(sheet, 'Spanish')).toBeFocused();
    await expect(tab(sheet, 'Spanish')).toHaveAttribute('aria-selected', 'true');
    await expect(centered(sheet)).toContainText('ES 13');

    await wheel(sheet).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tab(sheet, 'English')).toHaveAttribute('aria-selected', 'true');
    await expect(wheel(sheet)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/en-chapter-12/);
  });
});

/** The wheel's offset once its own momentum and snapping have ended. */
async function settledScrollTop(page: Page, sheet: Sheet, language: string) {
  let last = -1;
  await expect
    .poll(async () => {
      const now = await scrollTop(sheet, language);
      const same = now === last;
      last = now;
      await page.waitForTimeout(250);
      return same;
    })
    .toBe(true);
  return last;
}
