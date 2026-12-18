import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import { fixturesDir, keepUnsignedProvider, test, TINY_JPEG, waitForPingQuiet } from './helpers.js';

test.describe.configure({ timeout: 90_000 });

// Two distinct titles: the migration batch needs more than one candidate, and
// the recorded fixture only carries a single search result.
const TITLES = [
  { id: 'b6a3f1d0-6b5a-4a1d-9f1e-1e8c1d2a3b4c', title: 'Solo Leveling' },
  { id: '0f86f7c9-2a4f-4d35-8b5e-3f5c1a2b9d10', title: 'Berserk' },
] as const;

const TARGET_MANIFEST_URL = 'https://e2e.example/target/manifest.json';

const UNSELECTED = {
  id: 'a5f0bb11-6d9c-4f39-b1be-4f06c9a8d1a2',
  title: 'Unselected Title',
} as const;

const TARGET_MANIFEST = {
  id: 'demo-target',
  name: 'Demo Target',
  version: '1.0.0',
  source: { url: 'https://e2e.example/target' },
  // No minAppVersion: the reviewed install policy compares it against the app version
  // (apps/web 0.0.1 here), and this fixture exists to exercise migration, not versioning.
  compatibility: { platforms: ['web', 'desktop'] },
  capabilities: { 'discovery.search': true, 'metadata.details': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

function fixtureDetail(id: string, title: string): string {
  const detail = JSON.parse(readFileSync(`${fixturesDir}/detail.json`, 'utf8')) as {
    data: { id: string; attributes: { title: Record<string, string> } };
  };
  detail.data.id = id;
  detail.data.attributes.title = { en: title };
  return JSON.stringify(detail);
}

function fixtureFeed(idPrefix: string): string {
  const feed = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8')) as {
    data: { id: string }[];
  };
  for (const chapter of feed.data) {
    // Chapters are keyed globally, so two titles served the same fixture would
    // collide on chapter ids.
    chapter.id = `${idPrefix}-${chapter.id}`;
  }
  return JSON.stringify(feed);
}

/** Serves distinct manga details plus their chapter feeds. */
async function mockTwoManga(
  page: Page,
  titles: readonly { readonly id: string; readonly title: string }[] = TITLES,
) {
  await page.route('**/api.mangadex.org/**', async (route) => {
    const url = route.request().url();
    const match = titles.find((title) => url.includes(title.id));

    if (url.includes('/at-home/server/')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: readFileSync(`${fixturesDir}/at-home.json`, 'utf8'),
      });
      return;
    }
    if (/\/feed/.test(url)) {
      const index = titles.findIndex((title) => url.includes(title.id));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: fixtureFeed(String(index)),
      });
      return;
    }
    if (match !== undefined) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: fixtureDetail(match.id, match.title),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: readFileSync(`${fixturesDir}/search.json`, 'utf8'),
    });
  });

  await page.route('**/uploads.mangadex.org/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/jpeg', body: TINY_JPEG });
  });
  await page.route('**/*.mangadex.network/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/jpeg', body: TINY_JPEG });
  });
}

/** Wizard step 1 -> step 2; the candidate list only renders after Continue. */
async function continueToTitles(page: Page) {
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Library titles' })).toBeVisible({
    timeout: 20_000,
  });
}

/** Opens the destructive undo confirmation from the result step and confirms it. */
async function confirmUndo(page: Page) {
  await page.getByRole('button', { name: 'Undo this migration' }).click();
  const undoDialog = page.getByRole('alertdialog', { name: 'Undo this migration?' });
  await expect(undoDialog).toBeVisible();
  await undoDialog.getByRole('button', { name: 'Undo migration' }).click();
}

async function addToLibrary(page: Page, id: string, title: string) {
  await page.goto(`/manga/dev-md-${id}`);
  await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByRole('button', { name: 'Add to library' })).toHaveCount(0, {
    timeout: 20_000,
  });
  // The button clears on the in-memory mutation; the next `goto` reloads the
  // document and would drop a snapshot that has not committed yet.
  await waitForPingQuiet(page);
}

