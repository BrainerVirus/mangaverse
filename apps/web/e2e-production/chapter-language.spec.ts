import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import {
  fixturesDir,
  MANGADEX_APP_MANGA_ID,
  reloadDurable,
  setAppContentLanguages,
  settledBox,
  switchToSpanish,
  test,
  waitForPingQuiet,
} from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

/**
 * #769 the title's own chapter language: a chip on the detail page that opens a bottom sheet on a
 * phone and a popover on a desktop. `@webkit` tests also run in the engine phones use.
 */
test.describe.configure({ timeout: 120_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const CHAPTERS: Record<string, number> = { es: 4, en: 6, fr: 3 };

/** Serves one feed per language and can hold one language back until it is released. */
async function serveLanguages(page: Page, held?: string, counts = CHAPTERS) {
  const requested: string[] = [];
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await routeMangaDex(page, 'all', async (route, target) => {
    if (!/\/manga\/[^/?]+\/feed/.test(target)) return route.fallback();
    const asked = new URL(target).searchParams.getAll('translatedLanguage[]');
    const languages = Object.keys(counts).filter(
      (tag) => asked.length === 0 || asked.includes(tag),
    );
    requested.push(asked.join(','));
    if (held !== undefined && languages.includes(held)) await released;
    const feed = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8')) as {
      total: number;
      data: { id: string; attributes: Record<string, unknown> }[];
    };
    const template = feed.data[0]!;
    feed.data = languages.flatMap((tag) =>
      Array.from({ length: counts[tag]! }, (_, index) => ({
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
    feed.total = feed.data.length;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify(feed),
    });
  });
  return { requested, release };
}

/** The app reads Spanish and English; the title has both saved. */
async function openMixedTitle(page: Page) {
  await setAppContentLanguages(page, ['Spanish', 'English']);
  await switchToSpanish(page);
  await waitForPingQuiet(page);
  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await expect(rows(page)).toHaveCount(10);
}

const rows = (page: Page) => page.getByRole('list', { name: 'Capítulos' }).locator(':scope > li');
const chip = (page: Page) => page.getByRole('button', { name: /^Idioma de los capítulos:/ });
const picker = (page: Page) => page.getByRole('dialog', { name: 'Idioma de los capítulos' });

async function choose(page: Page, name: RegExp) {
  await chip(page).click();
  await picker(page).getByRole('button', { name }).click();
  await expect(picker(page)).toHaveCount(0);
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test(
      'Given a title in Spanish and English, When English is picked, Then the list, count and next chapter follow it across a reload',
      { tag: '@webkit' },
      async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
        await serveLanguages(page);
        await openMixedTitle(page);

        await chip(page).scrollIntoViewIfNeeded();
        expect((await chip(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await page.screenshot({ path: testInfo.outputPath('chip.png') });
        await chip(page).click();
        await expect(picker(page)).toHaveAttribute('data-sheet-layout', 'fixed');
        const english = picker(page).getByRole('button', { name: /^Inglés/ });
        await expect(english).toContainText('6 capítulos');
        for (const option of await picker(page).getByRole('listitem').getByRole('button').all()) {
          expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await page.screenshot({ path: testInfo.outputPath('sheet.png') });
        await english.click();
        await expect(picker(page)).toHaveCount(0);

        const expectEnglish = async () => {
          await expect(chip(page)).toHaveText(/Inglés\s*6$/);
          await expect(rows(page)).toHaveCount(6);
          await expect(page.getByTestId('chapter-summary')).toHaveText('6 sin leer');
        };
        await expectEnglish();
        await expect(chip(page)).toBeFocused();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
        ).toBeLessThanOrEqual(0);
        await page.screenshot({ path: testInfo.outputPath('english.png') });

        await reloadDurable(page);
        await expectEnglish();
        await page
          .getByRole('button', { name: /^Empezar a leer/ })
          .first()
          .click();
        await expect(page).toHaveURL(/\/reader\/.*en-chapter-1/);
      },
    );

    test(
      'Given a language never fetched, When it is picked, Then loading shows until its chapters arrive, and offline lists saved languages only',
      { tag: '@webkit' },
      async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
        const feed = await serveLanguages(page, 'fr');
        await openMixedTitle(page);

        await choose(page, /^Francés/);
        await expect(chip(page)).toHaveAttribute('aria-busy', 'true');
        await expect(chip(page)).toContainText('Francés');
        await expect(page.getByTestId('chapter-summary')).toHaveText(/Cargando/);
        await expect(page.getByRole('button', { name: /E[SN] \d/ })).toHaveCount(0);
        await expect.poll(() => feed.requested.at(-1)).toBe('fr');
        await page.screenshot({ path: testInfo.outputPath('loading.png') });

        feed.release();
        await expect(rows(page)).toHaveCount(3);
        await expect(chip(page)).toHaveAttribute('aria-busy', 'false');
        await expect(chip(page)).toHaveText(/Francés\s*3$/);

        await page.context().setOffline(true);
        await chip(page).click();
        await expect(picker(page)).toContainText(
          'Estás sin conexión: solo aparecen los idiomas guardados.',
        );
        const saved = picker(page).getByRole('list', { name: 'En este dispositivo' });
        await expect(saved.getByRole('button')).toHaveCount(3);
        await expect(
          picker(page).getByRole('list', { name: 'Cargar desde la fuente' }),
        ).toHaveCount(0);
        await page.screenshot({ path: testInfo.outputPath('offline.png') });
        await saved.getByRole('button', { name: /^Español/ }).click();
        await expect(rows(page)).toHaveCount(4);
        await page.context().setOffline(false);
      },
    );
  });
}

type TextSize = 'normal' | 'doubled text' | '32px browser font';

/** Text-only zoom doubles every computed font size; a 32px browser font scales the rem unit. */
async function applyTextSize(page: Page, size: TextSize) {
  if (size === '32px browser font') {
    await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
  }
  if (size === 'doubled text') {
    await page.evaluate(() => {
      const elements = [...document.querySelectorAll<HTMLElement>('body, body *')];
      const sizes = elements.map((element) => parseFloat(getComputedStyle(element).fontSize));
      elements.forEach((element, index) => {
        element.style.setProperty('font-size', `${sizes[index]! * 2}px`, 'important');
      });
    });
  }
}

test.describe('320px chip label', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });

  for (const size of ['normal', 'doubled text', '32px browser font'] as const) {
    test(
      `Given Spanish and ${size}, When two languages show, Then the chip label is whole, on screen, and its place is held without it`,
      { tag: '@webkit' },
      async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
        await serveLanguages(page);
        await openMixedTitle(page);
        await expect(chip(page)).toHaveText(/Inglés.*10$/);
        await applyTextSize(page, size);
        await chip(page).scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath('chip.png') });

        const measured = await chip(page).evaluate((button: HTMLElement) => {
          const label = [...button.querySelectorAll('span')].find(
            (span) => !span.classList.contains('sr-only') && /Inglés/.test(span.textContent),
          )!;
          const range = document.createRange();
          range.selectNodeContents(label);
          const text = range.getBoundingClientRect();
          const box = label.getBoundingClientRect();
          const chipBox = button.getBoundingClientRect();
          const list = document.querySelector('ol[aria-label="Capítulos"]')!;
          const summary = document.querySelector('[data-testid="chapter-summary"]')!;
          const count = summary.firstElementChild!;
          const tops = () => [list, summary].map((el) => el.getBoundingClientRect().top);
          const withChip = tops();
          button.style.display = 'none';
          const withoutChip = tops();
          button.style.display = '';
          return {
            hiddenWidth: Math.max(text.right - box.right, label.scrollWidth - label.clientWidth),
            hiddenHeight: label.scrollHeight - label.clientHeight,
            chip: { left: chipBox.left, right: chipBox.right },
            // The label stays inside the chip's own box.
            overflow: Math.max(box.right - chipBox.right, box.bottom - chipBox.bottom),
            countHidden: count.scrollWidth - count.clientWidth,
            withChip,
            withoutChip,
          };
        });
        const detail = JSON.stringify(measured);
        expect(measured.hiddenWidth, detail).toBeLessThanOrEqual(1);
        expect(measured.hiddenHeight, detail).toBeLessThanOrEqual(1);
        expect(measured.overflow, detail).toBeLessThanOrEqual(0);
        expect(measured.countHidden, detail).toBeLessThanOrEqual(1);
        expect(measured.chip.left, detail).toBeGreaterThanOrEqual(0);
        expect(measured.chip.right, detail).toBeLessThanOrEqual(320);
        expect(measured.withChip, detail).toEqual(measured.withoutChip);
      },
    );
  }

  test(
    'Given a title with nothing in the chosen language, When the notice shows, Then it is as tall with the chip as without it',
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
      // Only French exists, and the app reads Spanish and English.
      await serveLanguages(page, undefined, { fr: 3 });
      await setAppContentLanguages(page, ['Spanish', 'English']);
      await switchToSpanish(page);
      await waitForPingQuiet(page);
      await page.goto(MANGA_PATH);
      await expect(chip(page)).toBeVisible({ timeout: 30_000 });
      await choose(page, /^Francés/);
      await expect(rows(page)).toHaveCount(3);
      await choose(page, /^Igual que en mis ajustes/);
      const summary = page.getByTestId('chapter-summary');
      await expect(summary).toHaveText('No hay capítulos en los idiomas seleccionados.');
      await expect(chip(page)).toContainText('Inglés, Español');
      await page.screenshot({ path: testInfo.outputPath('notice.png') });
      const heights = await chip(page).evaluate((button: HTMLElement) => {
        const row = document.querySelector('[data-testid="chapter-summary"]')!.parentElement!;
        const withChip = row.getBoundingClientRect().height;
        button.style.display = 'none';
        return [withChip, row.getBoundingClientRect().height];
      });
      expect(heights).toEqual([44, 44]);
    },
  );
});

test('Given a desktop, When the chip is used from the keyboard, Then a popover picks All and one chapter opens in another language', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}, testInfo) => {
  const feed = await serveLanguages(page);
  await openMixedTitle(page);

  await chip(page).focus();
  await page.keyboard.press('Enter');
  await expect(picker(page)).toBeVisible();
  await expect(picker(page)).not.toHaveAttribute('data-sheet-layout', /.*/);
  const popover = await settledBox(picker(page));
  await page.screenshot({ path: testInfo.outputPath('popover.png') });
  expect(popover!.y).toBeGreaterThanOrEqual(0);
  const all = picker(page).getByRole('button', { name: /^Todos los idiomas/ });
  await all.focus();
  await page.keyboard.press('Enter');
  await expect(chip(page)).toBeFocused();
  // All asks the source for every language, French included.
  await expect(rows(page)).toHaveCount(13);
  expect(feed.requested.at(-1)).toBe('');

  await choose(page, /^Español \d/);
  await expect(rows(page)).toHaveCount(4);
  await page.getByRole('button', { name: 'Más acciones para el capítulo 2' }).click();
  await page.getByRole('menuitem', { name: 'Leer en inglés' }).click();
  await expect(page).toHaveURL(/\/reader\/.*en-chapter-2/);
});
