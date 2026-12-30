import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

import { fixturesDir, settledBox, stubCapableHardware, test, waitForPingQuiet } from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

// #839: on a phone the search field has the full width, and Filters and Save search their own row.
test.describe.configure({ timeout: 240_000 });

const WIDTHS = [320, 360, 390] as const;
const LOCALES = ['en', 'es', 'pt-BR', 'fr', 'de', 'it', 'id', 'ja', 'zh-Hans', 'ko'] as const;
const SHOTS = process.env.SEARCH_BAR_SHOTS_DIR;

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await mkdir(SHOTS, { recursive: true });
  const engine = page.context().browser()?.browserType().name() ?? 'browser';
  await page.screenshot({ path: join(SHOTS, `${engine}-${name}.png`) });
}

type TextSize = 'normal' | '200% text' | '200% root font';
const TEXT_SIZES: readonly TextSize[] = ['normal', '200% text', '200% root font'];
const slug = (textSize: TextSize) => textSize.replace('%', '').replaceAll(' ', '-');

/**
 * The two ways a reader gets large text: text-only zoom doubles every font size the stylesheet
 * sets (rewritten in place, so elements that mount later grow too), and a 32px browser font
 * scales the rem unit, spacing included.
 */
async function applyTextSize(page: Page, textSize: TextSize): Promise<void> {
  if (textSize === '200% root font') {
    await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
  }
  if (textSize === '200% text') {
    await page.evaluate(() => {
      const visit = (rules: CSSRuleList) => {
        for (const rule of rules) {
          if (rule instanceof CSSStyleRule) {
            const size = rule.style.getPropertyValue('font-size');
            if (/px|rem|var\(/.test(size)) {
              rule.style.setProperty(
                'font-size',
                `calc(2 * (${size}))`,
                rule.style.getPropertyPriority('font-size'),
              );
            }
          }
          if ('cssRules' in rule) visit(rule.cssRules as CSSRuleList);
        }
      };
      for (const sheet of document.styleSheets) visit(sheet.cssRules);
    });
    // The rewrite is worth nothing if a label keeps its size.
    await expect(page.locator('.sticky button').first()).toHaveCSS('font-size', '28px');
  }
}

const field = (page: Page) => page.getByTestId('search-input');

/** The bar and its parts, found by structure so the same reading works in every language. */
function readBar(page: Page) {
  return page.evaluate(() => {
    const input = document.querySelector<HTMLElement>('[data-testid="search-input"]')!;
    const region = input.closest('section')!;
    const bar = input.closest<HTMLElement>('.sticky')!;
    const scroller = input.closest<HTMLElement>('[data-app-nav-offset]')!;
    const box = (element: Element) => {
      const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
      return { left, right, top, bottom, width, height };
    };
    const buttons = [...bar.querySelectorAll<HTMLElement>('button')].filter(
      (button) => !input.parentElement!.contains(button),
    );
    return {
      region: box(region),
      field: box(input),
      actions: buttons.map((button) => ({
        ...box(button),
        text: button.textContent.trim(),
        clipped:
          button.scrollWidth > button.clientWidth + 1 ||
          button.scrollHeight > button.clientHeight + 1,
      })),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      // The column that scrolls: anything wider than the screen would let it pan sideways.
      scrollerOverflow: scroller.scrollWidth - scroller.clientWidth,
      // Only the bar's own strip may reach into the page gutters.
      contentOverflow: [...region.children]
        .filter((child) => child !== bar)
        .some((child) => child.getBoundingClientRect().right > box(region).right + 1),
      lang: document.documentElement.lang,
    };
  });
}

function expectFullWidthLayout(bar: Awaited<ReturnType<typeof readBar>>, where: string): void {
  // The old layout shared this row, which left the field about 80px.
  expect(Math.abs(bar.field.left - bar.region.left), `${where}: field left`).toBeLessThan(1);
  expect(Math.abs(bar.field.right - bar.region.right), `${where}: field right`).toBeLessThan(1);
  expect(bar.field.height, `${where}: field height`).toBeGreaterThanOrEqual(44);
  expect(bar.actions, `${where}: Filters and Save search`).toHaveLength(2);
  for (const action of bar.actions) {
    expect(action.top, `${where}: ${action.text} below the field`).toBeGreaterThanOrEqual(
      bar.field.bottom,
    );
    expect(action.height, `${where}: ${action.text} target`).toBeGreaterThanOrEqual(44);
    expect(action.left, `${where}: ${action.text} left`).toBeGreaterThanOrEqual(
      bar.region.left - 1,
    );
    expect(action.right, `${where}: ${action.text} right`).toBeLessThanOrEqual(
      bar.region.right + 1,
    );
    expect(action.clipped, `${where}: ${action.text} clipped`).toBe(false);
  }
  expect(bar.actions[0]!.left, `${where}: actions start at the left`).toBeCloseTo(
    bar.region.left,
    0,
  );
  expect(bar.pageOverflow, `${where}: page overflow`).toBeLessThanOrEqual(0);
  expect(bar.scrollerOverflow, `${where}: sideways scroll`).toBeLessThanOrEqual(0);
  expect(bar.contentOverflow, `${where}: content overflow`).toBe(false);
}

/** Records every place the bar's parts and the content under it have been, one entry per change. */
async function watchPositions(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];
    Reflect.set(globalThis, '__barPositions', seen);
    const sample = () => {
      const input = document.querySelector<HTMLElement>('[data-testid="search-input"]');
      const bar = input?.closest<HTMLElement>('.sticky');
      if (input !== null && bar != null) {
        const place = [
          input,
          bar,
          ...[...bar.querySelectorAll('button')].filter(
            (button) => !input.parentElement!.contains(button),
          ),
        ].map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return [x, y, width, height].map((value) => Math.round(value * 10) / 10).join(',');
        });
        const entry = place.join(' | ');
        if (seen.at(-1) !== entry) seen.push(entry);
      }
      requestAnimationFrame(sample);
    };
    sample();
  });
}