/**
 * Reloads the library so only committed adds can seed a later migration batch. The cover
 * grid is virtualized (W3.3 roving window, overscan 3), so a title in a row below the first
 * viewport mounts when its row scrolls in: step the scroller until each title is present
 * before asserting it visible, keeping "every add was committed" intact.
 */
async function expectLibraryTitles(page: Page, titles: readonly string[]) {
  await page.goto('/library');
  const libraryTitles = page.getByRole('region', { name: 'Library titles' });
  await expect(page.locator('[data-library-card]').first()).toBeVisible({ timeout: 20_000 });
  for (const title of titles) {
    const card = libraryTitles.getByText(title, { exact: true });
    for (let attempt = 0; attempt < 24 && (await card.count()) === 0; attempt += 1) {
      await page.locator('main').evaluate((element) => element.scrollBy(0, 240));
      await page.waitForTimeout(100);
    }
    await expect(card).toBeVisible({ timeout: 20_000 });
  }
}

async function installTargetProvider(page: Page) {
  await page.route(TARGET_MANIFEST_URL, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(TARGET_MANIFEST),
    });
  });

  await page.goto('/extensions?install=1');
  await page.getByLabel('Manifest URL').fill(TARGET_MANIFEST_URL);
  await page.getByRole('button', { name: 'Review manifest' }).click();
  await page.getByRole('button', { name: 'Confirm install' }).click();
  await expect(page.getByRole('dialog', { name: 'Install provider' })).toHaveCount(0, {
    timeout: 20_000,
  });
  await expect(page.getByText('Demo Target').first()).toBeVisible({ timeout: 20_000 });
  await keepUnsignedProvider(page, 'demo-target');
}

function candidateRow(page: Page, title: string) {
  return page.locator('ul[aria-label="Migration candidates"] > li').filter({ hasText: title });
}

