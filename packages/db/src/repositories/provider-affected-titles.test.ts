import { describe, expect, it } from 'vitest';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import { listProviderAffectedTitles } from './library.js';

function seedManga(
  raw: SqlJsHarness['raw'],
  input: {
    readonly id: string;
    readonly title: string;
    readonly defaultMappingId: string;
    readonly mappings: readonly { readonly id: string; readonly providerId: string }[];
    readonly entryId?: string;
    readonly activeMappingId?: string;
    readonly unreadCount?: number;
  },
): void {
  raw.run(
    `INSERT INTO manga_identities
      (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
     VALUES (?, ?, 'ongoing', 'safe', 0, ?)`,
    [input.id, input.title, input.defaultMappingId],
  );
  for (const mapping of input.mappings) {
    raw.run(
      `INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id)
       VALUES (?, ?, ?, ?)`,
      [mapping.id, input.id, mapping.providerId, `remote-${mapping.id}`],
    );
  }
  if (input.entryId !== undefined) {
    raw.run(
      `INSERT INTO library_entries
        (id, manga_id, favorite, status, unread_count, active_provider_mapping_id)
       VALUES (?, ?, 0, 'reading', ?, ?)`,
      [input.entryId, input.id, input.unreadCount ?? 0, input.activeMappingId ?? null],
    );
  }
}