function positions(page: Page): Promise<unknown> {
  return page.evaluate(() => Reflect.get(globalThis, '__barPositions') as unknown);
}

/** Twelve titles for any query, answered only once `until` settles. */
async function serveResults(page: Page, until?: Promise<void>, total = 12): Promise<void> {
  const search = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
    data: { id: string; attributes: Record<string, unknown> }[];
    total: number;
  };
  const base = search.data[0]!;
  search.data = Array.from({ length: total }, (_, index) => ({
    ...base,
    id: `dc332d04-d3b0-413c-a767-70f5e451b${100 + index}`,
    attributes: {
      ...base.attributes,
      title: { en: `The Clockwork Academy ${index + 1}` },
      altTitles: [],
    },
  }));
  search.total = search.data.length;
  await routeMangaDex(page, 'search', async (route) => {
    await until;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify(search),
    });
  });
}

async function openSearch(page: Page, search = ''): Promise<void> {
  await page.goto(`/search${search}`);
  await expect(field(page)).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

for (const textSize of TEXT_SIZES) {
  for (const width of WIDTHS) {
    test(`Given ${width}px and ${textSize} size, When a query is typed and results arrive, Then the full-width bar never moves @webkit`, async ({
      page,
      quickOnboarding,
      mockMangaDex,
    }) => {
      let release = (): void => {};
      await serveResults(
        page,
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      );
      await page.setViewportSize({ width, height: 844 });
      await openSearch(page);
      await applyTextSize(page, textSize);
      const save = page.getByRole('button', { name: 'Save search' });
      await expect(save).toBeDisabled();
      const where = `${width}px ${textSize}`;
      expectFullWidthLayout(await readBar(page), `${where} empty`);
      await shot(page, `${width}-${slug(textSize)}-empty`);

      await watchPositions(page);
      await field(page).pressSequentially('the', { delay: 40 });
      await expect(save).toBeEnabled();
      // Past the typing pause, with the source still working.
      await page.waitForTimeout(600);
      release();
      await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('12 results')).toBeVisible();
      expect(await positions(page), `${where}: one position throughout`).toHaveLength(1);
      expectFullWidthLayout(await readBar(page), `${where} results`);
      await shot(page, `${width}-${slug(textSize)}-results`);
    });
  }
}

