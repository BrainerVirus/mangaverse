import { readFile } from 'node:fs/promises';

import { expect, type Page } from '@playwright/test';

import { MANGADEX_APP_MANGA_ID, grayscalePng, waitForPingQuiet } from './helpers.js';

type Row = Record<string, unknown>;

interface BackupDocument {
  mangaIdentities: Row[];
  library: Row[];
  chapters: Row[];
  chapterReadStates?: Row[];
  [key: string]: unknown;
}

export interface SeedPlan {
  readonly titles: number;
  /** The first this-many titles have a chapter in progress. */
  readonly reading: number;
  /** Every chapter of the first this-many titles was read just now, a title after another. */
  readonly history?: number;
  /** Real titles instead of the numbered ones, each with a cover of its own. */
  readonly names?: readonly string[];
  /** Restored with the titles, so the next document opens in this language and theme. */
  readonly look?: { readonly locale: string; readonly themeId: string; readonly dark: boolean };
}

const LONG_TITLE =
  'The Extraordinarily Long Chronicle of the Summoner Who Would Not Stop Collecting Titles';

export const seedTitle = (index: number): string =>
  index === 1 ? LONG_TITLE : `Seed Title ${String(index + 1).padStart(3, '0')}`;

/** Restores a library of `titles` clones of the fixture title, each with its own chapters. */
export async function seedShelves(page: Page, plan: SeedPlan): Promise<void> {
  const cover = grayscalePng(200, 300, 0x70);
  // Any cover the page asks for is a plain grey picture: the clones share the fixture's cover URL.
  await page.route('**/covers/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: cover }),
  );
  await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
  await expect(page.getByRole('heading', { name: 'Kuro no Shoukanshi' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText('In library', { exact: true })).toBeVisible();
  await waitForPingQuiet(page);

  await page.goto('/backup');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create backup' }).last().click();
  const backup = JSON.parse(
    await readFile(await (await download).path(), 'utf8'),
  ) as BackupDocument;

  const manga = backup.mangaIdentities[0]!;
  const mapping = (manga['providerMappings'] as Row[])[0]!;
  const entry = backup.library[0]!;
  const chapter = backup.chapters[0]!;
  backup.mangaIdentities = [];
  backup.library = [];
  backup.chapters = [];
  delete backup.chapterReadStates;
  const history: Row[] = [];
  backup['readingHistory'] = history;
  for (let index = 0; index < plan.titles; index += 1) {
    const id = `seed-manga-${index}`;
    const mappingId = `seed-map-${index}`;
    backup.mangaIdentities.push({
      ...manga,
      id,
      canonicalTitle: plan.names?.[index] ?? seedTitle(index),
      ...(plan.names === undefined
        ? {}
        : { coverImageUrl: `https://uploads.mangadex.org/covers/x/seed-cover-${index}.png` }),
      providerMappings: [{ ...mapping, id: mappingId, providerMangaId: `seed-${index}` }],
      defaultProviderMappingId: mappingId,
    });
    for (const at of [0, 1, 2]) {
      const chapterId = `seed-ch-${index}-${at}`;
      backup.chapters.push({
        ...chapter,
        id: chapterId,
        mangaId: id,
        providerMappingId: mappingId,
        providerChapterId: chapterId,
        releaseId: chapterId,
        title: `Ch. ${at + 1} - Part ${at + 1}`,
        index: at + 1,
      });
      if (index < (plan.history ?? 0)) {
        history.push({
          id: `seed-read-${index}-${at}`,
          mangaId: id,
          chapterId,
          readAt: new Date(Date.now() - (index * 3 + 3 - at) * 1_000).toISOString(),
        });
      }
    }
    backup.library.push({
      ...entry,
      id: `seed-entry-${index}`,
      mangaId: id,
      ...(index < plan.reading
        ? {
            lastReadChapterId: `seed-ch-${index}-0`,
            lastReadAt: new Date(Date.UTC(2026, 10, 20 - index)).toISOString(),
            progressPercent: 40,
          }
        : {}),
    });
  }

  if (plan.look !== undefined) {
    const { locale, themeId, dark } = plan.look;
    backup.appSettings = { ...(backup.appSettings as Row), locale };
    backup.themeSettings = {
      ...(backup.themeSettings as Row),
      themeId,
      dark,
      appearance: dark ? 'dark' : 'light',
    };
  }

  await page.locator('input[type="file"]').setInputFiles({
    name: 'shelves.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await expect(page.getByText('Valid backup')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Restore \d+ titles?$/ }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Restore \d+ titles?$/ })
    .click();
  // The page may already speak the restored language, so the closed dialog is the signal.
  await expect(page.getByRole('alertdialog')).toHaveCount(0, { timeout: 60_000 });
  await waitForPingQuiet(page);
}
