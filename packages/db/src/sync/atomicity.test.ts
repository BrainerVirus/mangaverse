import { describe, expect, it } from 'vitest';
import {
  getDefaultAppSettings,
  THEME_DEFINITION_SCHEMA_VERSION,
  type MangaId,
  type ProviderMappingId,
  type ThemeDefinition,
} from '@app/shared';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import {
  addProviderMapping,
  createMangaIdentityWithInitialMapping,
  markIdentityMerged,
  clearIdentityMergeMetadata,
  setDefaultProviderMapping,
  setMangaCoverOverride,
  setMangaChapterSelection,
  setPreferredChapterSource,
} from '../repositories/identities.js';
import {
  addLibraryEntry,
  createLibraryCategory,
  deleteLibraryCategory,
  setLibraryCategoryPinned,
  setLibraryEntryActiveProviderMapping,
  updateLibraryCategory,
} from '../repositories/library.js';
import {
  changeReaderSettings,
  deleteAppSetting,
  resetTitleReaderSettings,
  upsertAppSetting,
  upsertAppSettings,
  upsertProviderSettingsRecord,
  upsertTitleReaderSettings,
} from '../repositories/settings.js';
import { deleteInstalledExtension } from '../repositories/extensions.js';
import { deleteThemeDefinition, upsertThemeDefinition } from '../repositories/themes.js';
import { setSyncSession } from './local-state.js';

const SESSION = {
  accountId: '11111111-1111-4111-8111-111111111111',
  deviceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  expectedGeneration: 0,
} as const;

const VIEW = { fitMode: 'auto' } as const;

function abortOutbox(raw: SqlJsHarness['raw']): void {
  raw.run(
    "CREATE TRIGGER abort_sync_outbox BEFORE INSERT ON sync_outbox BEGIN SELECT RAISE(ABORT, 'outbox aborted'); END",
  );
}

function allowOutbox(raw: SqlJsHarness['raw']): void {
  raw.run('DROP TRIGGER IF EXISTS abort_sync_outbox');
}

function count(harness: SqlJsHarness, sql: string, params: string[] = []): number {
  return Number(harness.raw.exec(sql, params)[0]?.values[0]?.[0] ?? 0);
}

function scalar(harness: SqlJsHarness, sql: string, params: string[] = []): unknown {
  return harness.raw.exec(sql, params)[0]?.values[0]?.[0];
}

async function seedIdentity(harness: SqlJsHarness, remote: string) {
  const created = await createMangaIdentityWithInitialMapping(harness.db, {
    canonicalTitle: 'Atomic Title',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: 'mangadex',
    providerMangaId: remote,
  });
  if (!created.ok) throw new Error('seed failed');
  return created.value;
}

function themeDefinition(): ThemeDefinition {
  const seeds = {
    background: '#000000',
    foreground: '#ffffff',
    accent: '#0000ff',
    primary: '#00ff00',
    surface: '#111111',
    border: '#222222',
    readerBackground: '#000000',
    destructive: '#ff0000',
    success: '#00ff00',
    warning: '#ffff00',
  };
  return {
    schemaVersion: THEME_DEFINITION_SCHEMA_VERSION,
    id: 'custom:atomic',
    name: 'Atomic Theme',
    light: { seeds },
    dark: { seeds },
  } as ThemeDefinition;
}

interface AtomicCase {
  readonly name: string;
  /** Runs with no session, so seeding never writes to the outbox. */
  readonly setup?: (harness: SqlJsHarness) => Promise<void>;
  readonly run: (harness: SqlJsHarness) => Promise<unknown>;
  /** The domain state must be unchanged after the aborted enqueue. */
  readonly assertRolledBack: (harness: SqlJsHarness) => void;
  /** The domain state must hold after a retry without the abort trigger. */
  readonly assertCommitted: (harness: SqlJsHarness) => void;
  /** How many outbox rows the successful retry leaves. */
  readonly outboxRows: number;
}