test('Given a query, When the clear button is tapped, Then the text goes, the field keeps focus and the keys still work @webkit', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await serveResults(page);
  await openSearch(page);
  const clear = page.getByRole('button', { name: 'Clear search' });
  await expect(clear).toHaveCount(0);

  await field(page).fill('the clockwork academy');
  await expect(clear).toBeVisible();
  const target = (await clear.boundingBox())!;
  expect(target.width).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);
  await clear.tap();
  await expect(field(page)).toHaveValue('');
  await expect(field(page)).toBeFocused();
  await expect(clear).toHaveCount(0);

  await field(page).fill('the');
  await field(page).press('Escape');
  await expect(field(page)).toHaveValue('');
  for (const key of ['Enter', 'ArrowDown']) {
    await field(page).fill('the');
    await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
    await field(page).press(key);
    await expect(page.locator('[data-roving-index]').first()).toBeFocused();
    await field(page).focus();
  }
});

test('Given two filters and a long query, Then the count sits in the Filters button and the row holds @webkit', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await serveResults(page);
  await openSearch(page, '?q=the+clockwork+academy&language=en&sort=title');
  const filters = page.getByRole('button', { name: /^Filters/ });
  await expect(filters).toHaveText(/Filters\s*2/);
  await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
  const bar = await readBar(page);
  expectFullWidthLayout(bar, 'two filters');
  expect(bar.actions[0]!.top).toBe(bar.actions[1]!.top);
  await shot(page, '390-long-two-filters');

  await filters.tap();
  await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save search' }).tap();
  await expect(page.getByRole('dialog', { name: 'Save this search' })).toBeVisible();
});

test('Given every language at 320, 360 and 390px, When results replace the empty page at each text size, Then no label clips and the bar stays put', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await serveResults(page);
  // The app follows the browser's language until one is chosen in Settings.
  await page.addInitScript(() => {
    const wanted = new URL(location.href).searchParams.get('e2eLocale');
    if (wanted !== null) sessionStorage.setItem('e2eLocale', wanted);
    const locale = sessionStorage.getItem('e2eLocale');
    if (locale === null) return;
    Object.defineProperty(navigator, 'languages', { configurable: true, value: [locale] });
  });
  const grid = page.getByTestId('search-results-grid');
  for (const locale of LOCALES) {
    for (const textSize of TEXT_SIZES) {
      await openSearch(page, `?language=en&sort=title&e2eLocale=${locale}`);
      await expect(page.locator('html')).toHaveAttribute('lang', locale, { timeout: 20_000 });
      await applyTextSize(page, textSize);
      const empty = new Map<number, Awaited<ReturnType<typeof readBar>>>();
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 844 });
        const bar = await readBar(page);
        expectFullWidthLayout(bar, `${locale} ${width}px ${textSize} empty`);
        empty.set(width, bar);
      }
      await field(page).fill('the');
      await expect(grid).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-page-header]')).toContainText('12');
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 844 });
        const where = `${locale} ${width}px ${textSize}`;
        const bar = await readBar(page);
        expectFullWidthLayout(bar, `${where} results`);
        expect.soft(bar.field.top, `${where}: field moved`).toBe(empty.get(width)!.field.top);
        expect
          .soft(
            bar.actions.map(({ top, left }) => ({ top, left })),
            `${where}: actions moved`,
          )
          .toEqual(empty.get(width)!.actions.map(({ top, left }) => ({ top, left })));
        await shot(page, `locale-${locale}-${width}-${slug(textSize)}`);
      }
    }
  }
});

test('Given a scrolled result list, Then the field and its actions stay in reach', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await serveResults(page);
  await openSearch(page, '?q=the');
  await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-manga-card]').nth(4).scrollIntoViewIfNeeded();
  await page
    .locator('[data-manga-card]')
    .nth(5)
    .evaluate((card) => {
      card.scrollIntoView({ block: 'center' });
    });
  await expect(field(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: /^Filters/ })).toBeInViewport({ ratio: 1 });
  // Stuck, the field keeps a strip above it for its focus ring.
  expect((await field(page).boundingBox())!.y).toBeGreaterThanOrEqual(8);
  // The strip is solid and spans the screen: no cover shows beside, between or above the controls.
  const strip = await field(page).evaluate((input) => {
    const bar = input.closest<HTMLElement>('.sticky')!;
    const { left, right, top, bottom } = bar.getBoundingClientRect();
    const leaks: string[] = [];
    for (let y = Math.max(0, top) + 1; y < bottom - 1; y += 3) {
      for (let x = 1; x < innerWidth; x += 6) {
        if (!bar.contains(document.elementFromPoint(x, y))) leaks.push(`${x},${y}`);
      }
    }
    const pageColour = getComputedStyle(document.body).backgroundColor;
    const colour = getComputedStyle(bar).backgroundColor;
    const scroller = bar.closest('[data-app-nav-offset]')!.getBoundingClientRect();
    return { left, right, gapAbove: top - scroller.top, leaks, colour, pageColour };
  });
  expect(strip.left).toBeLessThanOrEqual(0);
  expect(strip.right).toBeGreaterThanOrEqual(390);
  expect(strip.gapAbove).toBeLessThanOrEqual(0);
  expect(strip.leaks).toEqual([]);
  expect(strip.colour).toBe(strip.pageColour);
  await shot(page, '390-scrolled');
});

