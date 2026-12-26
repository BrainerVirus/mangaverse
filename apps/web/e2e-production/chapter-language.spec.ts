import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import {
  finishOnboardingQuick,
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

/**
 * Serves one feed per language and can hold one language back until it is released. The source says
 * the title has exactly these languages, unless `declared` is false.
 */
async function serveLanguages(page: Page, held?: string, counts = CHAPTERS, declared = true) {
  const requested: string[] = [];
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await routeMangaDex(page, 'detail', async (route, target) => {
    if (!/\/manga\/[^/?]+(\?|$)/.test(target)) return route.fallback();
    const detail = JSON.parse(readFileSync(`${fixturesDir}/detail.json`, 'utf8')) as {
      data: { attributes: Record<string, unknown> };
    };
    if (declared) {
      detail.data.attributes['availableTranslatedLanguages'] = Object.keys(counts);
    } else {
      delete detail.data.attributes['availableTranslatedLanguages'];
    }
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify(detail),
    });
  });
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
  // Six numbers, four of them in both languages: one row each.
  await expect(rows(page)).toHaveCount(6);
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
        const english = picker(page).getByRole('button', { name: /^English/ });
        await expect(english).toContainText('6 capítulos');
        for (const option of await picker(page).getByRole('listitem').getByRole('button').all()) {
          expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await page.screenshot({ path: testInfo.outputPath('sheet.png') });
        await english.click();
        await expect(picker(page)).toHaveCount(0);

        const expectEnglish = async () => {
          await expect(chip(page)).toHaveAccessibleName(
            'Idioma de los capítulos: Inglés (EN), 6 capítulos',
          );
          await expect(chip(page)).toHaveText(/EN6$/);
          await expect(rows(page)).toHaveCount(6);
          await expect(page.getByTestId('chapter-summary')).toHaveText('6 sin leer');
          await expect(page.getByRole('radio', { name: 'Sin leer 6' })).toBeVisible();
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

        await choose(page, /^Français/);
        await expect(chip(page)).toHaveAttribute('aria-busy', 'true');
        await expect(chip(page)).toContainText('Francés');
        await expect(page.getByTestId('chapter-summary')).toHaveText(/Cargando/);
        await expect(page.getByRole('button', { name: /E[SN] \d/ })).toHaveCount(0);
        await expect.poll(() => feed.requested.at(-1)).toBe('fr');
        await page.screenshot({ path: testInfo.outputPath('loading.png') });

        feed.release();
        await expect(rows(page)).toHaveCount(3);
        await expect(chip(page)).toHaveAttribute('aria-busy', 'false');
        await expect(chip(page)).toHaveText(/Francés \(FR\), 3 capítulosFR3$/);

        await page.context().setOffline(true);
        await chip(page).click();
        await expect(picker(page)).toContainText(
          'Estás sin conexión: solo aparecen los idiomas guardados.',
        );
        // Three saved languages, all of them, and the way back to the settings.
        await expect(picker(page).getByRole('listitem')).toHaveCount(5);
        await page.screenshot({ path: testInfo.outputPath('offline.png') });
        await picker(page)
          .getByRole('button', { name: /^Español/ })
          .click();
        await expect(rows(page)).toHaveCount(4);
        await page.context().setOffline(false);
      },
    );
  });
}

type TextSize = 'normal' | 'doubled text' | '32px browser font';

/**
 * Text-only zoom doubles every computed font size; a 32px browser font scales the rem unit. Call it
 * again after new controls appear: elements that already doubled are left alone.
 */
async function applyTextSize(page: Page, size: TextSize) {
  if (size === '32px browser font') {
    await page.addStyleTag({ content: 'html { font-size: 32px !important; }' });
  }
  if (size === 'doubled text') {
    await page.evaluate(() => {
      const elements = [
        ...document.querySelectorAll<HTMLElement>(
          'body:not([data-doubled]), body *:not([data-doubled])',
        ),
      ];
      const sizes = elements.map((element) => parseFloat(getComputedStyle(element).fontSize));
      elements.forEach((element, index) => {
        element.dataset['doubled'] = '';
        element.style.setProperty('font-size', `${sizes[index]! * 2}px`, 'important');
      });
    });
  }
}

/** Where the header's parts and the list sit, from the top of the controls. */
async function headerGeometry(page: Page) {
  return page.locator('[data-chapter-controls]').evaluate((controls: HTMLElement) => {
    const top = controls.getBoundingClientRect().top;
    const place = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top - top, height: rect.height, left: rect.left, right: rect.right };
    };
    const tools = controls.querySelector('[data-chapter-tools]')!;
    return {
      tools: place(tools),
      buttons: [...tools.querySelectorAll('button:not([data-chapter-language])')]
        .filter((button) => button.getClientRects().length > 0)
        .map(place),
      filter: place(controls.querySelector('[role="radiogroup"]')!),
      list: place(document.querySelector('ol[aria-label="Capítulos"]')!),
    };
  });
}