async function selectProvider(page: Page, name: string, provider: string) {
  await page.getByRole('combobox', { name, exact: true }).click();
  await page.getByRole('option', { name: provider, exact: true }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
}

test('Given two library titles and a target provider without search, When migrating, Then matches, summary, report and undo stay explicit', async ({
  page,
  quickOnboarding,
}) => {
  await mockTwoManga(page);

  for (const title of TITLES) {
    await addToLibrary(page, title.id, title.title);
  }
  await expectLibraryTitles(
    page,
    TITLES.map((title) => title.title),
  );

  await installTargetProvider(page);

  await page.goto('/migration');
  await selectProvider(page, 'Source provider', 'MangaDex');
  await selectProvider(page, 'Target provider', 'Demo Target');
  await continueToTitles(page);

  const candidates = page.getByRole('list', { name: 'Migration candidates' });
  await expect(candidates.locator(':scope > li')).toHaveCount(2, { timeout: 30_000 });

  // The installed target has no runtime binding: each row fails on its own
  // and keeps its retry instead of blanking the page.
  for (const title of TITLES) {
    await expect(candidateRow(page, title.title).getByText(/not installed or enabled/)).toBeVisible(
      {
        timeout: 30_000,
      },
    );
    await expect(
      candidateRow(page, title.title).getByRole('button', { name: 'Retry' }),
    ).toBeVisible();
  }

  await expect(page.getByText('0 of 2 selected · 0 with matches · 0 blocked')).toBeVisible();

  // Manual override is the explicit path when target search cannot run.
  await candidateRow(page, TITLES[0].title)
    .getByLabel('Target provider manga id')
    .fill('solo-leveling-target');
  await candidateRow(page, TITLES[1].title)
    .getByLabel('Target provider manga id')
    .fill('berserk-target');

  await expect(page.getByText('2 of 2 selected · 0 with matches · 0 blocked')).toBeVisible();
  await expect(
    candidateRow(page, TITLES[1].title).getByRole('checkbox', {
      name: `Include ${TITLES[1].title} in migration`,
    }),
  ).toBeChecked();

  await page.getByRole('button', { name: 'Preview migration' }).click();
  await expect(page.getByText('2 title(s) ready to migrate. 0 blocked.')).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole('button', { name: 'Review and apply' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review migration' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Selected mappings (2)' })).toBeVisible();
  await expect(dialog.getByText('Preserved')).toBeVisible();
  await expect(dialog.getByText('Not migrated')).toBeVisible();

  // Opening backup keeps this draft alive in a new tab instead of navigating away.
  const backupTabPromise = page.context().waitForEvent('page');
  await dialog.getByRole('button', { name: 'Open backup' }).click();
  const backupTab = await backupTabPromise;
  await expect(backupTab).toHaveURL(/\/backup/, { timeout: 20_000 });
  await backupTab.close();
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Confirm migration' }).click();

  await expect(page.getByText('2 title(s) migrated. 0 skipped.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Migration verified')).toBeVisible({ timeout: 30_000 });
  const report = page.getByRole('list', { name: 'Migration report items' });
  await expect(report.getByText(TITLES[0].title)).toBeVisible();
  await expect(report.getByText(TITLES[1].title)).toBeVisible();

  const history = page.getByRole('list', { name: 'Migration history' });
  await expect(history.getByRole('listitem')).toHaveCount(2, { timeout: 20_000 });

  // Undo asks for destructive confirmation, then restores the previous mappings.
  await confirmUndo(page);
  await expect(page.getByText('2 title(s) restored.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Undo verified')).toBeVisible({ timeout: 20_000 });

  // History is persisted, not session state: a reload still shows the batch.
  await waitForPingQuiet(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reloadedHistory = page.getByRole('list', { name: 'Migration history' });
  await expect(reloadedHistory.getByRole('listitem')).toHaveCount(2, { timeout: 30_000 });
  await expect(reloadedHistory.getByText(TITLES[0].title)).toBeVisible();
  await expect(reloadedHistory.getByText(TITLES[1].title)).toBeVisible();
});

async function migrateSelectionFromLibrary(page: Page, titles: readonly string[]) {
  await page.goto('/library');
  await page.getByRole('button', { name: 'Select titles' }).click();
  // The windowed grid mounts a selection frame only for rows on screen (W3.3), so start
  // from the grid's top and step down until each title's checkbox is mounted.
  await page.locator('main').evaluate((element) => element.scrollTo(0, 0));
  for (const title of titles) {
    const box = page.getByLabel(`Select ${title}`);
    for (let attempt = 0; attempt < 24 && (await box.count()) === 0; attempt += 1) {
      await page.locator('main').evaluate((element) => element.scrollBy(0, 240));
      await page.waitForTimeout(100);
    }
    await box.check();
  }
  // Migrate lives in the bulk bar's More menu now (W3.3): not a top-level button,
  // and the menu item only exists once More opens (a sheet row on coarse pointers).
  await expect(page.getByRole('button', { name: 'Migrate selected' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Migrate selected' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More selection actions' }).click();
  await page
    .getByRole('menuitem', { name: 'Migrate selected' })
    .or(page.getByRole('button', { name: 'Migrate selected' }))
    .click();
  await expect(page).toHaveURL(/\/advanced\/migration\?ids=/, { timeout: 20_000 });
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const) {
  test.describe(`library bulk migration at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });
    test.describe.configure({ timeout: 180_000 });

    test('Given titles selected in the library, When the bulk bar hands them to migration, Then the batch is prefilled, applied and undone', async ({
      page,
      quickOnboarding,
    }) => {
      await mockTwoManga(page, [...TITLES, UNSELECTED]);

      for (const title of [...TITLES, UNSELECTED]) {
        await addToLibrary(page, title.id, title.title);
      }
      await expectLibraryTitles(
        page,
        [...TITLES, UNSELECTED].map((title) => title.title),
      );
      await installTargetProvider(page);

      await migrateSelectionFromLibrary(
        page,
        TITLES.map((title) => title.title),
      );

      // Both titles came from MangaDex, so the source provider is prefilled
      // and only the handed-over candidates are listed.
      await expect(
        page.getByRole('combobox', { name: 'Source provider', exact: true }),
      ).toContainText('MangaDex', { timeout: 20_000 });
      await expect(page.getByText(/2 selected titles with a mapping on MangaDex/)).toBeVisible();

      await selectProvider(page, 'Target provider', 'Demo Target');
      await continueToTitles(page);

      const candidates = page.getByRole('list', { name: 'Migration candidates' });
      await expect(candidates.locator(':scope > li')).toHaveCount(2, { timeout: 30_000 });
      await expect(candidates.getByText(UNSELECTED.title)).toHaveCount(0);

      for (const title of TITLES) {
        await expect(
          candidateRow(page, title.title).getByText(/not installed or enabled/),
        ).toBeVisible({ timeout: 30_000 });
        await candidateRow(page, title.title)
          .getByLabel('Target provider manga id')
          .fill(`${title.title.toLowerCase().replaceAll(' ', '-')}-target`);
      }

      await page.getByRole('button', { name: 'Preview migration' }).click();
      await expect(page.getByText('2 title(s) ready to migrate. 0 blocked.')).toBeVisible({
        timeout: 20_000,
      });
      await page.getByRole('button', { name: 'Review and apply' }).click();
      await page
        .getByRole('dialog', { name: 'Review migration' })
        .getByRole('button', { name: 'Confirm migration' })
        .click();

      await expect(page.getByText('2 title(s) migrated. 0 skipped.')).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByText('Migration verified')).toBeVisible({ timeout: 30_000 });
      const report = page.getByRole('list', { name: 'Migration report items' });
      await expect(report.getByText(TITLES[0].title)).toBeVisible();
      await expect(report.getByText(TITLES[1].title)).toBeVisible();

      await confirmUndo(page);
      await expect(page.getByText(/2 title\(s\) restored/)).toBeVisible({ timeout: 20_000 });
    });
  });
}

interface BackupMapping {
  id: string;
  providerId: string;
  providerMangaId: string;
  providerTitle?: string;
}

interface BackupIdentity {
  id: string;
  canonicalTitle: string;
  providerMappings: BackupMapping[];
  defaultProviderMappingId: string;
}

interface BackupDocument {
  schemaVersion: number;
  mangaIdentities: BackupIdentity[];
}

/** Adds a source-provider mapping so Demo Target (manifest only) can be the source. */
function withDemoTargetMappings(backup: BackupDocument): BackupDocument {
  return {
    ...backup,
    mangaIdentities: backup.mangaIdentities.map((identity) => ({
      ...identity,
      providerMappings: [
        ...identity.providerMappings,
        {
          id: `demo-map-${identity.id}`,
          providerId: 'demo-target',
          providerMangaId: `demo-${identity.id}`,
          providerTitle: identity.canonicalTitle,
        },
      ],
    })),
  };
}

async function exportBackupJson(page: Page): Promise<string> {
  await page.goto('/backup');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create backup' }).last().click();
  const download = await downloadPromise;
  return readFileSync(await download.path(), 'utf8');
}

async function restoreBackupJson(page: Page, json: string): Promise<void> {
  await page.goto('/backup');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'migration-source.json',
    mimeType: 'application/json',
    buffer: Buffer.from(json),
  });
  await expect(page.getByText('Valid backup')).toBeVisible();
  await page.getByRole('button', { name: /^Restore \d+ titles?$/ }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Restore \d+ titles?$/ })
    .click();
  await expect(page.getByText('Restore complete')).toBeVisible({ timeout: 20_000 });
}

const RANKED_TARGETS: Record<string, { id: string; title: string }[]> = {
  'Solo Leveling': [
    { id: 'e2e-solo-near', title: 'Solo Leveling: Ragnarok' },
    { id: 'e2e-solo-exact', title: 'Solo Leveling' },
  ],
  Berserk: [
    { id: 'e2e-berserk-near', title: 'Berserk of Gluttony' },
    { id: 'e2e-berserk-exact', title: 'Berserk' },
  ],
};

/** Answers the target provider's title search with intentionally out-of-rank order. */
async function mockRankedTargetSearch(page: Page) {
  await page.route(/\/api\.mangadex\.org\/manga\?/, async (route) => {
    const title = new URL(route.request().url()).searchParams.get('title') ?? '';
    const ranked = RANKED_TARGETS[title];
    if (ranked === undefined) {
      await route.fallback();
      return;
    }

    const body = JSON.parse(readFileSync(`${fixturesDir}/search.json`, 'utf8')) as {
      data: Record<string, unknown>[];
      total: number;
    };
    const base = body.data[0]!;
    body.data = ranked.map((candidate) => ({
      ...base,
      id: candidate.id,
      attributes: {
        ...(base['attributes'] as Record<string, unknown>),
        title: { en: candidate.title },
      },
    }));
    body.total = body.data.length;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

test('Given a searchable target provider, When a title is searched, Then the ranked match drives selection and the confirm dialog', async ({
  page,
  quickOnboarding,
}) => {
  await mockTwoManga(page);
  await mockRankedTargetSearch(page);

  for (const title of TITLES) {
    await addToLibrary(page, title.id, title.title);
  }
  await expectLibraryTitles(
    page,
    TITLES.map((title) => title.title),
  );
  await installTargetProvider(page);

  // Seed a Demo Target source mapping through backup restore: only MangaDex
  // ships a runtime search binding, so it must be the target.
  const backup = JSON.parse(await exportBackupJson(page)) as BackupDocument;
  await restoreBackupJson(page, JSON.stringify(withDemoTargetMappings(backup)));

  await page.goto('/migration');
  await selectProvider(page, 'Source provider', 'Demo Target');
  await selectProvider(page, 'Target provider', 'MangaDex');
  await continueToTitles(page);

  const candidates = page.getByRole('list', { name: 'Migration candidates' });
  await expect(candidates.locator(':scope > li')).toHaveCount(2, { timeout: 30_000 });

  const soloRow = candidateRow(page, TITLES[0].title);
  const soloMatches = soloRow.getByRole('list', { name: 'Target matches for Solo Leveling' });
  await expect(soloMatches.getByRole('button').first()).toHaveText(
    /Solo Leveling.*exact.*e2e-solo-exact/,
    { timeout: 30_000 },
  );
  const match = soloMatches.getByRole('button').first();
  await page.emulateMedia({ forcedColors: 'active' });
  for (const selected of [false, true]) {
    await soloRow.getByRole('textbox', { name: 'Target search for Solo Leveling' }).focus();
    await page.keyboard.press('Tab');
    await expect(match).toBeFocused();
    await expect(match).toHaveAttribute('aria-pressed', String(selected));
    await expect(match).toHaveCSS('outline-style', 'solid');
    await expect(match).toHaveCSS('outline-width', '2px');
    if (!selected) await page.keyboard.press('Enter');
  }
  await page.emulateMedia({ forcedColors: 'none' });

  const berserkRow = candidateRow(page, TITLES[1].title);
  const berserkMatches = berserkRow.getByRole('list', {
    name: 'Target matches for Berserk',
  });
  await expect(berserkMatches.getByRole('button').first()).toHaveText(
    /Berserk.*exact.*e2e-berserk-exact/,
    { timeout: 30_000 },
  );
  await berserkMatches.getByRole('button').first().click();

  await expect(page.getByText('2 of 2 selected · 2 with matches · 0 blocked')).toBeVisible();

  await page.getByRole('button', { name: 'Preview migration' }).click();
  await expect(page.getByText('2 title(s) ready to migrate. 0 blocked.')).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Review and apply' }).click();

  const dialog = page.getByRole('dialog', { name: 'Review migration' });
  await expect(dialog.getByText('Solo Leveling (e2e-solo-exact)')).toBeVisible();
  await expect(dialog.getByText('Berserk (e2e-berserk-exact)')).toBeVisible();

  await dialog.getByRole('button', { name: 'Confirm migration' }).click();
  await expect(page.getByText('2 title(s) migrated. 0 skipped.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Migration verified')).toBeVisible({ timeout: 30_000 });

  // No pointer moved for these titles (default/active stayed on MangaDex), so
  // undo reports the batch as already restored instead of failing.
  await confirmUndo(page);
  await expect(
    page.getByText('0 title(s) restored. 2 already matched the previous state.'),
  ).toBeVisible({ timeout: 20_000 });
});

const HANDOFF_LIMIT = 150;

function handoffIds(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `dev-md-00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  );
}

/** Mirrors the router's default array serialization: one JSON `ids` value. */
function handoffUrl(count: number): string {
  return `/migration?ids=${encodeURIComponent(JSON.stringify(handoffIds(count)))}`;
}

test('Given a full-size hand-off link, When migration opens, Then the limit loads and one more id is rejected', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto(handoffUrl(HANDOFF_LIMIT));
  // A full batch must stay inside the 8KB request line an nginx proxy accepts.
  const fullUrl = new URL(page.url());
  expect(fullUrl.pathname.length + fullUrl.search.length).toBeLessThan(8 * 1024);

  // A server 431 would fail this load before the page renders.
  await expect(page.getByRole('heading', { name: 'Migration', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(new RegExp(`${HANDOFF_LIMIT} selected titles`))).toBeVisible();

  await page.goto(handoffUrl(HANDOFF_LIMIT + 1));
  await expect(page.getByText('Too many titles for one migration batch')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(new RegExp(`carries ${HANDOFF_LIMIT + 1} titles`))).toBeVisible();
  await expect(page.getByRole('list', { name: 'Migration candidates' })).toHaveCount(0);
});

test('Given a malformed hand-off link, When migration opens, Then no unfiltered batch appears and clearing restores the page', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/migration?ids=not-a-title-list');

  await expect(page.getByText('Invalid migration link')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('combobox', { name: 'Source provider' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Migration candidates' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear this link' }).click();
  await expect(page.getByRole('combobox', { name: 'Source provider' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText('Invalid migration link')).toHaveCount(0);
});

test('Given a repeated source parameter, When migration opens, Then the invalid-link notice replaces the route error', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/migration?source=mangadex&source=other');

  await expect(page.getByText('Invalid migration link')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('combobox', { name: 'Source provider' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear this link' }).click();
  await expect(page.getByRole('combobox', { name: 'Source provider' })).toBeVisible({
    timeout: 20_000,
  });
});

test('Given a hand-off spanning two source providers, When migration opens, Then it asks for one source and shows no candidates', async ({
  page,
  quickOnboarding,
}) => {
  const ids = JSON.stringify(['id-one', 'id-two']);
  const sources = JSON.stringify(['provider-one', 'provider-two']);
  await page.goto(
    `/migration?ids=${encodeURIComponent(ids)}&sources=${encodeURIComponent(sources)}`,
  );

  await expect(page.getByText('Multiple source providers in this selection')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('combobox', { name: 'Source provider' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Migration candidates' })).toHaveCount(0);
});

test('Given a hand-off whose source provider is not installed, When migration opens, Then it names the provider and lists the title', async ({
  page,
  quickOnboarding,
}) => {
  await mockTwoManga(page, [TITLES[0]]);
  await addToLibrary(page, TITLES[0].id, TITLES[0].title);

  await page.goto('/library');
  await page.getByRole('button', { name: 'Select titles' }).click();
  await page.getByLabel(`Select ${TITLES[0].title}`).check();
  // Migrate lives in the bulk bar's More menu now (W3.3): not a top-level button,
  // and the menu item only exists once More opens (a sheet row on coarse pointers).
  await expect(page.getByRole('button', { name: 'Migrate selected' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Migrate selected' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More selection actions' }).click();
  await page
    .getByRole('menuitem', { name: 'Migrate selected' })
    .or(page.getByRole('button', { name: 'Migrate selected' }))
    .click();
  await expect(page).toHaveURL(/\/advanced\/migration\?ids=/, { timeout: 20_000 });

  const url = new URL(page.url());
  url.searchParams.set('sources', JSON.stringify(['missing-provider']));
  await page.goto(url.toString());

  await expect(page.getByText('Selected source provider is unavailable')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/missing-provider is not installed or enabled/)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Skipped selected titles' })).toHaveText(
    TITLES[0].title,
  );
  await expect(page.getByRole('list', { name: 'Migration candidates' })).toHaveCount(0);
});

test('Given a title with reading progress and an offline download, When migrated, Then preflight reports both, verification passes, downloads stay readable and history undo restores the source', async ({
  page,
  quickOnboarding,
}) => {
  await mockTwoManga(page, [TITLES[0]]);
  const feed = JSON.parse(readFileSync(`${fixturesDir}/feed.json`, 'utf8')) as {
    data: { id: string; attributes: Record<string, unknown> }[];
  };
  const baseChapter = feed.data[0]!;
  const firstChapter = {
    ...baseChapter,
    id: '0-11111111-1111-4111-8111-111111111111',
    attributes: { ...baseChapter.attributes, chapter: '1', title: 'The Summoner', pages: 2 },
  };
  const secondChapter = {
    ...baseChapter,
    id: '0-22222222-2222-4222-8222-222222222222',
    attributes: { ...baseChapter.attributes, chapter: '2', title: 'The Second', pages: 2 },
  };
  const atHome = JSON.parse(readFileSync(`${fixturesDir}/at-home.json`, 'utf8')) as {
    chapter: { data: string[]; dataSaver: string[] };
  };
  atHome.chapter.data = atHome.chapter.data.slice(0, 2);
  atHome.chapter.dataSaver = atHome.chapter.dataSaver.slice(0, 2);
  // Registered last so it takes precedence over mockTwoManga for this title's
  // two short chapters; everything else falls through to the shared fixture.
  await page.route(/\/api\.mangadex\.org\//, async (route) => {
    const url = route.request().url();
    if (url.includes(TITLES[0].id) && /\/feed/.test(url)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...feed, data: [firstChapter, secondChapter] }),
      });
      return;
    }
    if (url.includes('/at-home/server/')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(atHome),
      });
      return;
    }
    await route.fallback();
  });

  await addToLibrary(page, TITLES[0].id, TITLES[0].title);
  await installTargetProvider(page);

  // Read chapter 1 so it is the title's last-read progress.
  await page.goto(`/manga/dev-md-${TITLES[0].id}`);
  await page.getByRole('button', { name: /Ch\. 1 - The Summoner/ }).click({ force: true });
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  await waitForPingQuiet(page);

  // Download chapter 2 and remember its reader target, then go back to chapter 1
  // so the last-read chapter returns to chapter 1.
  await page.goto(`/manga/dev-md-${TITLES[0].id}`);
  await page.getByRole('button', { name: 'More actions for chapter 2' }).click();
  await page.getByRole('menuitem', { name: 'Download', exact: true }).click();
  await expect(page.getByText('1 of 2 chapters offline')).toBeVisible({ timeout: 60_000 });
  await waitForPingQuiet(page);
  await page.getByRole('button', { name: /Ch\. 2 - The Second/ }).click({ force: true });
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  const downloadedReaderUrl = page.url();
  await waitForPingQuiet(page);
  await page.goto(`/manga/dev-md-${TITLES[0].id}`);
  await page.getByRole('button', { name: /Ch\. 1 - The Summoner/ }).click({ force: true });
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  await waitForPingQuiet(page);

  await page.goto('/migration');
  await selectProvider(page, 'Source provider', 'MangaDex');
  await selectProvider(page, 'Target provider', 'Demo Target');
  await continueToTitles(page);
  const candidates = page.getByRole('list', { name: 'Migration candidates' });
  await expect(candidates.locator(':scope > li')).toHaveCount(1, { timeout: 30_000 });
  await candidates.getByLabel('Target provider manga id').fill('solo-leveling-target');
  await page.getByRole('button', { name: 'Preview migration' }).click();

  // Preflight reports the retained download and the honest last-read situation.
  await expect(page.getByRole('heading', { name: 'Preflight review' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText('Offline downloads stay on the old source')).toBeVisible();
  await expect(page.getByText(/Downloads kept on the old source: 1 \(1 offline\)/)).toBeVisible();
  await expect(page.getByText(/Last read on the old source: Ch\. 1 \(/)).toBeVisible();
  await expect(page.getByText(/Target has no cached chapters yet/)).toBeVisible();
  await expect(
    page.getByText(/Old chapters, reading progress and downloads stay on the old source mapping/),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Review and apply' }).click();
  await page
    .getByRole('dialog', { name: 'Review migration' })
    .getByRole('button', { name: 'Confirm migration' })
    .click();

  // Applying shows progress, then the local verification re-reads the DB.
  await expect(page.getByText('1 title(s) migrated. 0 skipped.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Migration verified')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Downloads kept on the old source: 1 (1 offline).')).toBeVisible();
  await expect(
    page.getByText(/Reading progress stays on the old source \(Ch\. 1, \d+%\)\./),
  ).toBeVisible();
  await expect(page.getByText('Library entry is readable; continue resolves.')).toBeVisible();

  // The download row stays in Storage and the old downloaded chapter still opens
  // with network access cut, proving the retired mapping's page cache is intact.
  await page.goto('/storage');
  const storageDownloads = page.getByRole('list', { name: 'Downloaded chapters' });
  await expect(storageDownloads).toContainText(TITLES[0].title, { timeout: 20_000 });
  await expect(storageDownloads).toContainText('Ch. 2 - The Second');
  await expect(
    storageDownloads.getByRole('button', { name: /Remove download: .*The Second/ }),
  ).toBeVisible();

  await page.route('**/api.mangadex.org/**', (route) => route.abort('failed'));
  await page.route('**/*.mangadex.network/**', (route) => route.abort('failed'));
  await page.goto(downloadedReaderUrl);
  await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
  const image = page.getByTestId('reader-surface').locator('img').first();
  await expect
    .poll(async () => image.evaluate((img: HTMLImageElement) => img.naturalWidth > 0), {
      timeout: 20_000,
    })
    .toBe(true);

  // Reloading migration keeps history. Undo from the history list asks first and
  // then restores the source mapping with a rollback verification report.
  await page.goto('/migration');
  const history = page.getByRole('list', { name: 'Migration history' });
  await expect(history.getByRole('listitem')).toHaveCount(1, { timeout: 20_000 });
  await history
    .getByRole('button', { name: `Undo migration batch for ${TITLES[0].title}` })
    .click();
  const undoDialog = page.getByRole('alertdialog', { name: 'Undo this migration?' });
  await expect(undoDialog).toContainText(/offline downloads stay in place/);
  await undoDialog.getByRole('button', { name: 'Undo migration' }).click();
  await expect(page.getByText('Migration undone')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/1 title\(s\) restored\./)).toBeVisible();
  await expect(page.getByText('Undo verified')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Previous provider mappings are restored.')).toBeVisible();
  await expect(history.getByText('Undone')).toBeVisible();

  await page.goto('/storage');
  await expect(page.getByRole('list', { name: 'Downloaded chapters' })).toContainText(
    'The Second',
    {
      timeout: 20_000,
    },
  );
  await page.goto(`/manga/dev-md-${TITLES[0].id}`);
  await expect(page.getByRole('button', { name: /Ch\. 1 - The Summoner/ })).toBeVisible({
    timeout: 30_000,
  });
});
