import { readFileSync } from 'node:fs';
import { devices, expect, type Locator, type Page } from '@playwright/test';

import {
  fixturesDir,
  grayscalePng,
  seedLibrary,
  settledBox,
  test,
  waitForPingQuiet,
  setLibraryLayout,
} from './helpers.js';
import { routeMangaDex, routeMangaDexImages } from './mangadex-route.js';

/** The poster card on a phone (#770): the heart saves, a hold peeks, a scroll does neither. */

const { userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
test.use({
  userAgent,
  deviceScaleFactor,
  isMobile,
  hasTouch,
  viewport: { width: 390, height: 844 },
});
test.describe.configure({ timeout: 240_000 });

const SEARCH_FIXTURE = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
  data: { id: string; attributes: Record<string, unknown> }[];
};

async function openResults(
  page: Page,
  titleOf = (index: number) => `Poster ${index + 1}`,
): Promise<Locator> {
  await routeMangaDex(page, 'search', (route) => {
    const base = SEARCH_FIXTURE.data[0]!;
    const data = Array.from({ length: 20 }, (_, index) => ({
      ...base,
      id: `dc332d04-d3b0-413c-a767-70f5e451b1${String(index).padStart(2, '0')}`,
      attributes: {
        ...base.attributes,
        title: { en: titleOf(index) },
        description: { en: `Synopsis for ${titleOf(index)}.` },
      },
    }));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...SEARCH_FIXTURE, data, total: data.length }),
    });
  });
  await page.goto('/search');
  const searchbox = page.getByRole('searchbox', { name: 'Search manga' });
  await expect(searchbox).toBeVisible({ timeout: 30_000 });
  const cards = page.locator('[data-testid="search-results-grid"] [data-manga-card]');
  await expect(async () => {
    await searchbox.fill('');
    await searchbox.fill('poster');
    await expect(cards.first()).toBeVisible({ timeout: 6_000 });
  }).toPass({ timeout: 40_000 });
  await searchbox.blur();
  return cards;
}

const scrollTop = (page: Page) =>
  page.evaluate(() => Math.max(window.scrollY, document.querySelector('main')?.scrollTop ?? 0));

const scrollHeight = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      document.documentElement.scrollHeight,
      document.querySelector('main')?.scrollHeight ?? 0,
    ),
  );

/** A real finger: raw touch points, so the browser itself decides between a hold and a scroll. */
async function finger(page: Page, card: Locator) {
  // A short screen shows only the top of the first row, and a finger lands where the card is seen.
  await card.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await settledBox(card);
  const box = (await card.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const session = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', dy = 0) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y: y + dy }],
    });
  return send;
}

test('Given a cover, When its heart is tapped, Then it fills in the same frame, offers Undo and never opens the title', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const cards = await openResults(page);
  const heart = cards.first().getByRole('button', { name: 'Save to library: Poster 1' });
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  // The results settle in with a small scale, which reads as 43.99998px until it ends.
  const target = await settledBox(heart);
  expect(target.width).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);
  const before = await settledBox(cards.first());

  const sameFrame = await heart.evaluate((element: HTMLElement) => {
    element.click();
    return new Promise((resolve) => {
      requestAnimationFrame(() => resolve(element.getAttribute('aria-pressed')));
    });
  });
  expect(sameFrame).toBe('true');
  await expect(page).toHaveURL(/\/search/);
  const undo = page.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeVisible();
  expect((await settledBox(undo)).height).toBeGreaterThanOrEqual(44);
  await undo.tap();
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  // Past the reload that follows a write: the data agrees and the heart does not flicker back.
  await page.waitForTimeout(1_500);
  await expect(heart).toHaveAttribute('aria-pressed', 'false');

  await heart.tap();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1_500);
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/\/search/);
  expect((await cards.first().boundingBox())!).toEqual(before);

  // The Library agrees, removing there is the same heart, and Undo brings the title back.
  await page.getByRole('link', { name: 'Library' }).first().tap();
  const saved = page.locator('[data-library-card]');
  await expect(saved).toHaveCount(1, { timeout: 20_000 });
  // A lone title is a card without a heart; its list row has one.
  await setLibraryLayout(page, 'List');
  await saved.locator('[data-library-heart]').tap();
  await expect(saved).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expect(saved).toHaveCount(1);
});

