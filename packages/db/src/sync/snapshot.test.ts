import { describe, expect, it } from 'vitest';
import {
  chapterReadStateKey,
  THEME_DEFINITION_SCHEMA_VERSION,
  type ThemeDefinition,
} from '@app/shared';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import {
  appSettings,
  categories,
  chapterReadState,
  chapters,
  libraryCategoryMemberships,
  libraryEntries,
  mangaIdentities,
  mangaProviderMappings,
  providerSettings,
  readerPreferences,
  syncState,
  themePreferences,
  themes,
} from '../schema.js';
import { enqueueLocalSnapshot, summarizeLocalSyncData, totalLocalCounts } from './snapshot.js';
import { syncOutbox } from '../schema.js';
import { setSyncSession } from './local-state.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const DEVICE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MANGA = '33333333-3333-4333-8333-333333333333';
const MAPPING = '44444444-4444-4444-8444-444444444444';
const CHAPTER = '55555555-5555-4555-8555-555555555555';

async function seededHarness() {
  const harness = await createSqlJsHarness();
  const { db } = harness;
  db.insert(mangaIdentities)
    .values({
      id: MANGA,
      canonicalTitle: 'Kuro no Shoukanshi',
      status: 'ongoing',
      contentRating: 'safe',
      defaultProviderMappingId: MAPPING,
      merged: false,
    })
    .run();
  db.insert(mangaProviderMappings)
    .values({
      id: MAPPING,
      mangaId: MANGA,
      providerId: 'mangadex',
      providerMangaId: 'remote-1',
    })
    .run();
  db.insert(libraryEntries)
    .values({ id: 'entry-1', mangaId: MANGA, status: 'reading', favorite: false, unreadCount: 1 })
    .run();
  db.insert(categories).values({ id: 'cat-1', name: 'Reads', pinned: false }).run();
  db.insert(libraryCategoryMemberships)
    .values({ libraryEntryId: 'entry-1', categoryId: 'cat-1' })
    .run();
  db.insert(chapters)
    .values({
      id: CHAPTER,
      mangaId: MANGA,
      providerMappingId: MAPPING,
      providerId: 'mangadex',
      providerChapterId: 'ch-1',
      title: 'Chapter 1',
      chapterIndex: 1,
    })
    .run();
  db.insert(chapterReadState)
    .values({
      chapterId: CHAPTER,
      mangaId: MANGA,
      providerMappingId: MAPPING,
      readPercent: 40,
      lastPageIndex: 3,
      completed: false,
    })
    .run();
  db.insert(readerPreferences)
    .values({ id: 'global', settingsJson: { fitMode: 'width' } })
    .run();
  db.insert(themePreferences).values({ id: 'global', presetId: 'midnight', dark: true }).run();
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
  const definition = {
    schemaVersion: THEME_DEFINITION_SCHEMA_VERSION,
    id: 'custom:test',
    name: 'Custom',
    light: { seeds },
    dark: { seeds },
  } as ThemeDefinition;
  db.insert(themes)
    .values({
      id: 'theme-1',
      name: 'Custom',
      definitionJson: definition,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    .run();
  db.insert(appSettings).values({ key: 'explicitContent', valueJson: true }).run();
  db.insert(appSettings).values({ key: 'imageCacheLimitBytes', valueJson: 1000 }).run();
  return harness;
}

describe('summarizeLocalSyncData', () => {
  it('counts the rows Upload would send and ignores device-only settings', async () => {
    const { db } = await seededHarness();
    const counts = summarizeLocalSyncData(db);
    expect(counts).toEqual({
      identities: 1,
      mappings: 1,
      libraryEntries: 1,
      categories: 1,
      memberships: 1,
      chapterReadStates: 1,
      readerPreferences: 1,
      themePreferences: 1,
      themes: 1,
      appSettings: 1,
      providerSettings: 0,
    });
    expect(totalLocalCounts(counts)).toBe(10);
  });
});

describe('enqueueLocalSnapshot', () => {
  it('enqueues one outbox row per previewed row and is idempotent', async () => {
    const { db } = await seededHarness();
    const session = { accountId: ACCOUNT, deviceId: DEVICE, expectedGeneration: 0 };
    setSyncSession(db, session);

    const counts = enqueueLocalSnapshot(db, session, 1_000);
    const rows = db.select().from(syncOutbox).all();
    expect(rows).toHaveLength(totalLocalCounts(counts));
    expect(new Set(rows.map((row) => row.collection))).toEqual(
      new Set([
        'manga_identities',
        'manga_provider_mappings',
        'library_entries',
        'categories',
        'library_category_memberships',
        'chapter_read_state',
        'reader_preferences',
        'theme_preferences',
        'themes',
        'app_settings',
      ]),
    );

    enqueueLocalSnapshot(db, session, 2_000);
    expect(db.select().from(syncOutbox).all()).toHaveLength(rows.length);
  });

  it('expands the whole global settings blob into its shareable fields only', async () => {
    const { db } = await seededHarness();
    const session = { accountId: ACCOUNT, deviceId: DEVICE, expectedGeneration: 0 };
    setSyncSession(db, session);
    db.insert(appSettings)
      .values({
        key: 'global',
        valueJson: {
          contentLanguages: { kind: 'all' },
          preferredLanguages: ['en'],
          locale: 'pt-BR',
          suspendCharacterShortcuts: true,
          imageCacheLimitBytes: 1000,
          lowMemoryMode: true,
        },
      })
      .run();

    enqueueLocalSnapshot(db, session);

    const fields = db
      .select()
      .from(syncOutbox)
      .all()
      .filter((row) => row.collection === 'app_settings')
      .map((row) => row.field);
    expect(new Set(fields)).toEqual(
      new Set(['explicitContent', 'contentLanguages', 'locale', 'suspendCharacterShortcuts']),
    );
  });

  it('does not enqueue device-only app settings', async () => {
    const { db } = await seededHarness();
    const session = { accountId: ACCOUNT, deviceId: DEVICE, expectedGeneration: 0 };
    setSyncSession(db, session);
    enqueueLocalSnapshot(db, session);
    const settingRows = db
      .select()
      .from(syncOutbox)
      .all()
      .filter((row) => row.collection === 'app_settings');
    expect(settingRows.map((row) => row.field)).toEqual(['explicitContent']);
  });

  it('adapts a pre-S8 app blob to atomic contentLanguages on the first upload', async () => {
    const { db } = await seededHarness();
    const session = { accountId: ACCOUNT, deviceId: DEVICE, expectedGeneration: 0 };
    setSyncSession(db, session);
    db.insert(appSettings)
      .values({
        key: 'global',
        valueJson: {
          explicitContent: false,
          preferredLanguages: ['ja', 'en'],
          locale: 'pt-BR',
          imageCacheLimitBytes: 1000,
          lowMemoryMode: true,
        },
      })
      .run();

    enqueueLocalSnapshot(db, session);

    const fields = new Map(
      db
        .select()
        .from(syncOutbox)
        .all()
        .filter((row) => row.collection === 'app_settings')
        .map((row) => [row.field, row.payloadJson as { value: unknown }]),
    );
    expect(fields.get('contentLanguages')?.value).toEqual({ kind: 'only', tags: ['ja', 'en'] });
    expect(fields.has('preferredLanguages')).toBe(false);
    expect(fields.has('imageCacheLimitBytes')).toBe(false);
  });

  it('seeds chapter read state with releaseId when resolved and raw-only for legacy rows', async () => {
    const { db } = await seededHarness();
    const session = { accountId: ACCOUNT, deviceId: DEVICE, expectedGeneration: 0 };
    setSyncSession(db, session);
    db.insert(chapters)
      .values({
        id: 'chapter-resolved',
        mangaId: MANGA,
        providerMappingId: MAPPING,
        providerId: 'mangadex',
        providerChapterId: 'raw-snap',
        releaseId: 'rel-snap',
        title: 'Resolved chapter',
        chapterIndex: 2,
      })
      .run();
    db.insert(chapterReadState)
      .values({
        chapterId: 'chapter-resolved',
        mangaId: MANGA,
        providerMappingId: MAPPING,
        readPercent: 65,
        lastPageIndex: 6,
        completed: false,
      })
      .run();

    const counts = enqueueLocalSnapshot(db, session, 1_000);
    expect(counts.chapterReadStates).toBe(2);
    const outbox = db
      .select()
      .from(syncOutbox)
      .all()
      .filter((row) => row.collection === 'chapter_read_state');
    const byKey = new Map(
      outbox.map((row) => [row.recordKey, row.payloadJson as Record<string, unknown>]),
    );
    expect(byKey.get(chapterReadStateKey('mangadex', 'remote-1', 'rel-snap'))).toMatchObject({
      providerId: 'mangadex',
      providerMangaId: 'remote-1',
      releaseId: 'rel-snap',
      providerChapterId: 'raw-snap',
      readPercent: 65,
    });
    const rawOnly = byKey.get(chapterReadStateKey('mangadex', 'remote-1', 'ch-1'));
    expect(rawOnly).toMatchObject({
      providerId: 'mangadex',
      providerMangaId: 'remote-1',
      providerChapterId: 'ch-1',
      readPercent: 40,
    });
    expect(rawOnly).not.toHaveProperty('releaseId');
  });

  it('seeds every provider contentSelection, including a legacy array-only record', async () => {
    const { db } = await seededHarness();
    const session = { accountId: ACCOUNT, deviceId: DEVICE, expectedGeneration: 0 };
    setSyncSession(db, session);
    db.insert(providerSettings)
      .values([
        {
          providerId: 'mangadex',
          label: 'MangaDex',
          settingsJson: {
            contentSelection: { kind: 'only', tags: ['ES', 'ja'] },
            nsfwAllowed: true,
            enabled: true,
            token: 'canary-provider-secret',
          },
        },
        {
          providerId: 'legacy-source',
          settingsJson: {
            preferredLanguages: ['pt-br', 'en'],
            enabled: false,
          },
        },
        {
          providerId: 'no-selection',
          settingsJson: { enabled: true, regionLocale: 'es' },
        },
      ])
      .run();

    const counts = summarizeLocalSyncData(db);
    expect(counts.providerSettings).toBe(2);
    expect(totalLocalCounts(counts)).toBe(12);
    enqueueLocalSnapshot(db, session, 1_000);

    const rows = db
      .select()
      .from(syncOutbox)
      .all()
      .filter((row) => row.collection === 'provider_settings');
    expect(rows).toHaveLength(2);
    const byProvider = new Map(
      rows.map((row) => [
        row.recordKey,
        { field: row.field, value: (row.payloadJson as { value: unknown }).value },
      ]),
    );
    expect(byProvider.get('mangadex')).toEqual({
      field: 'contentSelection',
      value: { kind: 'only', tags: ['es', 'ja'] },
    });
    expect(byProvider.get('legacy-source')).toEqual({
      field: 'contentSelection',
      value: { kind: 'only', tags: ['pt-BR', 'en'] },
    });
    // Device-local provider fields and credentials never reach the outbox.
    const serialized = JSON.stringify(db.select().from(syncOutbox).all());
    expect(serialized).not.toContain('canary-provider-secret');
    expect(serialized).not.toContain('nsfwAllowed');
    expect(serialized).not.toContain('"enabled"');
  });

  it('keeps device-only trust state and canary credentials out of the snapshot', async () => {
    const { db } = await seededHarness();
    const session = { accountId: ACCOUNT, deviceId: DEVICE, expectedGeneration: 0 };
    setSyncSession(db, session);
    db.insert(appSettings)
      .values([
        {
          key: 'global',
          valueJson: {
            explicitContent: true,
            dnsCustomUrl: 'https://dns.example.test/canary-app-secret',
            somePrivateKey: 'canary-unknown-key',
            extensionsCatalogTrustState: 'canary-trust',
          },
        },
        { key: 'extensions.catalog.trust-state', valueJson: { revisions: { 'p/d': 1 } } },
      ])
      .run();
    db.insert(syncState)
      .values({ key: 'auth', valueJson: { refreshToken: 'canary-refresh-token' }, updatedAt: '' })
      .run();

    enqueueLocalSnapshot(db, session);

    const outbox = db.select().from(syncOutbox).all();
    const serialized = JSON.stringify(outbox);
    expect(serialized).not.toContain('canary');
    expect(serialized).not.toContain('dnsCustomUrl');
    expect(serialized).not.toContain('extensions.catalog.trust-state');
    // Only the shareable field was seeded (the fixture also has a single-key row).
    expect(
      new Set(outbox.filter((row) => row.collection === 'app_settings').map((row) => row.field)),
    ).toEqual(new Set(['explicitContent']));
  });
});
