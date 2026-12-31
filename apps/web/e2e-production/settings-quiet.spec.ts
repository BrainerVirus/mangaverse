import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, settledBox, showReaderControls, test } from './helpers.js';

/**
 * DESIGN.md §7.3, the quiet settings list: names and answers, and choices that suit the device.
 * Screenshots land in SETTINGS_QUIET_SHOTS_DIR when set; nothing is committed.
 */
test.describe.configure({ timeout: 90_000 });

const SHOTS = process.env.SETTINGS_QUIET_SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** The chosen row's check stands at the row's end edge, past any picture before its text. */
async function expectCheckAtEnd(list: Locator) {
  const row = list.getByRole('option', { selected: true });
  const gap = await row.evaluate((element) => {
    const ends = [...element.querySelectorAll('svg')].map(
      (svg) => svg.getBoundingClientRect().right,
    );
    return element.getBoundingClientRect().right - Math.max(...ends);
  });
  expect(gap).toBeLessThanOrEqual(16);
}

/** One finger on the glass, through the browser's own touch input, so it can scroll the page. */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  return (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });

  test('Given App settings on a phone, When Locale is tapped, Then its choices come up from the bottom with rows a thumb can hit', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible({
      timeout: 30_000,
    });
    const edge = async (name: string) =>
      Math.round((await page.getByRole('heading', { name, exact: true }).boundingBox())!.x);
    expect(await edge('General')).toBe(16);
    const icon = page
      .getByRole('button', { name: /^Reader/ })
      .locator('svg')
      .first();
    expect(Math.round((await icon.boundingBox())!.x)).toBe(16);
    await shot(page, 'phone-hub');

    await page.goto('/settings/app');
    const locale = page.getByRole('combobox', { name: 'Language', exact: true });
    await expect(locale).toBeVisible({ timeout: 30_000 });
    // The page inside keeps the one margin, and the answer stays on its name's line.
    expect(await edge('Appearance')).toBe(16);
    const name = (await page.getByText('Language', { exact: true }).boundingBox())!;
    const answer = (await locale.boundingBox())!;
    expect(Math.abs(name.y + name.height / 2 - (answer.y + answer.height / 2))).toBeLessThan(4);
    await shot(page, 'phone-app');

    await locale.tap();
    const list = page.getByRole('listbox');
    await expect(list).toBeVisible();
    const option = list.getByRole('option', { name: 'Spanish' });
    await expect
      .poll(async () => {
        const sheet = await page.locator('[data-presentation="sheet"]').boundingBox();
        return sheet === null ? null : [sheet.x, sheet.width, Math.round(sheet.y + sheet.height)];
      })
      .toEqual([0, 393, 852]);
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(52);
    await expectCheckAtEnd(list);
    await shot(page, 'phone-locale-sheet');

    await option.tap();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('listbox')).toHaveCount(0);
  });

  test('Given Reader settings on a phone, Then rows are names and answers, and a cost shows only with its choice', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings/reader');
    const saver = page.getByRole('switch', { name: 'Data saver' });
    await expect(saver).toBeVisible({ timeout: 30_000 });
    await shot(page, 'phone-reader');
    const note = page.getByText('Nothing loads ahead, so each page can take a moment.');
    await expect(note).toHaveCount(0);
    await saver.tap();
    await expect(note).toBeVisible();
    await shot(page, 'phone-reader-note');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
  });

  test('Given the space slider, When a finger scrolls the page over it, Then the size stays, and a drag along it changes it', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings/app');
    const slider = page.getByRole('slider', { name: 'Space for covers and pages' });
    await expect(slider).toBeVisible({ timeout: 30_000 });
    await slider.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const size = await slider.getAttribute('aria-valuetext');
    const track = (await page
      .locator('#image-cache-limit [data-slot="slider-control"]')
      .boundingBox())!;
    const touch = await finger(page);
    const scrolled = () =>
      page.evaluate(() => Math.max(...[...document.querySelectorAll('*')].map((e) => e.scrollTop)));
    const before = await scrolled();
    // Down on the track, far from the thumb, then up the page.
    const x = track.x + track.width * 0.9;
    const y = track.y + track.height / 2;
    await touch('touchStart', x, y);
    for (let step = 1; step <= 10; step += 1) await touch('touchMove', x, y - step * 12);
    await touch('touchEnd', x, y);
    await expect.poll(scrolled).not.toBe(before);
    await expect(slider).toHaveAttribute('aria-valuetext', size!);

    const now = (await page
      .locator('#image-cache-limit [data-slot="slider-control"]')
      .boundingBox())!;
    const line = now.y + now.height / 2;
    await touch('touchStart', now.x + now.width * 0.6, line);
    for (let step = 1; step <= 10; step += 1)
      await touch('touchMove', now.x + now.width * (0.6 + step * 0.04), line);
    await touch('touchEnd', now.x + now.width, line);
    await expect(slider).toHaveAttribute('aria-valuetext', '10 GB');
    await page.reload();
    await expect(slider).toHaveAttribute('aria-valuetext', '10 GB', { timeout: 30_000 });
  });

  test('Given the space slider, When a finger lets go between two sizes, Then the thumb goes from there to its size without a jerk', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings/app');
    const slider = page.getByRole('slider', { name: 'Space for covers and pages' });
    await expect(slider).toBeVisible({ timeout: 30_000 });
    await slider.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const track = (await page
      .locator('#image-cache-limit [data-slot="slider-track"]')
      .boundingBox())!;
    const thumb = page.locator('#image-cache-limit [data-slot="slider-thumb"]');
    const centre = () =>
      thumb.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return box.left + box.width / 2;
      });
    const touch = await finger(page);
    const start = await centre();
    const line = track.y + track.height / 2;
    // Seven sizes, so six gaps: let go 0.35 of a gap past the fifth size.
    const gap = (track.width - 20) / 6;
    const size = track.x + 10 + gap * 4;
    const end = size + gap * 0.35;
    await touch('touchStart', start, line);
    for (let step = 1; step <= 10; step += 1)
      await touch('touchMove', start + ((end - start) * step) / 10, line);
    // It stands under the finger, not on the size.
    await expect.poll(async () => Math.abs((await centre()) - end)).toBeLessThan(2);
    const painted = thumb.evaluate(
      (element) =>
        new Promise<number[]>((done) => {
          const seen: number[] = [];
          const look = () => {
            const box = element.getBoundingClientRect();
            seen.push(box.left + box.width / 2);
            if (seen.length < 90) requestAnimationFrame(look);
            else done(seen);
          };
          requestAnimationFrame(look);
        }),
    );
    await touch('touchEnd', end, line);
    const seen = await painted;
    expect(Math.min(...seen)).toBeGreaterThan(size - 2);
    expect(Math.max(...seen)).toBeLessThan(end + 2);
    expect(Math.abs(seen.at(-1)! - size)).toBeLessThan(2);
    await expect(slider).toHaveAttribute('aria-valuetext', '2 GB');
  });

  test('Given the strip gap in the reader, When it was dragged once, Then its thumb still goes where a finger and a key put it', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
    await page.getByRole('button', { name: /Chapter 1 · The Summoner/ }).tap();
    await expect(page.getByTestId('reader-surface').locator('img').first()).toBeVisible({
      timeout: 30_000,
    });
    await showReaderControls(page);
    await page
      .getByRole('toolbar', { name: 'Reader controls' })
      .getByRole('button', { name: 'Settings', exact: true })
      .tap();
    const sheet = page.getByRole('dialog', { name: 'Reader settings' });
    await sheet.getByRole('radio', { name: 'Strip', exact: true }).tap();
    const gap = sheet.getByRole('slider', { name: 'Strip gap' });
    await expect(gap).toBeVisible();
    await gap.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const root = sheet
      .locator('[data-slot="slider"]')
      .filter({ has: page.getByRole('slider', { name: 'Strip gap' }) });
    const track = await settledBox(root.locator('[data-slot="slider-track"]'));
    const thumb = root.locator('[data-slot="slider-thumb"]');
    /** How far the thumb is from where the slider's own value belongs. */
    const astray = () =>
      thumb.evaluate((element) => {
        const input = element.querySelector('input')!;
        const line = element.closest('[data-slot="slider-track"]')!.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        const size = (element as HTMLElement).offsetWidth;
        const share = Number(input.value) / Number(input.max);
        const wanted = line.left + size / 2 + share * (line.width - size);
        return Math.abs(box.left + box.width / 2 - wanted);
      });
    const touch = await finger(page);
    const line = track.y + track.height / 2;
    const drag = async (from: number, to: number) => {
      const at = (share: number) => track.x + track.width * share;
      await touch('touchStart', at(from), line);
      for (let step = 1; step <= 10; step += 1)
        await touch('touchMove', at(from + ((to - from) * step) / 10), line);
      await touch('touchEnd', at(to), line);
    };
    await drag(0.2, 0.7);
    const first = Number(await gap.inputValue());
    expect(first).toBeGreaterThan(0);
    await expect.poll(astray).toBeLessThan(2);
    await drag(0.7, 0.3);
    await expect.poll(async () => Number(await gap.inputValue())).toBeLessThan(first);
    await expect.poll(astray).toBeLessThan(2);
    await gap.press('Home');
    await expect(gap).toHaveValue('0');
    await expect.poll(astray).toBeLessThan(2);
  });

  for (const [source, reduce] of [
    ['the phone', (page: Page) => page.emulateMedia({ reducedMotion: 'reduce' })],
    [
      'the app',
      (page: Page) => page.evaluate(() => (document.documentElement.dataset.motion = 'reduce')),
    ],
  ] as const) {
    test(`Given less motion asked of ${source}, When a list opens and closes, Then its sheet never slides`, async ({
      page,
      quickOnboarding,
    }) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto('/settings/app');
      const locale = page.getByRole('combobox', { name: 'Language', exact: true });
      await expect(locale).toBeVisible({ timeout: 30_000 });
      await reduce(page);
      await page.evaluate(() => {
        const seen = ((window as unknown as { __tops: number[] }).__tops = [] as number[]);
        const look = () => {
          const sheet = document.querySelector('[data-presentation="sheet"]');
          const top = Math.round(sheet?.getBoundingClientRect().top ?? innerHeight);
          // Below the screen it is gone, whatever the engine still does with it.
          if (top < innerHeight && sheet?.checkVisibility({ visibilityProperty: true })) {
            seen.push(top);
          }
          requestAnimationFrame(look);
        };
        look();
      });
      await locale.tap();
      await expect(page.getByRole('listbox')).toBeVisible();
      await page.waitForTimeout(700);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toHaveCount(0);
      const tops = await page.evaluate(() => (window as unknown as { __tops: number[] }).__tops);
      expect(tops.length).toBeGreaterThan(10);
      expect([...new Set(tops)]).toHaveLength(1);
    });
  }

  test('Given the languages sheet and a keyboard, When Tab is pressed, Then it reaches Done, which closes it', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings/app');
    await page.getByRole('button', { name: 'Show languages' }).tap();
    const field = page.getByRole('combobox', { name: 'Add a language' });
    await field.focus();
    const done = page.getByRole('button', { name: 'Done' });
    await page.keyboard.press('Tab');
    await expect(done).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(field).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(done).toBeFocused();
    // Never to the page behind the sheet.
    await page.keyboard.press('Tab');
    await expect(field).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox')).toHaveCount(0);
  });

  test('Given a language chosen in the sheet, When the browser goes back with it still open, Then the choice is kept', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/settings');
    await page.getByRole('button', { name: /^App/ }).first().tap();
    await expect(page).toHaveURL(/settings\/app/);
    const chevron = page.getByRole('button', { name: 'Show languages' });
    await settledBox(chevron);
    await chevron.tap();
    await settledBox(page.locator('[data-presentation="sheet"]'));
    await page
      .getByRole('option', { name: /Spanish/ })
      .first()
      .tap();
    await expect(page.getByRole('option', { name: /Spanish/ }).first()).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.goBack();
    await expect(page).toHaveURL(/settings$/);
    await page.goto('/settings/app');
    await expect(page.getByRole('button', { name: 'Remove Spanish' })).toBeVisible({
      timeout: 30_000,
    });
  });

  test('Given less motion, When the languages sheet is swiped away, Then the focus returns to its chevron', async ({
    page,
    quickOnboarding,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/settings/app');
    const chevron = page.getByRole('button', { name: 'Show languages' });
    await chevron.tap();
    const sheet = page.locator('[data-presentation="sheet"]');
    const box = (await sheet.boundingBox())!;
    const touch = await finger(page);
    const x = box.x + box.width / 2;
    await touch('touchStart', x, box.y + 10);
    for (let step = 1; step <= 10; step += 1) await touch('touchMove', x, box.y + 10 + step * 40);
    await touch('touchEnd', x, box.y + 410);
    await expect(sheet).toHaveCount(0);
    await expect(chevron).toBeFocused();
  });

  test('Given a colour of a theme, When a finger scrolls the page over its sliders, Then the colour stays', async ({
    page,
    quickOnboarding,
  }) => {
    await page.goto('/advanced/theme');
    const slider = page.getByRole('slider', { name: 'Accent fill lightness' }).first();
    await expect(slider).toBeVisible({ timeout: 30_000 });
    await slider.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const colour = () =>
      page
        .getByRole('slider', { name: /^Accent fill (lightness|chroma|hue)$/ })
        .evaluateAll((all) => all.map((input) => (input as HTMLInputElement).value));
    const before = await colour();
    const track = (await page
      .locator('[data-slot="slider-control"]')
      .filter({ has: page.getByRole('slider', { name: 'Accent fill lightness' }) })
      .first()
      .boundingBox())!;
    const touch = await finger(page);
    // At the dark end, where no chroma is left to keep.
    const x = track.x + 4;
    const y = track.y + track.height / 2;
    await touch('touchStart', x, y);
    for (let step = 1; step <= 10; step += 1) await touch('touchMove', x, y - step * 12);
    await touch('touchEnd', x, y);
    await expect.poll(colour).toEqual(before);
  });
});