const cases: readonly AtomicCase[] = [
  {
    name: 'addLibraryEntry',
    setup: async (h) => {
      await seedIdentity(h, 'atomic-entry');
    },
    run: (h) => {
      const mangaId = String(scalar(h, 'SELECT id FROM manga_identities LIMIT 1')) as MangaId;
      return addLibraryEntry(h.db, { mangaId, status: 'reading' });
    },
    // Both the domain write and the enqueue roll back; the identity remains.
    assertRolledBack: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM library_entries')).toBe(0);
    },
    assertCommitted: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM library_entries')).toBe(1);
    },
    outboxRows: 1,
  },
  {
    name: 'createLibraryCategory',
    run: (h) => createLibraryCategory(h.db, { name: 'Atomic Category' }),
    assertRolledBack: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM categories')).toBe(0);
    },
    assertCommitted: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM categories')).toBe(1);
    },
    outboxRows: 1,
  },
  {
    name: 'updateLibraryCategory',
    setup: async (h) => {
      const created = await createLibraryCategory(h.db, { name: 'Before' });
      if (!created.ok) throw new Error('seed failed');
    },
    run: async (h) => {
      const id = String(scalar(h, 'SELECT id FROM categories LIMIT 1')) as never;
      return updateLibraryCategory(h.db, id, { name: 'After' });
    },
    assertRolledBack: (h) => {
      expect(scalar(h, 'SELECT name FROM categories LIMIT 1')).toBe('Before');
    },
    assertCommitted: (h) => {
      expect(scalar(h, 'SELECT name FROM categories LIMIT 1')).toBe('After');
    },
    outboxRows: 1,
  },
  {
    name: 'deleteLibraryCategory',
    setup: async (h) => {
      await createLibraryCategory(h.db, { name: 'Doomed' });
    },
    run: async (h) => {
      const id = String(scalar(h, 'SELECT id FROM categories LIMIT 1')) as never;
      return deleteLibraryCategory(h.db, id);
    },
    assertRolledBack: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM categories')).toBe(1);
    },
    assertCommitted: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM categories')).toBe(0);
    },
    outboxRows: 1,
  },
  {
    name: 'setLibraryCategoryPinned',
    setup: async (h) => {
      await createLibraryCategory(h.db, { name: 'Pinnable' });
    },
    run: async (h) => {
      const id = String(scalar(h, 'SELECT id FROM categories LIMIT 1')) as never;
      return setLibraryCategoryPinned(h.db, id, true);
    },
    assertRolledBack: (h) => {
      expect(Number(scalar(h, 'SELECT pinned FROM categories LIMIT 1'))).toBe(0);
    },
    assertCommitted: (h) => {
      expect(Number(scalar(h, 'SELECT pinned FROM categories LIMIT 1'))).toBe(1);
    },
    outboxRows: 1,
  },
  {
    name: 'setLibraryEntryActiveProviderMapping',
    setup: async (h) => {
      const { mangaId } = await seedIdentity(h, 'atomic-active');
      await addLibraryEntry(h.db, { mangaId, status: 'reading' });
    },
    run: async (h) => {
      const entry = h.raw.exec('SELECT id, manga_id FROM library_entries LIMIT 1')[0]!.values[0]!;
      const mapping = h.raw.exec('SELECT id FROM manga_provider_mappings LIMIT 1')[0]!
        .values[0]![0];
      return setLibraryEntryActiveProviderMapping(
        h.db,
        String(entry[0]) as never,
        String(mapping) as ProviderMappingId,
      );
    },
    assertRolledBack: (h) => {
      expect(
        scalar(h, 'SELECT active_provider_mapping_id FROM library_entries LIMIT 1'),
      ).toBeNull();
    },
    assertCommitted: (h) => {
      expect(scalar(h, 'SELECT active_provider_mapping_id FROM library_entries LIMIT 1')).toBe(
        scalar(h, 'SELECT id FROM manga_provider_mappings LIMIT 1'),
      );
    },
    outboxRows: 1,
  },
  {
    name: 'setDefaultProviderMapping',
    setup: async (h) => {
      const { mangaId } = await seedIdentity(h, 'atomic-default');
      await addProviderMapping(h.db, {
        mangaId,
        providerId: 'mangadex',
        providerMangaId: 'atomic-default-2',
      });
    },
    run: async (h) => {
      const mangaId = String(scalar(h, 'SELECT id FROM manga_identities LIMIT 1')) as MangaId;
      const second = String(
        scalar(h, 'SELECT id FROM manga_provider_mappings ORDER BY provider_manga_id DESC LIMIT 1'),
      ) as ProviderMappingId;
      return setDefaultProviderMapping(h.db, mangaId, second);
    },
    assertRolledBack: (h) => {
      expect(scalar(h, 'SELECT default_provider_mapping_id FROM manga_identities LIMIT 1')).toBe(
        scalar(h, 'SELECT id FROM manga_provider_mappings ORDER BY provider_manga_id ASC LIMIT 1'),
      );
    },
    assertCommitted: (h) => {
      expect(scalar(h, 'SELECT default_provider_mapping_id FROM manga_identities LIMIT 1')).toBe(
        scalar(h, 'SELECT id FROM manga_provider_mappings ORDER BY provider_manga_id DESC LIMIT 1'),
      );
    },
    outboxRows: 1,
  },
  {
    name: 'setMangaChapterSelection',
    setup: async (h) => {
      await seedIdentity(h, 'atomic-language');
    },
    run: async (h) => {
      const mangaId = String(scalar(h, 'SELECT id FROM manga_identities LIMIT 1')) as MangaId;
      return setMangaChapterSelection(h.db, mangaId, { kind: 'only', tags: ['en'] });
    },
    assertRolledBack: (h) => {
      expect(scalar(h, 'SELECT chapter_selection_json FROM manga_identities LIMIT 1')).toBeNull();
    },
    assertCommitted: (h) => {
      expect(scalar(h, 'SELECT chapter_selection_json FROM manga_identities LIMIT 1')).toBe(
        '{"kind":"only","tags":["en"]}',
      );
    },
    outboxRows: 1,
  },
  {
    name: 'setPreferredChapterSource',
    setup: async (h) => {
      const { mangaId } = await seedIdentity(h, 'atomic-preferred');
      await addProviderMapping(h.db, {
        mangaId,
        providerId: 'mangadex',
        providerMangaId: 'atomic-preferred-2',
      });
    },
    run: async (h) => {
      const mangaId = String(scalar(h, 'SELECT id FROM manga_identities LIMIT 1')) as MangaId;
      const second = String(
        scalar(h, 'SELECT id FROM manga_provider_mappings ORDER BY provider_manga_id DESC LIMIT 1'),
      ) as ProviderMappingId;
      return setPreferredChapterSource(h.db, mangaId, second);
    },
    assertRolledBack: (h) => {
      expect(
        scalar(h, 'SELECT preferred_chapter_source_id FROM manga_identities LIMIT 1'),
      ).toBeNull();
    },
    assertCommitted: (h) => {
      expect(scalar(h, 'SELECT preferred_chapter_source_id FROM manga_identities LIMIT 1')).toBe(
        scalar(h, 'SELECT id FROM manga_provider_mappings ORDER BY provider_manga_id DESC LIMIT 1'),
      );
    },
    outboxRows: 1,
  },
  {
    name: 'setMangaCoverOverride',
    setup: async (h) => {
      await seedIdentity(h, 'atomic-cover');
    },
    run: (h) => {
      const mangaId = String(scalar(h, 'SELECT id FROM manga_identities LIMIT 1')) as MangaId;
      return setMangaCoverOverride(h.db, mangaId, 'https://example.com/cover.png');
    },
    assertRolledBack: (h) => {
      expect(scalar(h, 'SELECT user_overrides_json FROM manga_identities LIMIT 1')).toBeNull();
    },
    assertCommitted: (h) => {
      expect(scalar(h, 'SELECT user_overrides_json FROM manga_identities LIMIT 1')).toContain(
        'cover.png',
      );
    },
    outboxRows: 1,
  },
  {
    name: 'markIdentityMerged',
    setup: async (h) => {
      await seedIdentity(h, 'atomic-merged');
    },
    run: (h) => {
      const mangaId = String(scalar(h, 'SELECT id FROM manga_identities LIMIT 1')) as MangaId;
      return markIdentityMerged(h.db, mangaId, ['other' as MangaId]);
    },
    assertRolledBack: (h) => {
      expect(Number(scalar(h, 'SELECT merged FROM manga_identities LIMIT 1'))).toBe(0);
    },
    assertCommitted: (h) => {
      expect(Number(scalar(h, 'SELECT merged FROM manga_identities LIMIT 1'))).toBe(1);
    },
    outboxRows: 1,
  },
  {
    name: 'clearIdentityMergeMetadata',
    setup: async (h) => {
      await seedIdentity(h, 'atomic-clear');
      h.raw.run('UPDATE manga_identities SET merged = 1, merged_from_ids_json = \'["x"]\'');
    },
    run: (h) => {
      const mangaId = String(scalar(h, 'SELECT id FROM manga_identities LIMIT 1')) as MangaId;
      return clearIdentityMergeMetadata(h.db, mangaId);
    },
    assertRolledBack: (h) => {
      expect(Number(scalar(h, 'SELECT merged FROM manga_identities LIMIT 1'))).toBe(1);
    },
    assertCommitted: (h) => {
      expect(Number(scalar(h, 'SELECT merged FROM manga_identities LIMIT 1'))).toBe(0);
    },
    outboxRows: 1,
  },
  {
    name: 'createMangaIdentityWithInitialMapping',
    run: (h) =>
      createMangaIdentityWithInitialMapping(h.db, {
        canonicalTitle: 'Created',
        status: 'ongoing',
        contentRating: 'safe',
        providerId: 'mangadex',
        providerMangaId: 'atomic-created',
      }),
    assertRolledBack: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM manga_identities')).toBe(0);
      expect(count(h, 'SELECT COUNT(*) FROM manga_provider_mappings')).toBe(0);
    },
    assertCommitted: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM manga_identities')).toBe(1);
      expect(count(h, 'SELECT COUNT(*) FROM manga_provider_mappings')).toBe(1);
    },
    outboxRows: 2,
  },
  {
    name: 'addProviderMapping',
    setup: async (h) => {
      await seedIdentity(h, 'atomic-add-map');
    },
    run: (h) => {
      const mangaId = String(scalar(h, 'SELECT id FROM manga_identities LIMIT 1')) as MangaId;
      return addProviderMapping(h.db, {
        mangaId,
        providerId: 'mangadex',
        providerMangaId: 'atomic-add-map-2',
      });
    },
    assertRolledBack: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM manga_provider_mappings')).toBe(1);
    },
    assertCommitted: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM manga_provider_mappings')).toBe(2);
    },
    outboxRows: 1,
  },
  {
    name: 'upsertTitleReaderSettings',
    run: (h) => upsertTitleReaderSettings(h.db, 'manga-atomic', VIEW),
    assertRolledBack: (h) => {
      expect(
        count(h, "SELECT COUNT(*) FROM reader_preferences WHERE id = 'title:manga-atomic'"),
      ).toBe(0);
    },
    assertCommitted: (h) => {
      expect(
        count(h, "SELECT COUNT(*) FROM reader_preferences WHERE id = 'title:manga-atomic'"),
      ).toBe(1);
    },
    outboxRows: 1,
  },
  {
    name: 'resetTitleReaderSettings',
    setup: async (h) => {
      await changeReaderSettings(h.db, { scope: 'title', mangaId: 'manga-atomic', patch: VIEW });
    },
    run: (h) => resetTitleReaderSettings(h.db, 'manga-atomic'),
    assertRolledBack: (h) => {
      expect(
        count(h, "SELECT COUNT(*) FROM reader_preferences WHERE id = 'title:manga-atomic'"),
      ).toBe(1);
    },
    assertCommitted: (h) => {
      expect(
        count(h, "SELECT COUNT(*) FROM reader_preferences WHERE id = 'title:manga-atomic'"),
      ).toBe(0);
    },
    outboxRows: 1,
  },
  {
    name: 'upsertAppSetting',
    run: (h) => upsertAppSetting(h.db, 'explicitContent', true),
    assertRolledBack: (h) => {
      expect(count(h, "SELECT COUNT(*) FROM app_settings WHERE key = 'explicitContent'")).toBe(0);
    },
    assertCommitted: (h) => {
      expect(count(h, "SELECT COUNT(*) FROM app_settings WHERE key = 'explicitContent'")).toBe(1);
    },
    outboxRows: 1,
  },
  {
    name: 'deleteAppSetting',
    setup: async (h) => {
      await upsertAppSetting(h.db, 'explicitContent', true);
    },
    run: (h) => deleteAppSetting(h.db, 'explicitContent'),
    assertRolledBack: (h) => {
      expect(count(h, "SELECT COUNT(*) FROM app_settings WHERE key = 'explicitContent'")).toBe(1);
    },
    assertCommitted: (h) => {
      expect(count(h, "SELECT COUNT(*) FROM app_settings WHERE key = 'explicitContent'")).toBe(0);
    },
    outboxRows: 1,
  },
  {
    name: 'upsertThemeDefinition',
    run: (h) => upsertThemeDefinition(h.db, themeDefinition()),
    assertRolledBack: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM themes')).toBe(0);
    },
    assertCommitted: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM themes')).toBe(1);
    },
    outboxRows: 1,
  },
  {
    name: 'upsertAppSettings (atomic content selection)',
    setup: async (h) => {
      await upsertAppSettings(h.db, {
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en'] },
      });
    },
    run: (h) =>
      upsertAppSettings(h.db, {
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en', 'ja'] },
      }),
    assertRolledBack: (h) => {
      expect(
        JSON.parse(String(scalar(h, "SELECT value_json FROM app_settings WHERE key = 'global'"))),
      ).toMatchObject({ contentLanguages: { kind: 'only', tags: ['en'] } });
    },
    assertCommitted: (h) => {
      expect(
        JSON.parse(String(scalar(h, "SELECT value_json FROM app_settings WHERE key = 'global'"))),
      ).toMatchObject({ contentLanguages: { kind: 'only', tags: ['en', 'ja'] } });
    },
    outboxRows: 1,
  },
  {
    name: 'upsertProviderSettingsRecord (atomic content selection)',
    setup: async (h) => {
      await upsertProviderSettingsRecord(h.db, { providerId: 'mangadex', settings: {} });
    },
    run: (h) =>
      upsertProviderSettingsRecord(h.db, {
        providerId: 'mangadex',
        settings: { contentSelection: { kind: 'all' } },
      }),
    assertRolledBack: (h) => {
      expect(
        JSON.parse(
          String(
            scalar(h, "SELECT settings_json FROM provider_settings WHERE provider_id = 'mangadex'"),
          ),
        ),
      ).toEqual({});
    },
    assertCommitted: (h) => {
      expect(
        JSON.parse(
          String(
            scalar(h, "SELECT settings_json FROM provider_settings WHERE provider_id = 'mangadex'"),
          ),
        ),
      ).toEqual({ contentSelection: { kind: 'all' } });
    },
    outboxRows: 1,
  },
  {
    name: 'deleteInstalledExtension',
    setup: async (h) => {
      await upsertProviderSettingsRecord(h.db, {
        providerId: 'ext-atomic',
        settings: { contentSelection: { kind: 'only', tags: ['ja'] }, enabled: true },
      });
    },
    run: (h) => deleteInstalledExtension(h.db, 'ext-atomic'),
    assertRolledBack: (h) => {
      expect(
        count(h, "SELECT COUNT(*) FROM provider_settings WHERE provider_id = 'ext-atomic'"),
      ).toBe(1);
    },
    assertCommitted: (h) => {
      expect(
        count(h, "SELECT COUNT(*) FROM provider_settings WHERE provider_id = 'ext-atomic'"),
      ).toBe(0);
    },
    // The per-field tombstone enqueues with the delete, no extra outbox row for
    // device-local provider fields (`enabled`).
    outboxRows: 1,
  },
  {
    name: 'deleteThemeDefinition',
    setup: async (h) => {
      await upsertThemeDefinition(h.db, themeDefinition());
    },
    run: (h) => deleteThemeDefinition(h.db, 'custom:atomic'),
    assertRolledBack: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM themes')).toBe(1);
    },
    assertCommitted: (h) => {
      expect(count(h, 'SELECT COUNT(*) FROM themes')).toBe(0);
    },
    outboxRows: 1,
  },
];

describe('sync outbox atomicity', () => {
  for (const testCase of cases) {
    it(`${testCase.name}: aborting the enqueue rolls back the domain write`, async () => {
      const harness = await createSqlJsHarness();
      if (testCase.setup !== undefined) await testCase.setup(harness);
      setSyncSession(harness.db, SESSION);
      const before = count(harness, 'SELECT COUNT(*) FROM sync_outbox');

      abortOutbox(harness.raw);
      await expect(Promise.resolve().then(() => testCase.run(harness))).rejects.toThrow(
        /outbox aborted/,
      );
      expect(count(harness, 'SELECT COUNT(*) FROM sync_outbox')).toBe(before);
      testCase.assertRolledBack(harness);

      allowOutbox(harness.raw);
      await testCase.run(harness);
      testCase.assertCommitted(harness);
      expect(count(harness, 'SELECT COUNT(*) FROM sync_outbox')).toBe(before + testCase.outboxRows);
    });
  }
});
