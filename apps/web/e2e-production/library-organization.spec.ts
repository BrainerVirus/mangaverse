import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import {
  closeLibraryFilters,
  fixturesDir,
  openCategoryManager,
  openLibraryFilters,
  test,
  waitForPingQuiet,
  startLibrarySelection,
  setLibrarySort,
  openLibrarySearch,
} from './helpers.js';
import { routeMangaDex } from './mangadex-route.js';

const MANGA_PATH = '/manga/dev-md-dc332d04-d3b0-413c-a767-70f5e451b031';
const TITLE = 'Kuro no Shoukanshi';

const SECOND_MANGA_ID = 'e2e00000-0000-4000-8000-000000000002';
const SECOND_TITLE = 'Second Signal';
const SECOND_PATH = `/manga/dev-md-${SECOND_MANGA_ID}`;

test.describe.configure({ timeout: 180_000 });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(`${fixturesDir}/${name}`, 'utf8')) as T;
}

/**
 * Serves a second manga by cloning the recorded fixtures under another id.
 * Registered after the shared mock, so it wins for these URLs and delegates
 * everything else back to the recorded responses.
 */
async function mockSecondTitle(page: Page): Promise<void> {
  const detail = readFixture<{
    data: { id: string; attributes: { title: Record<string, string> } };
  }>('detail.json');
  const secondDetail = structuredClone(detail);
  secondDetail.data.id = SECOND_MANGA_ID;
  secondDetail.data.attributes.title = { en: SECOND_TITLE };

  const feed = readFixture<{ data: { id: string }[] }>('feed.json');
  const secondFeed = {
    ...feed,
    // Chapter and page ids derive from the provider chapter id, so the clone
    // needs distinct ids per chapter.
    data: feed.data.map((chapter, index) => ({
      ...chapter,
      id: chapter.id.replace(/^[0-9a-f]{8}/, `e2e0000${index + 1}`),
    })),
  };

  await routeMangaDex(page, 'all', async (route, url) => {
    if (url.includes(`/manga/${SECOND_MANGA_ID}/feed`)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(secondFeed),
      });
    }
    if (new RegExp(`/manga/${SECOND_MANGA_ID}(\\?|$)`).test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(secondDetail),
      });
    }
    return route.fallback();
  });
}

async function addTitleToLibrary(page: Page, path: string, title: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library')).toBeVisible();
  await waitForPingQuiet(page);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
}

async function addToLibrary(page: Page): Promise<void> {
  await addTitleToLibrary(page, MANGA_PATH, TITLE);
}

async function readFirstChapter(page: Page, path: string): Promise<void> {
  await page.goto(path);
  const chapter = page.getByRole('button', { name: /^Open Chapter 1\b/ }).first();
  await expect(chapter).toBeVisible({ timeout: 30_000 });
  await chapter.click({ force: true });
  await expect(page).toHaveURL(/\/reader\/dev-md-ch-/);
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 20_000 });
  // The full quiet window covers the 750 ms progress debounce and its flush.
  await waitForPingQuiet(page);
}

async function expectSortLabel(page: Page, label: string): Promise<void> {
  await openLibraryFilters(page);
  await expect(page.getByRole('combobox', { name: 'Sort library' })).toContainText(label);
  await closeLibraryFilters(page);
}

async function selectSort(page: Page, label: string): Promise<void> {
  await setLibrarySort(page, label);
}

async function expectCardTitles(page: Page, titles: readonly string[]): Promise<void> {
  await expect(page.locator('[data-library-card] [data-manga-card-title]')).toHaveText(titles);
}