test('Given a cover, When it is held, Then the peek sheet opens; When the finger scrolls, Then it does not', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const cards = await openResults(page);
  const face = cards.nth(2);

  const drag = await finger(page, face);
  await drag('touchStart');
  for (let step = 1; step <= 12; step += 1) {
    await drag('touchMove', step * -20);
    await page.waitForTimeout(50);
  }
  await drag('touchEnd');
  await page.waitForTimeout(600);
  expect(await scrollTop(page)).toBeGreaterThan(50);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/search/);

  const firstBox = await settledBox(cards.first());
  // Phone browse grids use 8px outer margins to match their 8px cover gap (F8).
  expect(firstBox.x).toBeGreaterThanOrEqual(7);
  expect(firstBox.x).toBeLessThanOrEqual(9);

  const hold = await finger(page, cards.nth(4));
  await hold('touchStart');
  await page.waitForTimeout(700);
  await hold('touchEnd');
  const sheet = page.getByRole('dialog', { name: /Actions for Poster 5/ });
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(700);
  // Lifting the finger neither closed the sheet nor opened the title behind it.
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(/\/search/);
  await expect(sheet).toContainText('Synopsis for Poster 5.');
  await expect(sheet.locator('[data-slot="action-menu-tile"]')).toHaveCount(4);
  await sheet.getByRole('button', { name: 'Add to library' }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(
    cards.nth(4).getByRole('button', { name: 'Save to library: Poster 5' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('Given a saved title, When its heart is held, Then the peek sheet opens and the title stays saved', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  const cards = await openResults(page);
  const heart = cards.nth(1).locator('[data-library-heart]');
  await heart.tap();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1_500);

  const hold = await finger(page, heart);
  await hold('touchStart');
  await page.waitForTimeout(700);
  await hold('touchEnd');
  const sheet = page.getByRole('dialog', { name: /Actions for Poster 2/ });
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(700);
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
});

const THEMES = [
  'Hanko Pop',
  'Sumi & Tone',
  'Sumi Glass',
  'Gekiga',
  'Shōjo Bloom',
  'Neon Yatai',
  'Mecha Draft',
];
const LONG_TITLE =
  'The Extraordinarily Long Chronicle of the Wandering Swordsmith and the Seven Forgotten Kingdoms Beyond the Sea';

/** The lowest contrast between the peek title's ink and any pixel painted behind its lines. */
async function peekTitleContrast(page: Page, sheet: Locator) {
  const title = sheet.locator('[data-slot="action-menu-peek"] h2 > [aria-hidden="true"]');
  const { ink, lines } = await title.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      ink: style.color,
      lines: Math.round(element.clientHeight / Number.parseFloat(style.lineHeight)),
    };
  });
  await title.evaluate((element) => element.style.setProperty('color', 'transparent', 'important'));
  const shot = await title.screenshot();
  await title.evaluate((element) => element.style.removeProperty('color'));
  const ratio = await page.evaluate(
    async ({ png, color }) => {
      const image = await createImageBitmap(
        new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))]),
      );
      const canvas = new OffscreenCanvas(image.width, image.height + 1);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      // The last row holds the ink, so the browser parses whatever colour syntax it computed.
      context.fillStyle = color;
      context.fillRect(0, image.height, image.width, 1);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const channel = (value: number) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      const luminance = (at: number) =>
        0.2126 * channel(data[at]!) +
        0.7152 * channel(data[at + 1]!) +
        0.0722 * channel(data[at + 2]!);
      const text = luminance(data.length - 4);
      let lowest = 21;
      for (let at = 0; at < image.width * image.height * 4; at += 4) {
        const behind = luminance(at);
        const contrast = (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
        lowest = Math.min(lowest, contrast);
      }
      return lowest;
    },
    { png: shot.toString('base64'), color: ink },
  );
  return { ratio, lines };
}

for (const mode of ['Light', 'Dark'] as const) {
  test(`Given a short ${mode.toLowerCase()} screen and a two-line title over the worst cover, Then the peek title clears 4.5:1 in every theme`, async ({
    page,
    noServiceWorkerOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await page.setViewportSize({ width: 844, height: 390 });
    // Art the colour of the ink is the hardest case: black under dark text, white under light.
    const art = grayscalePng(64, 96, mode === 'Light' ? 0x00 : 0xff);
    await routeMangaDexImages(page, 'covers', (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: art }),
    );
    for (const theme of THEMES) {
      await page.goto('/theme');
      await page.getByRole('button', { name: `Select ${theme} theme` }).click();
      await page
        .getByRole('radiogroup', { name: 'Color mode' })
        .getByRole('radio', { name: mode, exact: true })
        .click();
      await waitForPingQuiet(page);
      const cards = await openResults(page, () => LONG_TITLE);
      const hold = await finger(page, cards.first());
      await hold('touchStart');
      await page.waitForTimeout(600);
      await hold('touchEnd');
      const sheet = page.getByRole('dialog', { name: /Actions for/ });
      await settledBox(sheet);
      const image = sheet.locator('.peek-art img');
      await expect
        .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(1);
      await page.waitForTimeout(400);
      await page.screenshot({ path: testInfo.outputPath(`peek-${mode}-${theme}.png`) });
      const { ratio, lines } = await peekTitleContrast(page, sheet);
      testInfo.annotations.push({ type: 'contrast', description: `${theme} ${ratio.toFixed(2)}` });
      expect(lines, `${theme} title lines`).toBe(2);
      expect(ratio, `${mode} ${theme}`).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test('Given 200 saved titles, When the grid is scrolled, Then its height never changes and Back lands where it was', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await seedLibrary(page, 200);
  await page.goto('/library');
  const cards = page.locator('[data-library-card]');
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000);
  const ratio = await cards
    .first()
    .locator('[data-manga-card]')
    .evaluate((card) => card.clientHeight / card.clientWidth);
  expect(ratio).toBeCloseTo(1.5, 1);

  const full = await scrollHeight(page);
  const row = await page.locator('[data-index="0"]').evaluate((element) => element.clientHeight);
  for (let step = 0; step < 8; step += 1) {
    const from = await scrollTop(page);
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(150);
    const to = await scrollTop(page);
    // Nothing corrects the offset while rows are measured.
    expect(to - from).toBeCloseTo(700, 0);
    expect(Math.abs((await scrollHeight(page)) - full)).toBeLessThanOrEqual(1);
  }
  // Three 2:3 covers across a phone.
  expect(row).toBeGreaterThan(150);

  const at = await scrollTop(page);
  const opened = page.locator('[data-library-card] [data-roving-index]');
  const visible = await opened.evaluateAll((faces) =>
    faces.findIndex((face) => {
      const { top, bottom } = face.getBoundingClientRect();
      return top > 80 && bottom < window.innerHeight - 100;
    }),
  );
  // A slow phone and a quick Back: the URL moves on while the library is still on screen. The
  // library must not remount while it is left; that wrote 0 over the place to come back to.
  const title = /Seed Title \d+/.exec((await opened.nth(visible).textContent()) ?? '')?.[0];
  expect(title).toBeDefined();
  const face = opened.filter({ hasText: title! });
  const topOf = async () => (await face.boundingBox())?.y ?? Number.NaN;
  const place = await topOf();
  const cdp = await page.context().newCDPSession(page);
  for (const rate of [1, 8, 8, 4]) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    await face.tap();
    await expect(page).toHaveURL(/\/manga\//);
    await page.goBack();
    await expect(page).toHaveURL(/\/library/);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });
    // Past the return's own frames, so a late jump to the top is caught too.
    await page.waitForTimeout(500);
    // Opening the title can give the first shelf one more card, so the rows, not the offset, hold.
    const back = `scroll ${at} -> ${await scrollTop(page)}`;
    expect(Math.abs((await topOf()) - place), back).toBeLessThanOrEqual(2);
  }
});