/** The average colour of small samples of a screenshot, read by the page's own PNG decoder. */
async function sampleColours(
  page: Page,
  points: readonly (readonly [x: number, y: number])[],
): Promise<number[][]> {
  const image = (await page.screenshot({ scale: 'css' })).toString('base64');
  return page.evaluate(
    async ({ image: data, points: at }) => {
      const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      return at.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3));
    },
    { image, points },
  );
}

const furthest = (left: readonly number[], right: readonly number[]) =>
  Math.max(...left.map((channel, index) => Math.abs(channel - right[index]!)));

for (const mode of ['Light', 'Dark'] as const) {
  test(`Given the Minimal theme in ${mode}, When the bar rests and when it is pinned, Then the page wash runs through it unbroken @webkit`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await stubCapableHardware(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await serveResults(page);
    await page.goto('/theme');
    await page.getByRole('button', { name: 'Select Minimal theme' }).click();
    await page
      .getByRole('radiogroup', { name: 'Color mode' })
      .getByRole('radio', { name: mode, exact: true })
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-wash', 'on');
    await expect(page.locator('html')).toHaveClass(
      mode === 'Dark' ? /\bdark\b/ : /^(?!.*\bdark\b).*$/,
    );
    await waitForPingQuiet(page);

    await openSearch(page);
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'full');
    await expect(page.locator('main [data-ambient-backdrop]')).toBeVisible();
    // Past the wash's own entrance and the route's.
    await page.waitForTimeout(1_000);
    await shot(page, `minimal-${mode.toLowerCase()}-empty`);
    const bar = (await page.locator('.canvas-strip').boundingBox())!;
    // In the gutters, where the wash is strongest, across the strip's top and bottom edges.
    const gutters = [4, 386];
    const edges = [bar.y, bar.y + bar.height].flatMap((edge) =>
      gutters.flatMap((x) => [
        [x, Math.round(edge) - 2] as const,
        [x, Math.round(edge) + 2] as const,
      ]),
    );
    const across = await sampleColours(page, edges);
    for (let index = 0; index < across.length; index += 2) {
      expect(
        furthest(across[index]!, across[index + 1]!),
        `seam at ${edges[index]!.join(',')}: ${across[index]!.join()} | ${across[index + 1]!.join()}`,
      ).toBeLessThanOrEqual(4);
    }
    // The wash is really there: the gutter is not the flat page colour.
    const flat = await page.evaluate(() =>
      (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) ?? [])
        .slice(0, 3)
        .map(Number),
    );
    expect(furthest(across[0]!, flat)).toBeGreaterThan(8);

    // Pinned, the strip shows what the canvas shows at that height, not the page colour.
    await field(page).fill('the');
    await expect(page.getByTestId('search-results-grid')).toBeVisible({ timeout: 30_000 });
    await field(page).blur();
    await page.locator('[data-manga-card]').nth(6).scrollIntoViewIfNeeded();
    await page.locator('#main-content').evaluate((main) => {
      main.scrollTop = 500;
    });
    await page.waitForTimeout(600);
    await shot(page, `minimal-${mode.toLowerCase()}-scrolled`);
    const pinned = (await page.locator('.canvas-strip').boundingBox())!;
    const bottom = Math.round(pinned.y + pinned.height);
    const points = gutters.flatMap((x) => [[x, bottom - 2] as const, [x, bottom + 2] as const]);
    const stuck = await sampleColours(page, points);
    for (let index = 0; index < stuck.length; index += 2) {
      expect(
        furthest(stuck[index]!, stuck[index + 1]!),
        `pinned seam at ${points[index]!.join(',')}: ${stuck[index]!.join()} | ${stuck[index + 1]!.join()}`,
      ).toBeLessThanOrEqual(4);
    }
  });
}