describe('listProviderAffectedTitles', () => {
  it('answers an empty list for an empty database, a blank provider and an unknown provider', async () => {
    const { db } = await createSqlJsHarness();
    expect(await listProviderAffectedTitles(db, 'prov-a')).toEqual([]);
    expect(await listProviderAffectedTitles(db, '')).toEqual([]);
    expect(await listProviderAffectedTitles(db, '   ')).toEqual([]);
  });

  it('lists only library titles whose effective mapping resolves to the provider', async () => {
    const { db, raw } = await createSqlJsHarness();
    seedManga(raw, {
      id: 'm-active-a',
      title: 'Active Alpha',
      defaultMappingId: 'map-a1',
      mappings: [
        { id: 'map-a1', providerId: 'prov-a' },
        { id: 'map-b1', providerId: 'prov-b' },
      ],
      entryId: 'entry-a',
      activeMappingId: 'map-a1',
      unreadCount: 3,
    });
    seedManga(raw, {
      id: 'm-default-a',
      title: 'Default Alpha',
      defaultMappingId: 'map-a2',
      mappings: [
        { id: 'map-b2', providerId: 'prov-b' },
        { id: 'map-a2', providerId: 'prov-a' },
      ],
      entryId: 'entry-b',
    });
    seedManga(raw, {
      id: 'm-dangling-active',
      title: 'Dangling Active',
      defaultMappingId: 'map-a3',
      mappings: [{ id: 'map-a3', providerId: 'prov-a' }],
      entryId: 'entry-c',
      activeMappingId: 'map-missing',
    });
    seedManga(raw, {
      id: 'm-first-fallback',
      title: 'First Fallback',
      defaultMappingId: 'map-missing-default',
      mappings: [{ id: 'map-a4', providerId: 'prov-a' }],
      entryId: 'entry-d',
    });
    seedManga(raw, {
      id: 'm-not-in-library',
      title: 'Not In Library',
      defaultMappingId: 'map-a5',
      mappings: [{ id: 'map-a5', providerId: 'prov-a' }],
    });
    seedManga(raw, {
      id: 'm-active-b',
      title: 'Active Beta',
      defaultMappingId: 'map-a6',
      mappings: [
        { id: 'map-a6', providerId: 'prov-a' },
        { id: 'map-b6', providerId: 'prov-b' },
      ],
      entryId: 'entry-e',
      activeMappingId: 'map-b6',
    });

    const alpha = await listProviderAffectedTitles(db, 'prov-a');
    expect(alpha).toEqual([
      {
        entryId: 'entry-a',
        mangaId: 'm-active-a',
        title: 'Active Alpha',
        providerMappingId: 'map-a1',
        providerMangaId: 'remote-map-a1',
        unreadCount: 3,
      },
      {
        entryId: 'entry-c',
        mangaId: 'm-dangling-active',
        title: 'Dangling Active',
        providerMappingId: 'map-a3',
        providerMangaId: 'remote-map-a3',
        unreadCount: 0,
      },
      {
        entryId: 'entry-b',
        mangaId: 'm-default-a',
        title: 'Default Alpha',
        providerMappingId: 'map-a2',
        providerMangaId: 'remote-map-a2',
        unreadCount: 0,
      },
      {
        entryId: 'entry-d',
        mangaId: 'm-first-fallback',
        title: 'First Fallback',
        providerMappingId: 'map-a4',
        providerMangaId: 'remote-map-a4',
        unreadCount: 0,
      },
    ]);

    const beta = await listProviderAffectedTitles(db, 'prov-b');
    expect(beta.map((row) => row.entryId)).toEqual(['entry-e']);
    expect(beta.map((row) => row.title)).toEqual(['Active Beta']);

    // A provider with no active or fallback mapping on a library title lists nothing.
    expect(await listProviderAffectedTitles(db, 'prov-removed')).toEqual([]);

    // Removing the provider's mapping drops the title from its affected list.
    raw.run(`DELETE FROM manga_provider_mappings WHERE id = 'map-a4'`);
    expect((await listProviderAffectedTitles(db, 'prov-a')).map((row) => row.entryId)).toEqual([
      'entry-a',
      'entry-c',
      'entry-b',
    ]);
  });

  it('orders the first-mapping fallback by insertion, matching the update queue', async () => {
    const { db, raw } = await createSqlJsHarness();
    // Inserted B first with an id that sorts after A: insertion order, not id, decides.
    seedManga(raw, {
      id: 'm-fallback-insertion',
      title: 'Insertion Order',
      defaultMappingId: 'map-missing-default',
      mappings: [
        { id: 'zz-b', providerId: 'prov-b' },
        { id: 'aa-a', providerId: 'prov-a' },
      ],
      entryId: 'entry-fallback',
    });

    const beta = await listProviderAffectedTitles(db, 'prov-b');
    expect(beta.map((row) => row.providerMappingId)).toEqual(['zz-b']);
    expect(
      (await listProviderAffectedTitles(db, 'prov-a')).map((row) => row.providerMappingId),
    ).toEqual([]);
  });

  it('lists a title once even when it carries several mappings on the same provider', async () => {
    const { db, raw } = await createSqlJsHarness();
    seedManga(raw, {
      id: 'm-multi',
      title: 'Multiple Mappings',
      defaultMappingId: 'map-a2',
      mappings: [
        { id: 'map-a1', providerId: 'prov-a' },
        { id: 'map-a2', providerId: 'prov-a' },
      ],
      entryId: 'entry-multi',
      activeMappingId: 'map-a2',
    });

    expect(await listProviderAffectedTitles(db, 'prov-a')).toEqual([
      {
        entryId: 'entry-multi',
        mangaId: 'm-multi',
        title: 'Multiple Mappings',
        providerMappingId: 'map-a2',
        providerMangaId: 'remote-map-a2',
        unreadCount: 0,
      },
    ]);
  });

  it('sorts folded titles deterministically', async () => {
    const { db, raw } = await createSqlJsHarness();
    seedManga(raw, {
      id: 'm-z',
      title: 'Zebra',
      defaultMappingId: 'map-z',
      mappings: [{ id: 'map-z', providerId: 'prov-a' }],
      entryId: 'entry-z',
    });
    seedManga(raw, {
      id: 'm-e',
      title: 'Éclair',
      defaultMappingId: 'map-e',
      mappings: [{ id: 'map-e', providerId: 'prov-a' }],
      entryId: 'entry-e',
    });
    seedManga(raw, {
      id: 'm-a',
      title: 'apple',
      defaultMappingId: 'map-a',
      mappings: [{ id: 'map-a', providerId: 'prov-a' }],
      entryId: 'entry-a',
    });

    expect((await listProviderAffectedTitles(db, 'prov-a')).map((row) => row.title)).toEqual([
      'apple',
      'Éclair',
      'Zebra',
    ]);
  });
});
