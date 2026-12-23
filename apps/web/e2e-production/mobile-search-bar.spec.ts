import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

import { fixturesDir, test } from './helpers.js';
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
    await expect(page.locator('.sticky > button').first()).toHaveCSS('font-size', '28px');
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
    const buttons = [...bar.querySelectorAll<HTMLElement>(':scope > button')];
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
        const place = [input, bar, ...bar.querySelectorAll(':scope > button')].map((element) => {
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
async function serveResults(page: Page, until?: Promise<void>): Promise<void> {
  const search = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
    data: { id: string; attributes: Record<string, unknown> }[];
    total: number;
  };
  const base = search.data[0]!;
  search.data = Array.from({ length: 12 }, (_, index) => ({
    ...base,
    id: `dc332d04-d3b0-413c-a767-70f5e451b0${10 + index}`,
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

test.describe('from the tablet class up', () => {
  test.use({ viewport: { width: 600, height: 900 } });

  test('Given 600px, Then the glass bar keeps the field and Filters on one row', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await openSearch(page);
    const bar = page.getByTestId('search-bar');
    await expect(bar).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save search' })).toHaveCount(0);
    await expect(page.getByText('Search your library and your enabled providers.')).toBeVisible();
    const input = (await field(page).boundingBox())!;
    const filters = (await bar.getByRole('button', { name: /^Filters/ }).boundingBox())!;
    expect(filters.x).toBeGreaterThan(input.x + input.width);
    expect(filters.y).toBeLessThan(input.y + input.height);
    await shot(page, '600-tablet');
  });
});