async function expectClearOfBar(page: Page, target: Locator, where: string): Promise<void> {
  await expect(target, where).toBeFocused();
  await expect
    .poll(
      async () => {
        const bar = (await page.locator('.canvas-strip').boundingBox())!;
        const box = (await target.boundingBox())!;
        return Math.round(box.y - (bar.y + bar.height));
      },
      { message: `${where}: focus starts below the bar` },
    )
    .toBeGreaterThanOrEqual(-1);
}

// 60 results are windowed; 12 are plain. Each brings a card into view its own way.
for (const total of [12, 60]) {
  for (const textSize of ['normal', '200% text'] as const) {
    test(`Given ${total} results and ${textSize} size, When the arrows go down and back up, Then focus never stops under the bar and typing never scrolls @webkit`, async ({
      page,
      quickOnboarding,
      mockMangaDex,
    }) => {
      await serveResults(page, undefined, total);
      await openSearch(page, '?q=the');
      await applyTextSize(page, textSize);
      const card = (index: number) => page.locator(`[data-roving-index="${index}"]`);
      await expect(card(0)).toBeVisible({ timeout: 30_000 });
      // The cards rise into place first; a key pressed mid-flight lands a few pixels off.
      await settledBox(card(3));
      await card(0).focus();
      for (let index = 2; index <= 10; index += 2) {
        await page.keyboard.press('ArrowDown');
        await expect(card(index)).toBeFocused();
      }
      for (let index = 8; index >= 2; index -= 2) {
        await page.keyboard.press('ArrowUp');
        await expectClearOfBar(page, card(index), `card ${index}`);
      }

      // The pinned field itself is always in view: using it must not scroll the page.
      const main = page.locator('#main-content');
      await main.evaluate((element) => {
        element.scrollTop = 600;
      });
      await field(page).tap();
      expect(await main.evaluate((element) => element.scrollTop), 'after the tap').toBe(600);
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.type('n');
      await expect(field(page)).toHaveValue('then');
      await page.waitForTimeout(300);
      expect(await main.evaluate((element) => element.scrollTop)).toBe(600);
    });
  }
}

test('Given the field in use, When a rotation crosses 600px and back, Then it keeps focus, its text and the reserved height fits the layout @webkit', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await serveResults(page);
  await openSearch(page);
  await field(page).tap();
  await field(page).fill('the');
  const reserved = () =>
    page
      .locator('[data-roving-index="0"]')
      .evaluate((card) => Number.parseFloat(getComputedStyle(card).scrollMarginTop));
  await expect(page.locator('[data-roving-index="0"]')).toBeVisible({ timeout: 30_000 });
  expect(await reserved()).toBeGreaterThan(100);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole('button', { name: 'Clear search' })).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  // One row now, so the bar is lower, and the page keeps exactly its height.
  const bar = (await page.getByTestId('search-bar').boundingBox())!;
  expect(bar.height).toBeLessThan(100);
  expect(Math.abs((await reserved()) - bar.height)).toBeLessThanOrEqual(1);
  await page.keyboard.type('n');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.canvas-strip')).toBeVisible();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('then');
});

test.describe('from the tablet class up', () => {
  test.use({ viewport: { width: 600, height: 900 } });

  test('Given 600px, Then the bar keeps the field and Filters on one row', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await openSearch(page);
    const bar = page.getByTestId('search-bar');
    await expect(bar).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save search' })).toHaveCount(0);
    await expect(
      page.getByText('Search your library and your enabled shops.', { exact: true }),
    ).toBeVisible();
    const input = (await field(page).boundingBox())!;
    const filters = (await bar.getByRole('button', { name: /^Filters/ }).boundingBox())!;
    expect(filters.x).toBeGreaterThan(input.x + input.width);
    expect(filters.y).toBeLessThan(input.y + input.height);
    await shot(page, '600-tablet');
  });
});