async function createCategory(page: Page, name: string, pin = true): Promise<void> {
  await openCategoryManager(page);
  await page.getByLabel('New category').fill(name);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  if (pin) {
    await page.getByRole('button', { name: `Pin ${name}` }).click();
    await expect(page.getByRole('button', { name: `Unpin ${name}` })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('radio', { name, exact: true })).toBeVisible({ timeout: 20_000 });
}

async function assignCategoryToTitle(page: Page, name: string): Promise<void> {
  await startLibrarySelection(page);
  await page.getByLabel(`Select ${TITLE}`).check();
  await page.getByRole('button', { name: 'Bulk categories' }).click();
  await page.getByLabel(name, { exact: true }).check();
  await page.getByRole('button', { name: 'Add to selected' }).click();
  await waitForPingQuiet(page);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('Given a library title, When a category is created, assigned, filtered, sorted and bulk-edited, Then it survives a reload', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await addToLibrary(page);

  await createCategory(page, 'Fantasy');
  await assignCategoryToTitle(page, 'Fantasy');

  // Category filter narrows the library to the assigned title.
  await page.getByRole('radio', { name: 'Fantasy', exact: true }).click();
  await expect(page.locator('[data-library-card]')).toHaveCount(1);

  // Sort by title keeps the same result and is a real select interaction.
  await selectSort(page, 'Title · A–Z');
  await expect(page.locator('[data-library-card]')).toHaveCount(1);

  // Bulk favorite and status changes on the selected title.
  await openLibraryFilters(page);
  await page.getByRole('button', { name: 'Favorites' }).click();
  await expect(page.locator('[data-library-card]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Favorites' }).click();
  await closeLibraryFilters(page);

  await page.getByLabel(`Select ${TITLE}`).check();
  await page.getByRole('button', { name: 'Favorite selected', exact: true }).click();
  await page.getByLabel('Set status for selected').click();
  await page.getByRole('option', { name: 'Completed' }).click();
  await page.getByRole('button', { name: 'More selection actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Unfavorite selected' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await waitForPingQuiet(page);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });

  // Pinned category and filters survive with the stored data.
  await expect(page.getByRole('radio', { name: 'Fantasy', exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'Fantasy', exact: true }).click();
  await expect(page.locator('[data-library-card]')).toHaveCount(1);

  await openLibraryFilters(page);
  await page
    .getByRole('dialog', { name: 'Filters' })
    .getByRole('radio', { name: 'Completed' })
    .click();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await closeLibraryFilters(page);
  await expect(page.locator('[data-library-card]').first()).toBeVisible();

  // The title detail reads back the persisted favorite and category.
  await page.goto(MANGA_PATH);
  await page.getByRole('button', { name: `More actions for ${TITLE}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Remove favorite' })).toBeVisible();
  await page.keyboard.press('Escape');
  // The category editor lives on the About tab since the W3.2 detail redesign (§3.5).
  await page.getByRole('tab', { name: 'About' }).click();
  await expect(page.getByRole('button', { name: 'Fantasy', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('Given a library card, When status and favorite are changed from its overflow menu, Then the card and menu reflect the change and survive a reload', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await addToLibrary(page);
  // A list row shows its status; the grid's small covers do not.
  await page.goto('/library?layout=list');
  const card = page.locator('[data-library-card]').filter({ hasText: TITLE }).first();
  await expect(card).toBeVisible({ timeout: 20_000 });

  await page
    .locator('[data-library-card]')
    .getByRole('button', { name: `More actions for ${TITLE}` })
    .click();
  await expect(
    page.getByRole('menuitemradio', { name: 'Status: Planned (current)' }),
  ).toBeVisible();
  await page.getByRole('menuitemradio', { name: 'Status: Reading' }).click();
  await expect(page.getByText('Status set to Reading').first()).toBeVisible({ timeout: 10_000 });
  await expect(card.locator('[data-manga-card-status]')).toHaveText('Reading');
  await expect(page.getByRole('menu')).toHaveCount(0);

  await page
    .locator('[data-library-card]')
    .getByRole('button', { name: `More actions for ${TITLE}` })
    .click();
  await page.getByRole('menuitem', { name: 'Categories' }).click();
  const categoriesDialog = page.getByRole('dialog', { name: 'Categories' });
  await expect(categoriesDialog).toBeVisible();
  await categoriesDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(categoriesDialog).toHaveCount(0);

  await page
    .locator('[data-library-card]')
    .getByRole('button', { name: `More actions for ${TITLE}` })
    .click();
  await page.getByRole('menuitem', { name: 'Favorite' }).click();
  await expect(page.getByText('Added to favorites').first()).toBeVisible({ timeout: 10_000 });
  await page
    .locator('[data-library-card]')
    .getByRole('button', { name: `More actions for ${TITLE}` })
    .click();
  await expect(page.getByRole('menuitem', { name: 'Remove favorite' })).toBeVisible();
  await page.keyboard.press('Escape');
  await waitForPingQuiet(page);

  await page.reload({ waitUntil: 'domcontentloaded' });
  const reloadedCard = page.locator('[data-library-card]').filter({ hasText: TITLE }).first();
  await expect(reloadedCard).toBeVisible({ timeout: 20_000 });
  await expect(reloadedCard.locator('[data-manga-card-status]')).toHaveText('Reading', {
    timeout: 20_000,
  });
  await page
    .locator('[data-library-card]')
    .getByRole('button', { name: `More actions for ${TITLE}` })
    .click();
  await expect(page.getByRole('menuitem', { name: 'Remove favorite' })).toBeVisible();
  await expect(
    page.getByRole('menuitemradio', { name: 'Status: Reading (current)' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Given two titles read in order, When a newer-added title is favorited, Then last read still follows reading time', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockSecondTitle(page);

  // Second Signal is added first, so Kuro is the newer-added title.
  await addTitleToLibrary(page, SECOND_PATH, SECOND_TITLE);
  await addTitleToLibrary(page, MANGA_PATH, TITLE);

  await readFirstChapter(page, MANGA_PATH);
  await readFirstChapter(page, SECOND_PATH);
  await page.goto('/library');
  await expect(page.locator('[data-library-card]')).toHaveCount(2);

  // Reading order, newest first. The quiet window between reads orders the
  // read-state timestamps.
  await selectSort(page, 'Last read · recent');
  await expectSortLabel(page, 'Last read · recent');
  await expectCardTitles(page, [SECOND_TITLE, TITLE]);

  // Favoriting bumps library_entries.updated_at; it must not count as a read.
  await startLibrarySelection(page);
  await page.getByLabel(`Select ${TITLE}`).check();
  await page.getByRole('button', { name: 'Favorite selected', exact: true }).click();
  await waitForPingQuiet(page);
  await expectCardTitles(page, [SECOND_TITLE, TITLE]);

  // Reading the other title now moves it first, and the change survives a reload.
  await readFirstChapter(page, MANGA_PATH);
  await page.goto('/library');
  await selectSort(page, 'Last read · recent');
  await expectCardTitles(page, [TITLE, SECOND_TITLE]);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-library-card]')).toHaveCount(2, { timeout: 20_000 });
  await selectSort(page, 'Last read · recent');
  await expectCardTitles(page, [TITLE, SECOND_TITLE]);

  // The other new sort options query real columns and keep both titles.
  for (const label of ['Unread · most', 'Progress · furthest', 'Shop · A–Z']) {
    await selectSort(page, label);
    await expectSortLabel(page, label);
    await expect(page.locator('[data-library-card]')).toHaveCount(2);
  }
});

test('Given a phone viewport, When categories are organized, Then the page fits and pinning persists', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await addToLibrary(page);
  await expectNoHorizontalOverflow(page);

  await createCategory(page, 'Mobile shelf', false);
  await expectNoHorizontalOverflow(page);

  // Pin through the manager on the narrow viewport.
  await openCategoryManager(page);
  await page.getByRole('button', { name: 'Pin Mobile shelf' }).click();
  await expect(page.getByRole('button', { name: 'Unpin Mobile shelf' })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  await assignCategoryToTitle(page, 'Mobile shelf');
  await page.getByRole('radio', { name: 'Mobile shelf', exact: true }).click();
  await expect(page.locator('[data-library-card]')).toHaveCount(1);
  await expectNoHorizontalOverflow(page);

  await waitForPingQuiet(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('radio', { name: 'Mobile shelf', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('Given active filters, When a view is saved, renamed, applied and deleted, Then the chip persists across a reload', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await addToLibrary(page);

  // With no filters active the save affordance is visible but disabled.
  await openLibraryFilters(page);
  await expect(page.getByRole('button', { name: 'Save view', exact: true })).toBeDisabled();
  await closeLibraryFilters(page);

  await (await openLibrarySearch(page)).fill('Kuro');
  await expect(page).toHaveURL(/q=Kuro/);
  await openLibraryFilters(page);
  const saveView = page.getByRole('button', { name: 'Save view', exact: true });
  await expect(saveView).toBeEnabled();
  await saveView.click();

  const saveDialog = page.getByRole('dialog', { name: 'Save this view' });
  await expect(saveDialog).toBeVisible();
  await saveDialog.getByLabel('View name').fill('Kuro shelf');
  await saveDialog.getByRole('button', { name: 'Save view' }).click();
  await expect(saveDialog).toBeHidden();

  const views = page.getByRole('radiogroup', { name: 'Saved views' });
  const chip = views.getByRole('radio', { name: 'Kuro shelf', exact: true });
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute('aria-checked', 'true');

  // Clearing the search drops the active state without deleting the view.
  await (await openLibrarySearch(page)).fill('');
  await expect(page).not.toHaveURL(/q=Kuro/);
  await expect(chip).toHaveAttribute('aria-checked', 'false');

  await waitForPingQuiet(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });

  // The saved view persisted in SQLite and applies its stored filter on click.
  const reloadedChip = page
    .getByRole('radiogroup', { name: 'Saved views' })
    .getByRole('radio', { name: 'Kuro shelf', exact: true });
  await expect(reloadedChip).toBeVisible({ timeout: 20_000 });
  await reloadedChip.click();
  await expect(page).toHaveURL(/shelf=/);
  await expect(page.getByRole('searchbox', { name: 'Search library' })).toHaveCount(0);
  await expect(reloadedChip).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-library-card]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Clear shelf' })).toBeVisible();

  // Rename and delete live in the saved-views manager; deletion confirms in an alertdialog.
  await page.getByRole('button', { name: 'Manage saved views' }).click();
  const manager = page.getByRole('dialog', { name: 'Manage saved views' });
  await expect(manager).toBeVisible();
  await manager.getByRole('button', { name: 'Rename Kuro shelf' }).click();
  const renameInput = manager.getByRole('textbox', { name: 'Rename Kuro shelf' });
  await renameInput.fill('My Kuro');
  await manager.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(manager.getByText('My Kuro')).toBeVisible();
  await manager.getByRole('button', { name: 'Done', exact: true }).click();

  const renamedChip = page
    .getByRole('radiogroup', { name: 'Saved views' })
    .getByRole('radio', { name: 'My Kuro', exact: true });
  await expect(renamedChip).toBeVisible();

  await waitForPingQuiet(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Manage saved views' }).click();
  const managerAgain = page.getByRole('dialog', { name: 'Manage saved views' });
  await expect(managerAgain.getByText('My Kuro')).toBeVisible();
  await managerAgain.getByRole('button', { name: 'Delete My Kuro' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete “My Kuro”?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Delete view' }).click();
  await expect(managerAgain.getByText('My Kuro')).toHaveCount(0);
  await managerAgain.getByRole('button', { name: 'Done', exact: true }).click();

  await expect(page.getByRole('radiogroup', { name: 'Saved views' })).toHaveCount(0);
  await waitForPingQuiet(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('radiogroup', { name: 'Saved views' })).toHaveCount(0);
});

test('Given the Settings shelf editor, When a shelf is created, applied, edited, reloaded and deleted, Then membership updates live', async ({
  page,
  quickOnboarding,
  mockMangaDex,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await addToLibrary(page);
  // A mouse finds the menu button on a list row; a lone title's own card opens it on right-click.
  await page.goto('/library?layout=list');

  // Set the title to Reading so the default shelf rule matches it.
  await page
    .locator('[data-library-card]')
    .getByRole('button', { name: `More actions for ${TITLE}` })
    .click();
  await page.getByRole('menuitemradio', { name: 'Status: Reading' }).click();
  await expect(page.getByText('Status set to Reading').first()).toBeVisible({ timeout: 10_000 });
  await waitForPingQuiet(page);

  // Reach the editor from the Settings hub and create a shelf with the default rule.
  await page.goto('/settings');
  await page.getByRole('button', { name: /Smart shelves/ }).click();
  await expect(page).toHaveURL(/\/settings\/shelves$/);
  await expect(page.getByRole('heading', { name: 'Smart shelves', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New shelf' }).first().click();
  const createDialog = page.getByRole('dialog', { name: 'New smart shelf' });
  await expect(createDialog).toBeVisible();
  await createDialog.getByLabel('View name').fill('Reading shelf');
  await createDialog.getByRole('button', { name: 'Add rule' }).click();
  await expect(createDialog.getByText('Matches 1 title')).toBeVisible();
  await createDialog.getByRole('button', { name: 'Create shelf' }).click();
  await expect(createDialog).toBeHidden();
  await expect(page.getByText('Reading shelf')).toBeVisible();
  await expect(page.getByText('All rules · 1 rule')).toBeVisible();

  // The shelf persists in SQLite across a reload.
  await waitForPingQuiet(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Reading shelf')).toBeVisible({ timeout: 20_000 });

  // Its chip filters the library live; editing the title moves it out of the shelf.
  await page.goto('/library?layout=list');
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
  const chip = page
    .getByRole('radiogroup', { name: 'Saved views' })
    .getByRole('radio', { name: 'Reading shelf', exact: true });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(page).toHaveURL(/shelf=/);
  await expect(chip).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-library-card]')).toHaveCount(1);

  await page
    .locator('[data-library-card]')
    .getByRole('button', { name: `More actions for ${TITLE}` })
    .click();
  await page.getByRole('menuitemradio', { name: 'Status: Completed' }).click();
  await expect(page.getByText('Status set to Completed').first()).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.locator('[data-library-card]')).toHaveCount(0);
  await expect(page.getByText('No titles match “Reading shelf”')).toBeVisible();
  await page.getByRole('button', { name: 'Clear shelf' }).first().click();
  await expect(page.locator('[data-library-card]')).toHaveCount(1);

  // Edit the rule to Favorite in Settings; results update without re-saving the view.
  await page.goto('/settings/shelves');
  await expect(page.getByText('Reading shelf')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Edit Reading shelf' }).click();
  const editDialog = page.getByRole('dialog', { name: 'Edit smart shelf' });
  await editDialog.getByRole('combobox', { name: 'Rule 1 field' }).click();
  await page.getByRole('option', { name: 'Favorite' }).click();
  await editDialog.getByRole('button', { name: 'Save shelf' }).click();
  await expect(editDialog).toBeHidden();
  await waitForPingQuiet(page);

  await page.goto('/library?layout=list');
  const editedChip = page
    .getByRole('radiogroup', { name: 'Saved views' })
    .getByRole('radio', { name: 'Reading shelf', exact: true });
  await editedChip.click();
  await expect(page.locator('[data-library-card]')).toHaveCount(0);
  await expect(page.getByText('No titles match “Reading shelf”')).toBeVisible();

  await page.getByRole('button', { name: 'Clear shelf' }).first().click();
  await expect(page.locator('[data-library-card]')).toHaveCount(1);
  await page
    .locator('[data-library-card]')
    .getByRole('button', { name: `More actions for ${TITLE}` })
    .click();
  await page.getByRole('menuitem', { name: 'Favorite' }).click();
  await expect(page.getByText('Added to favorites').first()).toBeVisible({ timeout: 10_000 });
  await waitForPingQuiet(page);
  await editedChip.click();
  await expect(page.locator('[data-library-card]')).toHaveCount(1);

  // The active shelf restores from the URL and still matches after reload.
  await waitForPingQuiet(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-library-card]')).toHaveCount(1, { timeout: 20_000 });
  await expect(
    page
      .getByRole('radiogroup', { name: 'Saved views' })
      .getByRole('radio', { name: 'Reading shelf', exact: true }),
  ).toHaveAttribute('aria-checked', 'true');

  // Delete the shelf from Settings after a destructive confirmation.
  await page.goto('/settings/shelves');
  await page.getByRole('button', { name: 'Delete Reading shelf' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete “Reading shelf”?' });
  await confirm.getByRole('button', { name: 'Delete shelf' }).click();
  await expect(page.getByText('Reading shelf')).toHaveCount(0);
  await waitForPingQuiet(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('No smart shelves yet')).toBeVisible({ timeout: 20_000 });

  await page.goto('/library?layout=list');
  await expect(page.getByRole('radiogroup', { name: 'Saved views' })).toHaveCount(0);
});
