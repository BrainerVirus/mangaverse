import { expect, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, test, waitForPingQuiet } from './helpers.js';

test.describe.configure({ timeout: 120_000 });

const MANGA_PATH = `/manga/${MANGADEX_APP_MANGA_ID}`;
const TITLE = 'Kuro no Shoukanshi';

/**
 * Mixed-language feed for the selection E2E: English chapters at 1 and 2 plus a
 * Spanish chapter at 1. Services the API with the same CORS header the fixture
 * helper uses, while detail/cover/pages keep using the recorded fixtures.
 */
async function mockMixedLanguageFeed(page: Page): Promise<void> {
  await page.route('**/api.mangadex.org/**/feed*', async (route) => {
    const entity = (id: string, chapter: string, title: string, language: string) => ({
      id,
      type: 'chapter',
      attributes: {
        volume: '1',
        chapter,
        title,
        translatedLanguage: language,
        pages: 5,
        publishAt: '2020-01-01T00:00:00+00:00',
        readableAt: '2020-01-01T00:00:00+00:00',
        createdAt: '2020-01-01T00:00:00+00:00',
        updatedAt: '2020-01-01T00:00:00+00:00',
        version: 1,
      },
    });
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify({
        result: 'ok',
        response: 'collection',
        data: [
          entity('00000000-0000-4000-8000-000000000101', '1', 'English One', 'en'),
          entity('00000000-0000-4000-8000-000000000102', '2', 'English Two', 'en'),
          entity('00000000-0000-4000-8000-000000000103', '1', 'Spanish One', 'es'),
        ],
      }),
    });
  });
}

async function setContentLanguages(page: Page, value: string): Promise<void> {
  await page.goto('/settings/app');
  const scope = page.getByRole('combobox', { name: 'Content language scope' });
  await expect(scope).toBeVisible({ timeout: 30_000 });
  if ((await scope.textContent())?.includes('All languages') === true) {
    await scope.click();
    await page.getByRole('option', { name: 'Selected languages' }).click();
  }
  const field = page.getByRole('textbox', { name: 'Content languages', exact: true });
  await expect(field).toBeVisible({ timeout: 30_000 });
  await field.click();
  await field.selectText();
  await page.keyboard.press('Backspace');
  await page.keyboard.type(`${value},`);
  await field.blur();
  await waitForPingQuiet(page);
}

test('Given mixed-language chapters, When the app content language changes, Then the live chapter list filters and surfaces a typed no-match', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await mockMixedLanguageFeed(page);

  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  const list = page.getByRole('list', { name: 'Chapters' });
  // Fresh profile: no stored content choice resolves all languages.
  await expect(list.getByText('Ch. 1 - English One')).toBeVisible({ timeout: 20_000 });
  await expect(list.getByText('Ch. 2 - English Two')).toBeVisible();
  await expect(list.getByText('Ch. 1 - Spanish One')).toBeVisible();

  await setContentLanguages(page, 'es');
  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  await expect(list.getByText('Ch. 1 - Spanish One')).toBeVisible({ timeout: 20_000 });
  await expect(list.getByText('Ch. 1 - English One')).toHaveCount(0);
  await expect(list.getByText('es').first()).toBeVisible();

  await setContentLanguages(page, 'haw');
  await page.goto(MANGA_PATH);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 30_000 });
  const alert = page.getByTestId('chapter-no-match');
  await expect(alert).toBeVisible({ timeout: 20_000 });
  await expect(alert).toContainText('No chapters in your selected languages');
  await expect(alert).toContainText('This source offers: en, ja');
  await expect(page.getByTestId('chapter-summary')).toHaveText(
    'No chapters in the selected languages.',
  );
  await expect(page.getByText('No chapters available')).toHaveCount(0);
});
