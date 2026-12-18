// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import {
  BACKUP_SCHEMA_VERSION,
  getDefaultReaderSettings,
  validateBackupDocument,
  type ThemeDefinition,
} from '@app/shared';
import { getChapter, listThemeDefinitions, createSqlJsHarness } from '@/data/testing';
import { listChapterWindow } from '@/data/manga-detail-repository';
import { getThemePreset, presetToThemeDefinition } from '@/features/theme';

import {
  applyBackupImport,
  BackupPage,
  buildBackupFilename,
  createBackupExport,
  parseBackupFileContent,
  previewBackupImport,
  serializeBackupDocument,
  summarizeRestorePreview,
} from './index.js';

describe('backup exports', () => {
  it('exports the backup feature surface', () => {
    expect(typeof BackupPage).toBe('function');
    expect(typeof createBackupExport).toBe('function');
    expect(typeof parseBackupFileContent).toBe('function');
    expect(typeof previewBackupImport).toBe('function');
    expect(typeof applyBackupImport).toBe('function');
  });
});

describe('parseBackupFileContent', () => {
  it('rejects invalid JSON', () => {
    const result = parseBackupFileContent('{not-json');
    expect(result.ok).toBe(false);
  });

  it('rejects malformed v5 with a typed error before any restore', () => {
    const result = parseBackupFileContent(
      JSON.stringify({
        schemaVersion: 5,
        metadata: { createdAt: '2026-12-14T00:00:00.000Z', appVersion: 'test' },
        library: [],
        mangaIdentities: [],
        sourceReferences: [],
        readerSettings: getDefaultReaderSettings(),
        providerSettings: { providerSnapshots: [] },
        themeSettings: { themeId: 'default', dark: false },
        chapters: [
          {
            id: 'c1',
            mangaId: 'm1',
            providerMappingId: 'map1',
            language: { kind: 'unknown-enum' },
            title: 'Chapter',
            index: 1,
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('backup.invalid');
    expect(result.issues.map((issue) => issue.path)).toContain('chapters.0.language');
  });

  it('validates a minimal backup document', () => {
    const doc = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      metadata: { createdAt: new Date().toISOString(), appVersion: '0.0.1' },
      library: [],
      mangaIdentities: [],
      sourceReferences: [],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { presetId: 'default', dark: false },
    };
    const result = parseBackupFileContent(JSON.stringify(doc));
    expect(result.ok).toBe(true);
  });
});

function backupWithTheme(change: (definition: ThemeDefinition) => ThemeDefinition): unknown {
  const definition = change({
    ...presetToThemeDefinition(getThemePreset('default')),
    id: 'custom:bad',
    name: 'Bad theme',
  });
  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    metadata: { createdAt: new Date().toISOString(), appVersion: '0.0.1' },
    library: [],
    mangaIdentities: [],
    sourceReferences: [],
    readerSettings: getDefaultReaderSettings(),
    providerSettings: { providerSnapshots: [] },
    themeSettings: { themeId: definition.id, dark: false },
    themes: [definition],
  };
}

describe('backup theme color validation', () => {
  it('accepts and persists a valid custom theme', async () => {
    const doc = backupWithTheme((definition) => ({
      ...definition,
      id: 'custom:valid',
      name: 'Valid theme',
      light: {
        ...definition.light,
        seeds: { ...definition.light.seeds, background: 'oklch(0.98 0.01 240)' },
        overrides: { ...definition.light.overrides, '--ring': 'oklch(0.6 0.12 250)' },
      },
    }));

    const { db } = await createSqlJsHarness();
    const preview = await previewBackupImport(db, doc);
    expect(preview.backupOk).toBe(true);
    expect(preview.backupIssues).toEqual([]);

    const restored = await applyBackupImport(db, doc);
    expect(restored.ok).toBe(true);

    const persisted = await listThemeDefinitions(db);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ id: 'custom:valid', name: 'Valid theme' });
    expect(persisted[0]?.light.seeds.background).toBe('oklch(0.98 0.01 240)');
    expect(persisted[0]?.light.overrides?.['--ring']).toBe('oklch(0.6 0.12 250)');
    expect(persisted[0]?.dark.seeds.foreground).toBe('#f5f2eb');
  });

  it('rejects a non-color seed in the preview report', async () => {
    const doc = backupWithTheme((definition) => ({
      ...definition,
      light: {
        ...definition.light,
        seeds: { ...definition.light.seeds, background: 'not-a-color' },
      },
    }));
    // The structural schema in @app/shared cannot use culori, so it accepts it.
    expect(validateBackupDocument(doc).ok).toBe(true);

    const { db } = await createSqlJsHarness();
    const preview = await previewBackupImport(db, doc);
    expect(preview.backupOk).toBe(false);
    expect(preview.backupIssues[0]).toMatchObject({
      path: 'themes.0.light.seeds.background',
      code: 'backup.invalid',
    });
  });

  it('rejects a url() override before anything is persisted', async () => {
    const doc = backupWithTheme((definition) => ({
      ...definition,
      light: {
        ...definition.light,
        overrides: {
          ...definition.light.overrides,
          '--ring': 'url(https://example.com/evil.svg)',
        },
      },
    }));
    expect(validateBackupDocument(doc).ok).toBe(true);

    const { db } = await createSqlJsHarness();
    const result = await applyBackupImport(db, doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain('themes.0.light.overrides.--ring');
    expect(await listThemeDefinitions(db)).toEqual([]);
  });
});

describe('summarizeRestorePreview', () => {
  it('blocks restore when backup validation fails', () => {
    const summary = summarizeRestorePreview({
      backupOk: false,
      backupIssues: [{ path: 'schemaVersion', code: 'backup.invalid', message: 'bad schema' }],
      previewIssues: [],
      schemaVersion: null,
      counts: {
        libraryEntries: 0,
        categories: 0,
        categoryMemberships: 0,
        chapters: 0,
        chapterReadStates: 0,
        readingHistory: 0,
        migrationHistory: 0,
        libraryViews: 0,
        releaseEvents: 0,
        releaseBaselines: 0,
      },
    });
    expect(summary.canRestore).toBe(false);
    expect(summary.errorCount).toBe(1);
  });
});

describe('backup duplicate library entries', () => {
  const duplicateDoc = {
    schemaVersion: 1,
    metadata: { createdAt: new Date().toISOString(), appVersion: '0.0.1' },
    library: [
      {
        id: 'lib-keeper',
        mangaId: 'm-dup',
        favorite: false,
        categoryIds: ['cat-a', 'cat-b'],
        status: 'on_hold',
        unreadCount: 4,
        lastReadChapterId: 'ch-keeper',
        progressPercent: 20,
        notes: 'keeper note',
        addedAt: '2025-01-10T00:00:00.000Z',
        updatedAt: '2025-02-01T00:00:00.000Z',
      },
      {
        id: 'lib-loser',
        mangaId: 'm-dup',
        favorite: true,
        categoryIds: ['cat-b', 'cat-c'],
        status: 'reading',
        unreadCount: 9,
        lastReadChapterId: 'ch-loser',
        progressPercent: 75,
        notes: 'loser note',
        addedAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-15T00:00:00.000Z',
      },
    ],
    mangaIdentities: [
      {
        id: 'm-dup',
        canonicalTitle: 'Duplicate Manga',
        alternativeTitles: [],
        authors: [],
        artists: [],
        tags: [],
        status: 'unknown',
        contentRating: 'unknown',
        providerMappings: [{ id: 'map-1', providerId: 'prov-1', providerMangaId: 'remote-1' }],
        defaultProviderMappingId: 'map-1',
        merged: false,
      },
    ],
    installedExtensions: [],
    readerSettings: getDefaultReaderSettings(),
    providerSettings: { providerSnapshots: [] },
    themeSettings: { themeId: 'default', dark: false },
  };

  it('previews a warning and applies one merged entry without a preview', async () => {
    const { db } = await createSqlJsHarness();

    const preview = await previewBackupImport(db, duplicateDoc);
    expect(preview.backupOk).toBe(true);
    expect(summarizeRestorePreview(preview).canRestore).toBe(true);
    expect(preview.previewIssues).toContainEqual(
      expect.objectContaining({
        code: 'restore.library_duplicates_merged',
        severity: 'warning',
        details: { mangaId: 'm-dup', keptId: 'lib-keeper', droppedCount: 1 },
      }),
    );
    expect(preview.previewIssues).toContainEqual(
      expect.objectContaining({
        code: 'restore.library_resume_chapter_dropped',
        severity: 'warning',
      }),
    );

    // Applying the same document without calling preview first must still dedupe.
    const restored = await applyBackupImport(db, duplicateDoc);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.value.library).toEqual([
      {
        id: 'lib-keeper',
        mangaId: 'm-dup',
        favorite: true,
        categoryIds: ['cat-a', 'cat-b', 'cat-c'],
        status: 'on_hold',
        unreadCount: 4,
        notes: 'keeper note',
        addedAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-02-01T00:00:00.000Z',
      },
    ]);
    // The merged resume chapter is not kept by this legacy restore.
    expect(restored.value.library[0]?.lastReadChapterId).toBeUndefined();
    expect(restored.value.library[0]?.progressPercent).toBeUndefined();
  });

  it('does not report duplicate merges for unique library entries', async () => {
    const { db } = await createSqlJsHarness();
    const doc = {
      ...duplicateDoc,
      library: [duplicateDoc.library[0]!],
    };

    const preview = await previewBackupImport(db, doc);

    expect(preview.backupOk).toBe(true);
    expect(
      preview.previewIssues.some((issue) => issue.code === 'restore.library_duplicates_merged'),
    ).toBe(false);
  });
});

describe('legacy v4 restore on the v5 codec', () => {
  it('restores a pre-S8 fixture and keeps und chapters addressable through S12', async () => {
    const fixture = JSON.parse(
      readFileSync(
        new URL(
          '../../../../../packages/shared/src/__fixtures__/backup-v4-pre-s8.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as unknown;
    const parsed = parseBackupFileContent(JSON.stringify(fixture));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(parsed.value.chapters?.[0]).toMatchObject({
      language: 'und',
      releaseId: null,
      providerChapterId: 'remote-ch-1',
    });

    const { db } = await createSqlJsHarness();
    const restored = await applyBackupImport(db, fixture);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;

    const chapter = await getChapter(db, 'chapter-legacy-1' as never);
    expect(chapter?.language).toBe('und');
    const all = await listChapterWindow(db, { mangaId: 'manga-legacy' as never, limit: 10 });
    expect(all.map((row) => row.id)).toEqual(['chapter-legacy-1']);
    expect(all[0]?.language).toBe('und');
    const unknown = await listChapterWindow(db, {
      mangaId: 'manga-legacy' as never,
      limit: 10,
      languages: ['und'],
    });
    expect(unknown.map((row) => row.id)).toEqual(['chapter-legacy-1']);
  });
});

describe('backup export helpers', () => {
  it('builds a dated filename and serializes JSON', async () => {
    const { db } = await createSqlJsHarness();
    const doc = await createBackupExport(db);
    expect(buildBackupFilename(doc)).toMatch(/^mangaverse-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(serializeBackupDocument(doc)).toContain('"schemaVersion"');
  });

  it('previews and applies a round-trip backup', async () => {
    const { db: sourceDb } = await createSqlJsHarness();
    const doc = await createBackupExport(sourceDb);
    const { db: targetDb } = await createSqlJsHarness();

    const preview = await previewBackupImport(targetDb, doc);
    expect(preview.backupOk).toBe(true);
    expect(summarizeRestorePreview(preview).canRestore).toBe(true);

    const restored = await applyBackupImport(targetDb, doc);
    expect(restored.ok).toBe(true);
  });
});
