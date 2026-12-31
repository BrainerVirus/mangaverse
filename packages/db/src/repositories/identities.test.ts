import { describe, expect, it } from 'vitest';
import {
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
  type MangaIdentity,
} from '@app/shared';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import {
  addProviderMapping,
  createMangaIdentityWithInitialMapping,
  getMangaIdentities,
  getMangaIdentity,
  listMangaTagLabels,
  markIdentityMerged,
  setDefaultProviderMapping,
  setMangaCoverOverride,
  setPreferredChapterSource,
  upsertMangaIdentity,
} from './identities.js';

describe('getMangaIdentities', () => {
  it('Given identities and tags across two chunks, When reading in reverse order, Then every relation stays attached to its identity', async () => {
    const { raw, db } = await createSqlJsHarness();
    raw.run(`
      WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM n WHERE x < 500)
      INSERT INTO manga_identities (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
      SELECT 'm-'||x, 'Series '||x, 'ongoing', 'safe', 0, 'mapping-'||x FROM n;
      INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id)
      SELECT default_provider_mapping_id, id, 'fixture', id FROM manga_identities;
      INSERT INTO manga_titles (id, manga_id, value) SELECT id, id, 'Alternate '||id FROM manga_identities;
      INSERT INTO manga_people (id, manga_id, name, kind) SELECT id, id, 'Author '||id, 'author' FROM manga_identities;
      INSERT INTO manga_tags (id, label) SELECT id, 'Tag '||id FROM manga_identities;
      INSERT INTO manga_tag_memberships (manga_id, tag_id) SELECT id, id FROM manga_identities;
    `);
    const prepare = raw.prepare.bind(raw);
    raw.prepare = (sql, ...args) => {
      expect((sql.match(/\?/g) ?? []).length).toBeLessThanOrEqual(500);
      return prepare(sql, ...args);
    };
    const ids = Array.from({ length: 501 }, (_, index) => toMangaId(`m-${500 - index}`));
    const result = await getMangaIdentities(db, ids);
    expect(result.map((identity) => identity.id)).toEqual(ids);
    expect(result[0]).toMatchObject({
      canonicalTitle: 'Series 500',
      alternativeTitles: [{ value: 'Alternate m-500' }],
      authors: [{ name: 'Author m-500' }],
      tags: [{ id: 'm-500', label: 'Tag m-500' }],
      providerMappings: [{ providerMangaId: 'm-500' }],
    });
    expect(result[500]).toMatchObject({
      canonicalTitle: 'Series 0',
      tags: [{ id: 'm-0', label: 'Tag m-0' }],
      providerMappings: [{ providerMangaId: 'm-0' }],
    });
    raw.close();
  });
  it('Given more than 32766 ids, When reading identities, Then order, duplicates and relations survive the SQL ceiling', async () => {
    const { raw, db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Boundary series',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'fixture',
      providerMangaId: 'boundary',
    });
    if (!created.ok) throw new Error('Fixture failed');
    const id = created.value.mangaId;
    const ids = Array.from({ length: 32767 }, (_, index) => toMangaId(`missing-${index}`));
    ids[500] = id;
    const result = await getMangaIdentities(db, [...ids, id]);
    expect(result.map((identity) => identity.id)).toEqual([id, id]);
    expect(result[0]?.providerMappings[0]?.providerMangaId).toBe('boundary');
    expect(await getMangaIdentities(db, [])).toEqual([]);
    raw.close();
  }, 30_000);
  it('Given many ids, When reading identities, Then statement count does not grow with the list', async () => {
    const { raw, db } = await createSqlJsHarness();
    const ids = [];
    for (let index = 0; index < 24; index++) {
      const created = await createMangaIdentityWithInitialMapping(db, {
        canonicalTitle: `Series ${index}`,
        status: 'ongoing',
        contentRating: 'safe',
        providerId: 'fixture',
        providerMangaId: `series-${index}`,
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      ids.push(created.value.mangaId);
    }

    let statements = 0;
    const prepare = raw.prepare.bind(raw);
    raw.prepare = (...args) => {
      statements += 1;
      return prepare(...args);
    };

    const two = await getMangaIdentities(db, ids.slice(0, 2));
    const forTwo = statements;
    statements = 0;
    const all = await getMangaIdentities(db, ids);

    expect(all).toHaveLength(24);
    expect(all[0]?.canonicalTitle).toBe('Series 0');
    expect(all[0]?.providerMappings).toHaveLength(1);
    expect(statements).toBe(forTwo);
    expect(two).toHaveLength(2);
  });
});

describe('listMangaTagLabels', () => {
  it("Given a title with tags, When listing labels, Then only that title's labels return", async () => {
    const { raw, db } = await createSqlJsHarness();
    raw.run(`
      INSERT INTO manga_identities (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
      VALUES ('m-1', 'Strip', 'ongoing', 'safe', 0, 'map-1'), ('m-2', 'Paged', 'ongoing', 'safe', 0, 'map-2');
      INSERT INTO manga_tags (id, label) VALUES ('t-1', 'Long Strip'), ('t-2', 'Action'), ('t-3', 'Drama');
      INSERT INTO manga_tag_memberships (manga_id, tag_id) VALUES ('m-1', 't-1'), ('m-1', 't-2'), ('m-2', 't-3');
    `);

    expect([...(await listMangaTagLabels(db, toMangaId('m-1')))].sort()).toEqual([
      'Action',
      'Long Strip',
    ]);
    expect(await listMangaTagLabels(db, toMangaId('missing'))).toEqual([]);
    raw.close();
  });
});

describe('identity read optional fields', () => {
  it('projects every optional relation field and leaves absent ones off', async () => {
    const { raw, db } = await createSqlJsHarness();
    raw.run(`
      INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, language, description, cover_image_url,
         merged, merged_from_ids_json, user_overrides_json, default_provider_mapping_id,
         preferred_chapter_source_id, created_at, updated_at)
      VALUES
        ('m-full', 'Full', 'ongoing', 'safe', 'ja', 'A description', 'https://covers/full.jpg',
         1, '["m-old"]', '{"title":"Custom"}', 'map-full', 'map-full',
         '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z'),
        ('m-sparse', 'Sparse', 'ongoing', 'safe', NULL, NULL, NULL,
         0, NULL, NULL, 'map-sparse', NULL, NULL, NULL);
      INSERT INTO manga_provider_mappings
        (id, manga_id, provider_id, provider_manga_id, provider_title, provider_url, last_synced_at)
      VALUES
        ('map-full', 'm-full', 'alpha', 'a-1', 'Alpha Title', 'https://alpha/1', '2026-01-03T00:00:00.000Z'),
        ('map-sparse', 'm-sparse', 'beta', 'b-1', NULL, NULL, NULL);
      INSERT INTO manga_titles (id, manga_id, value, locale)
      VALUES ('t-1', 'm-full', 'Alt', 'en'), ('t-2', 'm-full', 'No Locale', NULL);
      INSERT INTO manga_people (id, manga_id, name, kind, role)
      VALUES
        ('p-1', 'm-full', 'Author One', 'author', 'Story'),
        ('p-2', 'm-full', 'Author Two', 'author', NULL),
        ('p-3', 'm-full', 'Artist One', 'artist', 'Art'),
        ('p-4', 'm-full', 'Artist Two', 'artist', '');
      INSERT INTO manga_tags (id, label, namespace) VALUES
        ('tag-1', 'Action', 'genre'), ('tag-2', 'Plain', NULL);
      INSERT INTO manga_tag_memberships (manga_id, tag_id) VALUES
        ('m-full', 'tag-1'), ('m-full', 'tag-2');
      INSERT INTO tracking_links (id, manga_id, service, external_id, external_url, last_synced_at)
      VALUES
        ('tr-1', 'm-full', 'anilist', '1', 'https://anilist/1', '2026-01-04T00:00:00.000Z'),
        ('tr-2', 'm-full', 'mal', '2', NULL, NULL);
    `);

    const [full, sparse] = await getMangaIdentities(db, [
      toMangaId('m-full'),
      toMangaId('m-sparse'),
    ]);

    expect(full).toMatchObject({
      language: 'ja',
      description: 'A description',
      coverImageUrl: 'https://covers/full.jpg',
      userOverrides: { title: 'Custom' },
      mergedFromIds: ['m-old'],
      preferredChapterSourceId: 'map-full',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      alternativeTitles: [{ value: 'Alt', locale: 'en' }, { value: 'No Locale' }],
      authors: [{ name: 'Author One', role: 'Story' }, { name: 'Author Two' }],
      artists: [{ name: 'Artist One', role: 'Art' }, { name: 'Artist Two' }],
      providerMappings: [
        {
          id: 'map-full',
          providerTitle: 'Alpha Title',
          providerUrl: 'https://alpha/1',
          lastSyncedAt: '2026-01-03T00:00:00.000Z',
        },
      ],
      tags: [
        { id: 'tag-1', label: 'Action', namespace: 'genre' },
        { id: 'tag-2', label: 'Plain' },
      ],
      trackingLinks: [
        {
          service: 'anilist',
          externalId: '1',
          externalUrl: 'https://anilist/1',
          lastSyncedAt: '2026-01-04T00:00:00.000Z',
        },
        { service: 'mal', externalId: '2' },
      ],
    });
    expect(sparse).toMatchObject({
      providerMappings: [{ id: 'map-sparse', providerId: 'beta' }],
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
    });
    expect(sparse?.language).toBeUndefined();
    expect(sparse?.createdAt).toBeUndefined();
    expect(sparse?.trackingLinks).toBeUndefined();
  });

  it('reads an identity with no mappings or relations', async () => {
    const { raw, db } = await createSqlJsHarness();
    raw.run(`
      INSERT INTO manga_identities (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
      VALUES ('m-bare', 'Bare', 'ongoing', 'safe', 0, '');
    `);
    const [bare] = await getMangaIdentities(db, [toMangaId('m-bare')]);
    expect(bare).toMatchObject({ id: 'm-bare', providerMappings: [], tags: [] });
  });
});

describe('identity write validation and upsert', () => {
  it('refuses duplicate provider mappings when creating and adding', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Duplicate',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('alpha'),
      providerMangaId: toProviderMangaId('a-1'),
    });
    if (!created.ok) throw new Error('setup failed');

    expect(
      await createMangaIdentityWithInitialMapping(db, {
        canonicalTitle: 'Duplicate Again',
        status: 'ongoing',
        contentRating: 'safe',
        providerId: toProviderId('alpha'),
        providerMangaId: toProviderMangaId('a-1'),
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.identity.duplicate_mapping' } });

    expect(
      await addProviderMapping(db, {
        mangaId: created.value.mangaId,
        providerId: toProviderId('alpha'),
        providerMangaId: toProviderMangaId('a-1'),
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.identity.duplicate_mapping' } });
  });

  it('adds a mapping with a provider URL and refuses an unknown default mapping', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Mapping',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('alpha'),
      providerMangaId: toProviderMangaId('a-1'),
      language: 'en',
    });
    if (!created.ok) throw new Error('setup failed');

    const added = await addProviderMapping(db, {
      mangaId: created.value.mangaId,
      providerId: toProviderId('beta'),
      providerMangaId: toProviderMangaId('b-1'),
      providerTitle: 'Beta',
      providerUrl: 'https://beta/1',
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const identity = await getMangaIdentity(db, created.value.mangaId);
    expect(identity?.providerMappings).toHaveLength(2);
    expect(identity?.providerMappings[1]).toMatchObject({
      id: added.value,
      providerTitle: 'Beta',
      providerUrl: 'https://beta/1',
    });

    expect(
      await setDefaultProviderMapping(db, created.value.mangaId, toProviderMappingId('missing')),
    ).toMatchObject({ ok: false, error: { code: 'db.identity.mapping_not_found' } });
  });

  it('validates and clears the custom cover override', async () => {
    const { db } = await createSqlJsHarness();
    expect(
      await setMangaCoverOverride(db, toMangaId('missing'), 'https://covers/1.jpg'),
    ).toMatchObject({ ok: false, error: { code: 'db.identity.missing' } });

    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Cover',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('alpha'),
      providerMangaId: toProviderMangaId('a-1'),
    });
    if (!created.ok) throw new Error('setup failed');

    expect(
      await setMangaCoverOverride(db, created.value.mangaId, 'ftp://covers/1.jpg'),
    ).toMatchObject({ ok: false, error: { code: 'db.identity.invalid_cover_url' } });
    expect(
      await setMangaCoverOverride(db, created.value.mangaId, 'https://covers/custom.jpg'),
    ).toMatchObject({ ok: true });
    expect((await getMangaIdentity(db, created.value.mangaId))?.userOverrides).toEqual({
      coverImageUrl: 'https://covers/custom.jpg',
    });
    expect(await setMangaCoverOverride(db, created.value.mangaId, undefined)).toMatchObject({
      ok: true,
    });
    expect((await getMangaIdentity(db, created.value.mangaId))?.userOverrides).toBeUndefined();
  });

  it('clears a preferred chapter source when set to undefined', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Preferred',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('alpha'),
      providerMangaId: toProviderMangaId('a-1'),
    });
    if (!created.ok) throw new Error('setup failed');
    expect(
      await setPreferredChapterSource(db, created.value.mangaId, created.value.mappingId),
    ).toEqual({ ok: true, value: undefined });
    expect((await getMangaIdentity(db, created.value.mangaId))?.preferredChapterSourceId).toBe(
      created.value.mappingId,
    );
    expect(await setPreferredChapterSource(db, created.value.mangaId, undefined)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(
      (await getMangaIdentity(db, created.value.mangaId))?.preferredChapterSourceId,
    ).toBeUndefined();
  });

  it('inserts a full identity with mappings, then updates metadata and mappings by id', async () => {
    const { db } = await createSqlJsHarness();
    const mappingId = toProviderMappingId('map-1');
    const secondMappingId = toProviderMappingId('map-2');
    const identity: MangaIdentity = {
      id: toMangaId('m-upsert'),
      canonicalTitle: 'Upserted',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      providerMappings: [
        {
          id: mappingId,
          providerId: toProviderId('alpha'),
          providerMangaId: toProviderMangaId('a-1'),
          providerTitle: 'Alpha',
          providerUrl: 'https://alpha/1',
          availableLanguages: ['en', 'es-419'],
        },
        {
          id: secondMappingId,
          providerId: toProviderId('beta'),
          providerMangaId: toProviderMangaId('b-1'),
        },
      ],
      defaultProviderMappingId: mappingId,
      merged: false,
      language: 'en',
      description: 'First description',
      coverImageUrl: 'https://covers/1.jpg',
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    await upsertMangaIdentity(db, identity);

    expect(await getMangaIdentity(db, identity.id)).toMatchObject({
      canonicalTitle: 'Upserted',
      language: 'en',
      description: 'First description',
      coverImageUrl: 'https://covers/1.jpg',
      providerMappings: [
        {
          id: mappingId,
          providerTitle: 'Alpha',
          providerUrl: 'https://alpha/1',
        },
        { id: secondMappingId, providerId: toProviderId('beta') },
      ],
    });

    const { coverImageUrl: _omittedCover, ...withoutCover } = identity;
    await upsertMangaIdentity(db, {
      ...withoutCover,
      canonicalTitle: 'Upserted Renamed',
      description: 'Second description',
      providerMappings: [
        {
          id: mappingId,
          providerId: toProviderId('alpha'),
          providerMangaId: toProviderMangaId('a-1'),
          providerTitle: 'Alpha New Title',
        },
        {
          id: secondMappingId,
          providerId: toProviderId('beta'),
          providerMangaId: toProviderMangaId('b-1'),
          providerUrl: 'https://beta/1',
        },
      ],
    });

    const updated = await getMangaIdentity(db, identity.id);
    expect(updated).toMatchObject({
      canonicalTitle: 'Upserted Renamed',
      description: 'Second description',
      providerMappings: [
        { id: mappingId, providerTitle: 'Alpha New Title' },
        { id: secondMappingId, providerUrl: 'https://beta/1' },
      ],
    });
    expect(updated?.providerMappings[0]?.availableLanguages).toEqual(['en', 'es-419']);
    expect(updated?.providerMappings[1]).not.toHaveProperty('availableLanguages');
    expect(updated?.providerMappings[1]?.providerTitle).toBeUndefined();
    // An omitted optional field on update does not clear the stored value.
    expect(updated?.coverImageUrl).toBe('https://covers/1.jpg');
  });

  it('Given what a source says, When a title is saved again, Then names add up, people and tags follow the source, and silence keeps what was known', async () => {
    const { db } = await createSqlJsHarness();
    const mappingId = toProviderMappingId('map-facts');
    const said: MangaIdentity = {
      id: toMangaId('m-facts'),
      canonicalTitle: 'Facts',
      alternativeTitles: [{ value: 'Datos', locale: 'es' }, { value: 'Facts' }],
      authors: [{ name: 'R. Aoba' }],
      artists: [{ name: 'S. Mori' }],
      tags: [
        { id: 'action', label: 'Action' },
        { id: 'sea', label: 'Sea' },
      ],
      status: 'hiatus',
      contentRating: 'safe',
      releaseYear: 2018,
      demographic: 'seinen',
      finalChapter: '88',
      providerMappings: [
        {
          id: mappingId,
          providerId: toProviderId('alpha'),
          providerMangaId: toProviderMangaId('a-facts'),
        },
      ],
      defaultProviderMappingId: mappingId,
      merged: false,
    };
    await upsertMangaIdentity(db, said);
    expect(await getMangaIdentity(db, said.id)).toMatchObject({
      ...said,
      alternativeTitles: [{ value: 'Datos', locale: 'es' }],
    });

    await upsertMangaIdentity(db, {
      ...said,
      alternativeTitles: [{ value: 'Datos' }, { value: 'Fakten' }],
      authors: [{ name: 'New Hand' }],
      tags: [{ id: 'sea', label: 'Sea' }],
      status: 'completed',
    });
    const { releaseYear: _year, demographic: _audience, finalChapter: _final, ...silent } = said;
    await upsertMangaIdentity(db, {
      ...silent,
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'unknown',
    });
    const saved = await getMangaIdentity(db, said.id);
    expect(saved).toMatchObject({
      authors: [{ name: 'New Hand' }],
      artists: [{ name: 'S. Mori' }],
      tags: [{ id: 'sea' }],
      status: 'completed',
      releaseYear: 2018,
      demographic: 'seinen',
      finalChapter: '88',
    });
    expect(saved?.alternativeTitles.map((title) => title.value)).toEqual(['Datos', 'Fakten']);

    // Two sources share a merged title, so neither takes the other's people or tags away.
    await markIdentityMerged(db, said.id, [toMangaId('m-other')]);
    await upsertMangaIdentity(db, { ...said, tags: [{ id: 'school', label: 'School' }] });
    const merged = await getMangaIdentity(db, said.id);
    expect(new Set(merged?.tags.map((tag) => tag.id))).toEqual(new Set(['school', 'sea']));
    expect(merged?.authors.map((author) => author.name)).toEqual(['New Hand', 'R. Aoba']);
  });

  it('inserts an identity without optional fields and updates an existing one without optional fields', async () => {
    const { db } = await createSqlJsHarness();
    const mappingId = toProviderMappingId('map-min');
    const identity: MangaIdentity = {
      id: toMangaId('m-min'),
      canonicalTitle: 'Minimal',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      providerMappings: [
        {
          id: mappingId,
          providerId: toProviderId('alpha'),
          providerMangaId: toProviderMangaId('a-1'),
        },
      ],
      defaultProviderMappingId: mappingId,
      merged: false,
    };
    await upsertMangaIdentity(db, identity);
    expect((await getMangaIdentity(db, identity.id))?.createdAt).toBeDefined();
    await upsertMangaIdentity(db, {
      ...identity,
      canonicalTitle: 'Minimal Updated',
      providerMappings: [
        {
          id: mappingId,
          providerId: toProviderId('alpha'),
          providerMangaId: toProviderMangaId('a-1'),
        },
      ],
    });
    expect((await getMangaIdentity(db, identity.id))?.canonicalTitle).toBe('Minimal Updated');
  });
});