test('Given a computer, When Language is pressed, Then a small list opens at the answer', async ({
  page,
  quickOnboarding,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await shot(page, 'desk-hub');
  // Updates belongs to the desktop app: a browser neither lists it nor opens it.
  await expect(page.getByRole('button', { name: 'Updates' })).toHaveCount(0);
  await page.goto('/settings/updates');
  await expect(page).toHaveURL(/\/settings$/);
  await page.goto('/settings/app');
  const locale = page.getByRole('combobox', { name: 'Language', exact: true });
  await expect(locale).toBeVisible({ timeout: 30_000 });
  // Beside its page the list is a sidebar: small rows, on the line its headings start.
  const current = page
    .getByRole('navigation', { name: 'Settings sections' })
    .locator('[aria-current]');
  expect((await current.boundingBox())!.height).toBeLessThanOrEqual(40);
  const names = await page.getByRole('heading', { name: 'General' }).boundingBox();
  const title = await page.getByRole('heading', { level: 1 }).boundingBox();
  expect(Math.abs(names!.y - title!.y)).toBeLessThan(16);
  await shot(page, 'desk-app');
  await locale.click();
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  await expect(page.locator('[data-presentation="popover"]')).toBeVisible();
  expect((await list.boundingBox())!.width).toBeLessThan(400);
  await expectCheckAtEnd(list);
  await shot(page, 'desk-locale');
  await page.keyboard.press('Escape');
  for (const path of ['reader', 'shelves']) {
    await page.goto(`/settings/${path}`);
    await expect(page.locator('main h1').first()).toBeVisible({ timeout: 30_000 });
    await shot(page, `desk-${path}`);
  }
});