const TEXT_SIZES = ['normal', 'doubled text', '32px browser font'] as const;

for (const width of [320, 360, 390]) {
  test.describe(`${width}px tool row`, () => {
    test.use({ viewport: { width, height: 740 }, hasTouch: true, isMobile: true });

    for (const size of TEXT_SIZES) {
      test(
        `Given Spanish and ${size}, When two languages show, Then the chip, tools and filters are whole and nothing overlaps`,
        { tag: '@webkit' },
        async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
          await serveLanguages(page);
          await openMixedTitle(page);
          await expect(chip(page)).toHaveAccessibleName(
            /: Inglés, Español \(EN, ES\), 6 capítulos$/,
          );
          await applyTextSize(page, size);
          await chip(page).scrollIntoViewIfNeeded();
          await page.screenshot({ path: testInfo.outputPath('row.png') });

          const large = size !== 'normal';
          const merged = page.getByRole('button', { name: 'Ordenar y descargar' });
          await expect(merged).toBeVisible({ visible: large });
          await expect(page.getByRole('button', { name: /^Ordenar capítulos/ })).toBeVisible({
            visible: !large,
          });
          await expect(page.getByRole('button', { name: 'Descargar capítulos' })).toBeVisible({
            visible: !large,
          });

          const code = chip(page).locator('[data-chapter-language-code]');
          await expect(code).toHaveText('EN, ES');
          expect(await code.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
            1,
          );

          const { tools, buttons, filter, list } = await headerGeometry(page);
          const chipBox = (await chip(page).boundingBox())!;
          expect(chipBox.height).toBeGreaterThanOrEqual(44);
          expect(chipBox.x).toBeGreaterThanOrEqual(0);
          expect(buttons).toHaveLength(large ? 1 : 2);
          for (const button of buttons) {
            expect(button.height).toBeGreaterThanOrEqual(44);
            expect(button.right - button.left).toBeGreaterThanOrEqual(44);
            expect(button.left).toBeGreaterThanOrEqual(chipBox.x + chipBox.width);
            expect(button.right).toBeLessThanOrEqual(width);
            // Centred on the row: an inline wrapper would drop it by the text's descent.
            const offset = button.top + button.height / 2 - (tools.top + tools.height / 2);
            expect(Math.abs(offset)).toBeLessThanOrEqual(1);
          }
          expect(filter.top).toBeGreaterThanOrEqual(tools.top + tools.height);
          expect(list.top).toBeGreaterThanOrEqual(filter.top + filter.height);

          // Every filter label fits its own option, and each option scrolls into full view.
          const radios = page
            .getByRole('radiogroup', { name: 'Filtrar capítulos' })
            .getByRole('radio');
          await expect(radios).toHaveCount(3);
          let previousRight = -Infinity;
          for (const radio of await radios.all()) {
            const fit = await radio.evaluate((el: HTMLElement) => {
              const range = document.createRange();
              range.selectNodeContents(el);
              const text = range.getBoundingClientRect();
              const box = el.getBoundingClientRect();
              return {
                before: text.left - box.left,
                after: box.right - text.right,
                left: el.offsetLeft,
                right: el.offsetLeft + el.offsetWidth,
                height: box.height,
              };
            });
            expect(fit.before).toBeGreaterThanOrEqual(0);
            expect(fit.after).toBeGreaterThanOrEqual(0);
            expect(fit.left).toBeGreaterThanOrEqual(previousRight);
            expect(fit.height).toBeGreaterThanOrEqual(44);
            previousRight = fit.right;
          }
          await radios.last().click();
          await expect(radios.last()).toBeChecked();
          const last = (await radios.last().boundingBox())!;
          expect(last.x).toBeGreaterThanOrEqual(0);
          expect(last.x + last.width).toBeLessThanOrEqual(width);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
          ).toBeLessThanOrEqual(0);
          await page.screenshot({ path: testInfo.outputPath('last-filter.png') });
        },
      );

      test(
        `Given Spanish and ${size}, When a choice arrives after the chapters, Then the chip takes the plain text's place and nothing moves`,
        { tag: '@webkit' },
        async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
          // One saved language: offline there is nothing to choose, online the source has more.
          await serveLanguages(page, undefined, { es: 4 }, false);
          await setAppContentLanguages(page, ['Spanish']);
          await switchToSpanish(page);
          await waitForPingQuiet(page);
          await page.goto(MANGA_PATH);
          await expect(rows(page)).toHaveCount(4, { timeout: 30_000 });
          await expect(chip(page)).toBeVisible();
          await page.context().setOffline(true);
          const text = page.locator('[data-chapter-language-text]');
          await expect(text).toHaveText(/Español \(ES\), 4 capítulosES4$/);
          await expect(chip(page)).toHaveCount(0);
          await applyTextSize(page, size);
          await text.scrollIntoViewIfNeeded();
          await page.screenshot({ path: testInfo.outputPath('text.png') });
          const before = await headerGeometry(page);

          await page.context().setOffline(false);
          await expect(chip(page)).toBeVisible();
          await expect(text).toHaveCount(0);
          await applyTextSize(page, size === 'doubled text' ? size : 'normal');
          await page.screenshot({ path: testInfo.outputPath('chip.png') });
          expect(await headerGeometry(page)).toEqual(before);
        },
      );
    }
  });
}