/** The rows start under the shelves, past a phone's fold. */
const showRows = (page: Page) =>
  page.evaluate(() => document.querySelector('main')?.scrollTo(0, 100_000));

for (const layout of ['list', 'compact'] as const) {
  test(`Given ${layout} rows, Then each has a 44px heart above its menu, clear of the title; it removes with Undo and holding it peeks`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    await seedLibrary(page, 3);
    await page.goto(`/library?layout=${layout}`);
    const rows = page.locator('[data-library-card]');
    await expect(rows.first()).toBeAttached({ timeout: 30_000 });
    await showRows(page);
    const row = rows.filter({ hasText: 'Seed Title 01' });
    const heart = row.locator('[data-library-heart]');
    await expect(heart).toHaveAttribute('aria-pressed', 'true');

    const card = await settledBox(row);
    const target = (await heart.boundingBox())!;
    const menu = (await row
      .getByRole('button', { name: 'More actions for Seed Title 01' })
      .boundingBox())!;
    const press = await row
      .locator('[data-roving-index]')
      .evaluate(
        (face) =>
          face.getBoundingClientRect().right - parseFloat(getComputedStyle(face).paddingInlineEnd),
      );
    for (const box of [target, menu]) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(press);
      expect(box.y + box.height).toBeLessThanOrEqual(card.y + card.height);
    }
    expect(menu.y).toBeGreaterThanOrEqual(target.y + target.height);
    await page.screenshot({ path: testInfo.outputPath(`rows-${layout}.png`) });

    const hold = await finger(page, heart);
    await hold('touchStart');
    await page.waitForTimeout(700);
    await hold('touchEnd');
    const sheet = page.getByRole('dialog', { name: /Actions for Seed Title 01/ });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(heart).toHaveAttribute('aria-pressed', 'true');

    await heart.tap();
    await expect(row).toHaveCount(0);
    await expect(page).toHaveURL(/\/library/);
    await page.getByRole('button', { name: 'Undo' }).tap();
    await expect(row).toHaveCount(1);
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
  });
}

test('Given Shōjo Bloom in light mode, Then a row heart clears 3:1 on its card', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  await seedLibrary(page, 3);
  await page.goto('/theme');
  await page.getByRole('button', { name: 'Select Shōjo Bloom theme' }).click();
  await page
    .getByRole('radiogroup', { name: 'Color mode' })
    .getByRole('radio', { name: 'Light', exact: true })
    .click();
  await waitForPingQuiet(page);
  await page.goto('/library?layout=list');
  const heart = page.locator('[data-library-card] [data-library-heart]').first();
  await expect(heart).toBeAttached({ timeout: 30_000 });
  await showRows(page);
  await settledBox(heart);
  await page.screenshot({ path: testInfo.outputPath('rows-shojo-light.png') });
  const ratio = await heart.evaluate((element) => {
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    const luminance = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ink = luminance(getComputedStyle(element.querySelector('svg')!).color);
    const paper = luminance(
      getComputedStyle(element.closest('[data-manga-card]')!).backgroundColor,
    );
    return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
  });
  expect(ratio).toBeGreaterThanOrEqual(3);
});