test.describe('320px notice', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });

  test(
    'Given a title with nothing in the chosen language, When the notice shows, Then the chip stays in reach on a one-line tool row',
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
      // Only French exists, and the app reads Spanish and English.
      await serveLanguages(page, undefined, { fr: 3 });
      await setAppContentLanguages(page, ['Spanish', 'English']);
      await switchToSpanish(page);
      await waitForPingQuiet(page);
      await page.goto(MANGA_PATH);
      await expect(chip(page)).toBeVisible({ timeout: 30_000 });
      await choose(page, /^Français/);
      await expect(rows(page)).toHaveCount(3);
      await choose(page, /^Igual que en mis ajustes/);
      await expect(page.getByTestId('chapter-no-match')).toBeVisible();
      await expect(page.getByTestId('chapter-summary')).toHaveText(
        'No hay capítulos en los idiomas seleccionados.',
      );
      await expect(chip(page)).toHaveText(/Inglés, Español \(EN, ES\)EN, ES$/);
      await page.screenshot({ path: testInfo.outputPath('notice.png') });
      const row = await page.locator('[data-chapter-tools]').boundingBox();
      expect(row!.height).toBe(44);
    },
  );
});

test.describe('large text tools', () => {
  test.use({ viewport: { width: 320, height: 740 }, hasTouch: true, isMobile: true });

  test(
    'Given doubled text, When the one tools menu opens, Then its sheet names both groups and sorting applies',
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
      await serveLanguages(page, undefined, { es: 4 });
      await setAppContentLanguages(page, ['Spanish']);
      await switchToSpanish(page);
      await waitForPingQuiet(page);
      await page.goto(MANGA_PATH);
      await expect(rows(page)).toHaveCount(4, { timeout: 30_000 });
      await applyTextSize(page, 'doubled text');
      const tools = page.getByRole('button', { name: 'Ordenar y descargar' });
      await tools.click();
      const sheet = page.getByRole('dialog', { name: 'Ordenar y descargar' });
      const sorting = sheet.getByRole('list', { name: 'Ordenar capítulos' });
      await expect(sheet.getByRole('list', { name: 'Descargar capítulos' })).toBeVisible();
      await expect(sorting.getByRole('button', { name: 'Más nuevos primero' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await page.screenshot({ path: testInfo.outputPath('tools.png') });
      await sorting.getByRole('button').nth(1).click();
      await expect(sheet).toHaveCount(0);
      await expect(tools).toBeFocused();
      await tools.click();
      await expect(sorting.getByRole('button').nth(1)).toHaveAttribute('aria-pressed', 'true');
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
  await expect(rows(page)).toHaveCount(6);
  await expect(rows(page).last()).toContainText('ES · EN · FR');
  expect(feed.requested.at(-1)).toBe('');

  // With every language showing, a chapter is named in and opens in the app's (#880).
  await expect(rows(page).last()).toContainText('ES 1');
  await page
    .getByRole('button', { name: /^Empezar a leer/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/reader\/.*es-chapter-1/);
  await page.goBack();

  await choose(page, /^Español/);
  await expect(rows(page)).toHaveCount(4);
  await page.getByRole('button', { name: 'Más acciones para el capítulo 2' }).click();
  await page.getByRole('menuitem', { name: 'Leer en inglés' }).click();
  await expect(page).toHaveURL(/\/reader\/.*en-chapter-2/);
});

test.describe('one row per chapter', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test(
    'Given chapters in two languages, Then each number is one row, newest first, with its languages',
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }) => {
      await serveLanguages(page);
      await openMixedTitle(page);
      const titles = await rows(page).locator('[id^="chapter-title-"]').allTextContents();
      expect(titles.map((title) => title.split(' · ')[0])).toEqual(
        [6, 5, 4, 3, 2, 1].map((number) => `Capítulo ${number}`),
      );
      const lines = await rows(page).locator('[id^="chapter-meta-"]').allTextContents();
      expect(
        lines.map((line) => line.split(' · ').filter((part) => /^[A-Z]{2}$/.test(part))),
      ).toEqual([['EN'], ['EN'], ['EN', 'ES'], ['EN', 'ES'], ['EN', 'ES'], ['EN', 'ES']]);
    },
  );

  test(
    'Given a title the source has in one language only, Then its language is plain text, not a choice',
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }) => {
      await serveLanguages(page, undefined, { es: 4 });
      await setAppContentLanguages(page, ['Spanish']);
      await switchToSpanish(page);
      await waitForPingQuiet(page);
      await page.goto(MANGA_PATH);
      await expect(rows(page)).toHaveCount(4, { timeout: 30_000 });
      await expect(page.locator('[data-chapter-language-text]')).toHaveText(/ES4$/);
      await expect(chip(page)).toHaveCount(0);
    },
  );
});

test.describe('picking English lists only English (#891)', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  const titles = async (page: Page) =>
    (
      await page
        .getByRole('list', { name: 'Chapters' })
        .locator(':scope > li [id^="chapter-title-"]')
        .allTextContents()
    ).join(' | ');

  for (const [name, app, counts] of [
    ['Spanish only saved', ['Spanish'], { es: 8, en: 3 }],
    ['Latin American Spanish', ['Spanish'], { 'es-la': 8, en: 3 }],
  ] as const) {
    test(
      `Given ${name}, When English is picked, Then no Spanish chapter is listed or started`,
      { tag: '@webkit' },
      async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
        await serveLanguages(page, undefined, counts);
        await setAppContentLanguages(page, [...app]);
        await waitForPingQuiet(page);
        await page.goto(MANGA_PATH);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
        await expect.poll(() => titles(page), { timeout: 30_000 }).toContain('ES');
        await page.getByRole('button', { name: /^Chapter language:/ }).click();
        await page
          .getByRole('dialog', { name: 'Chapter language' })
          .getByRole('button', { name: /^English/ })
          .click();
        await page.screenshot({ path: testInfo.outputPath('picked.png') });
        await expect.poll(() => titles(page)).not.toContain('ES');
        await reloadDurable(page);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(3000);
        await page.screenshot({ path: testInfo.outputPath('reloaded.png') });
        expect(await titles(page)).not.toContain('ES');
      },
    );
  }
});

test.describe('a title already being read in Spanish (#891)', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test(
    'Given all languages, a long feed, a library title and a Spanish chapter in progress, When English is picked, Then the list, Continue and Next stay in English',
    { tag: '@webkit' },
    async ({ page, quickOnboarding, mockMangaDex }, testInfo) => {
      await serveLanguages(page, undefined, { es: 320, en: 260 });
      await setAppContentLanguages(page, ['Spanish', 'English']);
      await waitForPingQuiet(page);
      await page.goto(MANGA_PATH);
      const listed = page.getByRole('list', { name: 'Chapters' }).locator(':scope > li');
      await expect(listed.first()).toBeVisible({ timeout: 60_000 });
      await page.getByRole('button', { name: 'Add to library' }).click();
      await page.waitForTimeout(3000);
      await page.goto('/reader/' + encodeURIComponent('mangadex:es-chapter-5'));
      await page.waitForTimeout(3000);
      await page.goto(MANGA_PATH);
      await expect(listed.first()).toBeVisible({ timeout: 60_000 });
      await page.getByRole('button', { name: /^Chapter language:/ }).click();
      await page
        .getByRole('dialog', { name: 'Chapter language' })
        .getByRole('button', { name: /^English/ })
        .click();
      await expect(listed.first()).toContainText('EN 260');
      await page.screenshot({ path: testInfo.outputPath('picked.png') });
      await expect(page.getByRole('list', { name: 'Chapters' })).not.toContainText(/ES \d/);
      await page
        .getByRole('button', { name: /^(Continue|Start reading)/ })
        .first()
        .click();
      await expect(page).toHaveURL(/en-chapter-/);
    },
  );
});

test('Given a new profile on an English device, When a French-only title opens, Then only English was asked for, it says so and French can be picked', async ({
  page,
  mockMangaDex,
}, testInfo) => {
  await finishOnboardingQuick(page, 'setup-default');
  const feed = await serveLanguages(page, undefined, { fr: 3 });
  await waitForPingQuiet(page);
  await page.goto(MANGA_PATH);
  await expect(page.getByTestId('chapter-no-match')).toBeVisible({ timeout: 30_000 });
  expect(feed.requested.filter((asked) => asked !== 'en')).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('no-english.png') });
  await page.getByRole('button', { name: /^Chapter language: English/ }).click();
  await page
    .getByRole('dialog', { name: 'Chapter language' })
    .getByRole('button', { name: /^Français/ })
    .click();
  await expect(page.getByRole('list', { name: 'Chapters' }).locator(':scope > li')).toHaveCount(3);
});
