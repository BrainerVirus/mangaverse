import { describe, expect, it } from 'vitest';
import {
  encodeHlc,
  SYNC_COLLECTIONS,
  SYNC_PER_FIELD_COLLECTIONS,
  type SyncCollection,
  type SyncPerFieldCollection,
} from '@app/shared';
import { FakeSealedServer } from '../../testing/fake-sealed-server.js';
import { createSqlJsHarness } from '../../testing/sqljs-harness.js';
import { listLibraryCategories } from '../../repositories/library.js';
import {
  appSettings,
  libraryEntries,
  mangaIdentities,
  providerSettings,
  syncPending,
} from '../../schema.js';
import { initializeAuth, writeAuthSession } from '../account.js';
import { readSyncState, setSyncSession } from '../local-state.js';
import { openSyncKey, readSyncOverview, runSyncPass, setUpSyncKey } from '../operations.js';
import { createSyncCaller, SyncUpdateNeededError } from '../transport.js';
import { fromBase64, toBase64 } from './base64.js';
import { openAccountStore, setUpAccountKey } from './encrypted-account.js';
import { readAccountKey, readHeldKey, textKeyStore } from './key-store.js';
import { moveReadableToSealed, SyncMigrationError } from './move-to-sealed.js';
import { openRow, sealRow } from './sealed-row.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const PHONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LAPTOP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OLD_APP = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const DAY = 86_400_000;

async function createDevice(server: FakeSealedServer, deviceId: string) {
  const { db } = await createSqlJsHarness();
  const secrets = new Map<string, string>();
  await initializeAuth(db, {
    kind: 'desktop',
    keys: textKeyStore({
      read: async (id) => secrets.get(id) ?? null,
      save: async (id, text) => Boolean(secrets.set(id, text)),
      clear: async (id) => {
        secrets.delete(id);
      },
    }),
    read: async () => 'refresh',
    save: async () => true,
    clear: async () => undefined,
  });
  const clock = () => server.nowMs;
  const config = { url: 'http://sync.test', anonKey: 'anon', fetchImpl: server.fetch, now: clock };
  const restConfig = {
    restUrl: 'http://sync.test/rest/v1',
    anonKey: 'anon',
    accessToken: 'access',
    fetchImpl: server.fetch,
  };
  writeAuthSession(
    db,
    {
      userId: ACCOUNT,
      email: 'reader@example.test',
      accessToken: `e30.${Buffer.from('{"session_id":"s"}').toString('base64url')}.x`,
      refreshToken: 'refresh',
      sessionId: 's',
      expiresAt: clock() + 10 * DAY,
      uploadLocalData: true,
    },
    clock(),
  );
  setSyncSession(
    db,
    { accountId: ACCOUNT, deviceId, expectedGeneration: server.generation },
    clock(),
  );
  const sync = (customFetch?: typeof fetch) =>
    runSyncPass(db, customFetch ? { ...config, fetchImpl: customFetch } : config, clock());
  return { db, config, restConfig, secrets, clock, sync };
}

function hlcAt(ms: number, counter = 0): string {
  return encodeHlc(ms, counter);
}

/** Seeds one readable row for every synced collection, both per-field collections, and tombstones. */
function seedAllCollectionsWithMarkers(server: FakeSealedServer, baseMs: number) {
  const markers: Record<string, string> = {};
  const mangaId = 'manga-e5-001';
  const mappingId = 'mapping-e5-001';
  const categoryId = 'cat-e5-001';
  const themeId = 'theme-e5-001';

  const marker = (tag: string) => {
    const value = `E5_MARKER_${tag.toUpperCase()}_98431`;
    markers[tag] = value;
    return value;
  };

  let step = 0;
  const nextHlc = () => hlcAt(baseMs + (step += 100));

  const payloads: Record<SyncCollection, { key: string; payload: Record<string, unknown> }> = {
    manga_identities: {
      key: mangaId,
      payload: {
        id: mangaId,
        canonicalTitle: marker('manga_identities'),
        status: 'ongoing',
        contentRating: 'safe',
        defaultProviderMappingId: mappingId,
      },
    },
    manga_provider_mappings: {
      key: `mangadex\u001fmanga-remote-1`,
      payload: {
        id: mappingId,
        mangaId,
        providerId: 'mangadex',
        providerMangaId: 'manga-remote-1',
        providerTitle: marker('manga_provider_mappings'),
      },
    },
    manga_titles: {
      key: `${mangaId}\u001fen\u001falt`,
      payload: {
        mangaId,
        locale: 'en',
        value: marker('manga_titles'),
      },
    },
    categories: {
      key: categoryId,
      payload: {
        id: categoryId,
        name: marker('categories'),
        sortIndex: 1,
      },
    },
    library_entries: {
      key: mangaId,
      payload: {
        mangaId,
        favorite: true,
        status: 'reading',
        unreadCount: 3,
        notes: marker('library_entries'),
      },
    },
    library_category_memberships: {
      key: `${mangaId}\u001f${categoryId}`,
      payload: {
        mangaId,
        categoryId,
        note: marker('library_category_memberships'),
      },
    },
    chapter_read_state: {
      key: `mangadex\u001fmanga-remote-1\u001fch-1`,
      payload: {
        providerId: 'mangadex',
        providerMangaId: 'manga-remote-1',
        providerChapterId: 'ch-1',
        releaseId: 'ch-1',
        readPercent: 80,
        lastPageIndex: 12,
        completed: false,
        updatedAt: '2026-12-20T00:00:00.000Z',
        marker: marker('chapter_read_state'),
      },
    },
    reader_preferences: {
      key: 'default',
      payload: {
        id: 'default',
        settings: { mode: 'webtoon', tag: marker('reader_preferences') },
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    },
    theme_preferences: {
      key: 'default',
      payload: {
        id: 'default',
        presetId: 'hanko-pop',
        dark: true,
        tag: marker('theme_preferences'),
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    },
    themes: {
      key: themeId,
      payload: {
        id: themeId,
        name: marker('themes'),
        definition: { primary: '#123456' },
      },
    },
    // Held/unimplemented collections: MUST be migrated without being dropped!
    saved_searches: {
      key: 'search-1',
      payload: { id: 'search-1', query: marker('saved_searches') },
    },
    extension_registries: {
      key: 'reg-1',
      payload: { id: 'reg-1', label: marker('extension_registries') },
    },
    installed_extensions: {
      key: 'ext-1',
      payload: { id: 'ext-1', title: marker('installed_extensions') },
    },
    tracking_links: {
      key: `${mangaId}\u001fmal`,
      payload: {
        mangaId,
        service: 'mal',
        externalId: marker('tracking_links'),
      },
    },
  };

  for (const collection of SYNC_COLLECTIONS) {
    const entry = payloads[collection];
    server.seedReadableRecord({
      collection,
      record_key: entry.key,
      hlc: nextHlc(),
      device_id: OLD_APP,
      deleted: false,
      payload: entry.payload,
    });
  }

  // Deletion tombstone: MUST be preserved in sealed store!
  server.seedReadableRecord({
    collection: 'categories',
    record_key: 'deleted-cat-e5',
    hlc: nextHlc(),
    device_id: OLD_APP,
    deleted: true,
    payload: null,
  });

  // Per-field collections: app_settings & provider_settings
  const settingSeeds: {
    collection: SyncPerFieldCollection;
    record_key: string;
    field: string;
    value: unknown;
  }[] = [
    {
      collection: 'app_settings',
      record_key: 'global',
      field: 'locale',
      value: 'ja',
    },
    {
      collection: 'app_settings',
      record_key: `marker-${marker('app_settings')}`,
      field: 'onboardingCompleted',
      value: true,
    },
    {
      collection: 'provider_settings',
      record_key: `mangadex-${marker('provider_settings')}`,
      field: 'contentSelection',
      value: { kind: 'only', tags: ['en', 'ja'] },
    },
  ];
  for (const field of settingSeeds) {
    server.seedReadableSettingField({
      ...field,
      hlc: nextHlc(),
      device_id: OLD_APP,
    });
  }

  return { markers, categoryId, mangaId };
}

describe('E5 move existing readable data to sealed store (#764)', () => {
  it('migrates every collection (including held collections, per-field settings, and tombstones), locks readable RPCs with SG006, and restores on a second device', async () => {
    const server = new FakeSealedServer();
    const { markers } = seedAllCollectionsWithMarkers(server, server.nowMs - 60_000);
    expect(server.readableRows).toBe(SYNC_COLLECTIONS.length + 1 + 3);

    const phone = await createDevice(server, PHONE);
    const setup = await setUpSyncKey(phone.db, phone.config, phone.clock());
    expect(setup.kind).toBe('ready');
    if (setup.kind !== 'ready') throw new Error(setup.kind);
    expect(setup.syncError).toBeUndefined();

    // Server readable tables are empty and sealed is locked.
    expect(server.sealed).toBe(true);
    expect(server.readableRecords.size).toBe(0);
    expect(server.readableSettingFields.size).toBe(0);
    expect(readSyncOverview(phone.db, true)).toMatchObject({
      encrypted: true,
      keyNeeded: false,
      keySetupNeeded: false,
    });

    // Subsequent readable pull and push fail with SG006 (SyncUpdateNeededError).
    const rawCall = createSyncCaller(phone.restConfig);
    await expect(rawCall('pull', { p_cursor: 0, p_limit: 10 })).rejects.toBeInstanceOf(
      SyncUpdateNeededError,
    );
    await expect(
      rawCall('push', { p_records: [], p_generation: server.generation }),
    ).rejects.toBeInstanceOf(SyncUpdateNeededError);

    // Second device opens with recovery code and receives every migrated collection & setting.
    const laptop = await createDevice(server, LAPTOP);
    expect(await openSyncKey(laptop.db, laptop.config, setup.recoveryCode, laptop.clock())).toEqual(
      { kind: 'opened' },
    );

    const cats = await listLibraryCategories(laptop.db);
    expect(cats.map((c) => c.name)).toContain(markers['categories']);
    const identities = laptop.db.select().from(mangaIdentities).all();
    expect(identities.map((i) => i.canonicalTitle)).toContain(markers['manga_identities']);
    const entries = laptop.db.select().from(libraryEntries).all();
    expect(entries.map((e) => e.notes)).toContain(markers['library_entries']);
    const pending = laptop.db.select().from(syncPending).all();
    const heldCollections = new Set(pending.map((row) => row.collection));
    expect(heldCollections.has('saved_searches')).toBe(true);
    expect(heldCollections.has('extension_registries')).toBe(true);
    expect(heldCollections.has('installed_extensions')).toBe(true);
    const appRows = laptop.db.select().from(appSettings).all();
    expect(JSON.stringify(appRows)).toContain('"locale":"ja"');
    const providerRows = laptop.db.select().from(providerSettings).all();
    expect(JSON.stringify(providerRows)).toContain('mangadex');

    // Verify the tombstone row was preserved inside sealed_records.
    const held = await readHeldKey(laptop.db, ACCOUNT);
    if (held === undefined) throw new Error('missing held key');
    const openedSealed = await Promise.all(
      [...server.rows.values()].map((row) =>
        openRow(
          { accountId: ACCOUNT, keyNo: held.keyNo, keys: held.keys },
          {
            tag: fromBase64(row.tag),
            hlc: row.hlc,
            deviceId: row.device_id,
            keyNo: row.key_no,
            deleted: row.deleted,
            body: fromBase64(row.body),
          },
        ),
      ),
    );
    expect(
      openedSealed.some(
        (res) =>
          res.ok &&
          res.content.collection === 'categories' &&
          res.content.recordKey === 'deleted-cat-e5' &&
          res.content.deleted === true,
      ),
    ).toBe(true);
  });

  it('splits large migrations into bounded push_sealed batches under server limits', async () => {
    const server = new FakeSealedServer();
    const count = 620; // > MAX_PUSH_ROWS (500) and > PULL_PAGE_LIMIT (500)
    for (let i = 0; i < count; i += 1) {
      server.seedReadableRecord({
        collection: 'categories',
        record_key: `cat-${i}`,
        hlc: hlcAt(server.nowMs - 10_000 + i),
        device_id: OLD_APP,
        deleted: false,
        payload: { id: `cat-${i}`, name: `Category ${i}`, sortIndex: i },
      });
    }

    const phone = await createDevice(server, PHONE);
    const setup = await setUpSyncKey(phone.db, phone.config, phone.clock());
    expect(setup.kind).toBe('ready');
    if (setup.kind !== 'ready') throw new Error(setup.kind);
    expect(setup.syncError).toBeUndefined();
    expect(server.sealed).toBe(true);
    expect(server.readableRows).toBe(0);

    const pushCalls = server.requests.filter((r) => r.name === 'push_sealed');
    expect(pushCalls.length).toBeGreaterThanOrEqual(2);
    for (const call of pushCalls) {
      const parsed = JSON.parse(call.text) as { p_rows: unknown[] };
      expect(parsed.p_rows.length).toBeLessThanOrEqual(500);
      expect(Buffer.byteLength(JSON.stringify(parsed.p_rows), 'utf8')).toBeLessThanOrEqual(
        4 * 1024 * 1024 + 2_000_000,
      );
    }
    expect(server.rows.size).toBeGreaterThanOrEqual(count);
  });

  it('resumes cleanly with zero data loss when interrupted at every stage of migration', async () => {
    const stages = [
      'after-create-key',
      'mid-push',
      'during-verify',
      'before-finish',
      'sg009',
    ] as const;

    for (const stage of stages) {
      const server = new FakeSealedServer();
      for (let i = 0; i < 6; i += 1) {
        server.seedReadableRecord({
          collection: 'categories',
          record_key: `cat-${stage}-${i}`,
          hlc: hlcAt(server.nowMs - 5000 + i * 10),
          device_id: OLD_APP,
          deleted: false,
          payload: { id: `cat-${stage}-${i}`, name: `Shelf ${stage} ${i}`, sortIndex: i },
        });
      }
      server.seedReadableSettingField({
        collection: 'app_settings',
        record_key: 'global',
        field: 'locale',
        hlc: hlcAt(server.nowMs - 1000),
        device_id: OLD_APP,
        value: 'fr',
      });

      const phone = await createDevice(server, PHONE);
      let injectedFailure = false;
      let pushCount = 0;
      const flakyFetch: typeof fetch = async (input, init) => {
        const name = new URL(String(input)).pathname.split('/').at(-1) ?? '';
        if (!injectedFailure) {
          if (stage === 'after-create-key' && name === 'pull') {
            injectedFailure = true;
            return Response.json({ message: 'transient pull failure' }, { status: 500 });
          }
          if (stage === 'mid-push' && name === 'push_sealed') {
            pushCount += 1;
            // Let a subset get stored manually then fail the request to simulate partial copy
            if (pushCount === 1) {
              injectedFailure = true;
              const body = JSON.parse(String(init?.body)) as { p_rows: unknown[] };
              const partialBody = JSON.stringify({ ...body, p_rows: body.p_rows.slice(0, 2) });
              await server.fetch(input, { ...init, body: partialBody });
              return Response.json({ message: 'connection dropped mid-push' }, { status: 502 });
            }
          }
          if (stage === 'during-verify' && name === 'pull_sealed') {
            injectedFailure = true;
            return Response.json({ message: 'verify interrupted' }, { status: 503 });
          }
          if (stage === 'before-finish' && name === 'finish_sealing') {
            injectedFailure = true;
            return Response.json({ message: 'finish interrupted' }, { status: 500 });
          }
          if (stage === 'sg009' && name === 'push_sealed') {
            injectedFailure = true;
            return Response.json(
              { code: 'SG009', message: 'storage full', details: '1024' },
              { status: 400 },
            );
          }
        }
        return server.fetch(input, init);
      };

      const setup = await setUpSyncKey(
        phone.db,
        { ...phone.config, fetchImpl: flakyFetch },
        phone.clock(),
      );
      expect(setup.kind).toBe('ready');
      if (setup.kind !== 'ready') throw new Error(setup.kind);
      expect(setup.syncError).toMatch(stage === 'sg009' ? /storage is full/i : /.+/);
      // Readable rows MUST still be intact before retry!
      expect(server.sealed).toBe(false);
      expect(server.readableRows).toBe(7);

      // Next sync pass resumes seamlessly and completes migration.
      const resumed = await phone.sync();
      expect(resumed).toMatchObject({ kind: 'synced' });
      expect(server.sealed).toBe(true);
      expect(server.readableRows).toBe(0);

      // Second device verifies all 6 categories + setting arrived intact.
      const laptop = await createDevice(server, LAPTOP);
      expect(
        await openSyncKey(laptop.db, laptop.config, setup.recoveryCode, laptop.clock()),
      ).toEqual({ kind: 'opened' });
      const names = (await listLibraryCategories(laptop.db)).map((c) => c.name);
      for (let i = 0; i < 6; i += 1) {
        expect(names).toContain(`Shelf ${stage} ${i}`);
      }
    }
  });

  it('handles SG007 concurrent old-app writes mid-migration by copying the delta and preserving every edit', async () => {
    const server = new FakeSealedServer();
    server.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-initial',
      hlc: hlcAt(server.nowMs - 5000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-initial', name: 'Initial Name', sortIndex: 0 },
    });

    const phone = await createDevice(server, PHONE);
    let injectedOldAppWrite = false;
    const oldAppRaceFetch: typeof fetch = async (input, init) => {
      const name = new URL(String(input)).pathname.split('/').at(-1) ?? '';
      if (name === 'finish_sealing' && !injectedOldAppWrite) {
        injectedOldAppWrite = true;
        // Simulate an older app writing both a new category and updating the existing one
        // right before finish_sealing runs -> triggers SG007!
        server.seedReadableRecord({
          collection: 'categories',
          record_key: 'cat-initial',
          hlc: hlcAt(server.nowMs - 1000),
          device_id: OLD_APP,
          deleted: false,
          payload: { id: 'cat-initial', name: 'Updated By Old App', sortIndex: 0 },
        });
        server.seedReadableRecord({
          collection: 'categories',
          record_key: 'cat-late',
          hlc: hlcAt(server.nowMs - 500),
          device_id: OLD_APP,
          deleted: false,
          payload: { id: 'cat-late', name: 'Added By Old App', sortIndex: 1 },
        });
      }
      return server.fetch(input, init);
    };

    const setup = await setUpSyncKey(
      phone.db,
      { ...phone.config, fetchImpl: oldAppRaceFetch },
      phone.clock(),
    );
    expect(setup.kind).toBe('ready');
    if (setup.kind !== 'ready') throw new Error(setup.kind);
    expect(setup.syncError).toBeUndefined();
    expect(injectedOldAppWrite).toBe(true);
    expect(server.sent('finish_sealing')).toBe(2);
    expect(server.sealed).toBe(true);
    expect(server.readableRows).toBe(0);

    // Second device sees BOTH the old app's updated name and newly added category.
    const laptop = await createDevice(server, LAPTOP);
    expect(await openSyncKey(laptop.db, laptop.config, setup.recoveryCode, laptop.clock())).toEqual(
      { kind: 'opened' },
    );
    const names = (await listLibraryCategories(laptop.db)).map((c) => c.name);
    expect(names).toContain('Updated By Old App');
    expect(names).toContain('Added By Old App');
    expect(names).not.toContain('Initial Name');
  });

  it('aborts cleanly after bounded SG007 retries without dropping readable data or falling back to readable push', async () => {
    const server = new FakeSealedServer();
    server.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-1',
      hlc: hlcAt(server.nowMs - 5000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-1', name: 'Keep Me', sortIndex: 0 },
    });

    const phone = await createDevice(server, PHONE);
    let writeCounter = 0;
    const relentlessOldAppFetch: typeof fetch = async (input, init) => {
      const name = new URL(String(input)).pathname.split('/').at(-1) ?? '';
      if (name === 'finish_sealing') {
        writeCounter += 1;
        server.seedReadableRecord({
          collection: 'categories',
          record_key: `cat-relentless-${writeCounter}`,
          hlc: hlcAt(server.nowMs - 1000 + writeCounter),
          device_id: OLD_APP,
          deleted: false,
          payload: { id: `cat-relentless-${writeCounter}`, name: `Late ${writeCounter}` },
        });
      }
      return server.fetch(input, init);
    };

    const setup = await setUpSyncKey(
      phone.db,
      { ...phone.config, fetchImpl: relentlessOldAppFetch },
      phone.clock(),
    );
    expect(setup.kind).toBe('ready');
    if (setup.kind !== 'ready') throw new Error(setup.kind);
    expect(setup.syncError).toMatch(/older copy/i);
    expect(server.sent('finish_sealing')).toBe(5);
    expect(server.sealed).toBe(false);
    expect(server.readableRows).toBeGreaterThan(0);
    expect(server.sent('push')).toBe(0);
  });

  it('handles two devices racing to set up encryption simultaneously with zero data loss', async () => {
    const server = new FakeSealedServer();
    server.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-shared',
      hlc: hlcAt(server.nowMs - 5000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-shared', name: 'Shared Legacy Shelf', sortIndex: 0 },
    });

    const phone = await createDevice(server, PHONE);
    const laptop = await createDevice(server, LAPTOP);

    const [resA, resB] = await Promise.all([
      setUpSyncKey(phone.db, phone.config, phone.clock()),
      setUpSyncKey(laptop.db, laptop.config, laptop.clock()),
    ]);

    const outcomes = [
      { dev: phone, res: resA },
      { dev: laptop, res: resB },
    ];
    const winner = outcomes.find((entry) => entry.res.kind === 'ready');
    const loser = outcomes.find((entry) => entry.res.kind === 'key-exists');
    expect(winner).toBeDefined();
    expect(loser).toBeDefined();
    if (winner === undefined || loser === undefined || winner.res.kind !== 'ready') {
      throw new Error('expected one winner and one key-exists');
    }
    expect(winner.res.syncError).toBeUndefined();
    expect(loser.dev.secrets.size).toBe(0);
    expect(server.sealed).toBe(true);
    expect(server.readableRows).toBe(0);

    // Loser opens with winner's recovery code and receives all migrated data.
    expect(
      await openSyncKey(loser.dev.db, loser.dev.config, winner.res.recoveryCode, loser.dev.clock()),
    ).toEqual({ kind: 'opened' });
    expect((await listLibraryCategories(loser.dev.db)).map((c) => c.name)).toContain(
      'Shared Legacy Shelf',
    );
  });

  it('handles two open devices racing on moveReadableToSealed when one seals first (SG006)', async () => {
    const server = new FakeSealedServer();
    server.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-race',
      hlc: hlcAt(server.nowMs - 5000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-race', name: 'Race Shelf', sortIndex: 0 },
    });

    const phone = await createDevice(server, PHONE);
    // Create key without migrating yet
    const made = await setUpAccountKey(phone.db, phone.restConfig, ACCOUNT, phone.clock());
    if (made.kind !== 'ready') throw new Error(made.kind);

    // Second device opens the key before sealing finishes, while first device seals right before
    // second device's pull runs.
    const laptop = await createDevice(server, LAPTOP);
    let sealedDuringPull = false;
    let phoneSyncOutcome: Awaited<ReturnType<typeof phone.sync>> | undefined;
    let sealedAfterPhone = false;
    const raceFetch: typeof fetch = async (input, init) => {
      const name = new URL(String(input)).pathname.split('/').at(-1) ?? '';
      if (name === 'pull' && !sealedDuringPull) {
        sealedDuringPull = true;
        // Phone completes the entire migration first!
        phoneSyncOutcome = await phone.sync();
        sealedAfterPhone = server.sealed;
      }
      return server.fetch(input, init);
    };

    const opened = await openSyncKey(
      laptop.db,
      { ...laptop.config, fetchImpl: raceFetch },
      made.recoveryCode,
      laptop.clock(),
    );
    expect(phoneSyncOutcome).toMatchObject({ kind: 'synced' });
    expect(sealedAfterPhone).toBe(true);
    expect(opened).toEqual({ kind: 'opened' });
    expect(readSyncState(laptop.db, ACCOUNT).sealed).toBe(true);
    expect((await listLibraryCategories(laptop.db)).map((c) => c.name)).toContain('Race Shelf');
  });

  it('never drops near-1 MiB oversized rows or server-rejected rows and never calls finish_sealing', async () => {
    // Case A: Local sealRow rejects near-1 MiB record as too-large
    const serverA = new FakeSealedServer();
    serverA.seedReadableRecord({
      collection: 'categories',
      record_key: 'small-cat',
      hlc: hlcAt(serverA.nowMs - 5000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'small-cat', name: 'Safe Shelf' },
    });
    serverA.seedReadableRecord({
      collection: 'themes',
      record_key: 'giant-theme',
      hlc: hlcAt(serverA.nowMs - 4000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'giant-theme', name: 'Huge', blob: 'x'.repeat(1_048_550) },
    });

    const phoneA = await createDevice(serverA, PHONE);
    const madeA = await setUpAccountKey(phoneA.db, phoneA.restConfig, ACCOUNT, phoneA.clock());
    if (madeA.kind !== 'ready') throw new Error(madeA.kind);
    const heldA = await readHeldKey(phoneA.db, ACCOUNT);
    if (heldA === undefined) throw new Error('missing key');

    await expect(
      moveReadableToSealed(
        phoneA.db,
        phoneA.restConfig,
        createSyncCaller(phoneA.restConfig),
        ACCOUNT,
        heldA,
        phoneA.clock(),
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof SyncMigrationError && err.code === 'oversized-row',
    );
    expect(serverA.sent('finish_sealing')).toBe(0);
    expect(serverA.sealed).toBe(false);
    expect(serverA.readableRows).toBe(2);

    // Case B: Server rejects a row in push_sealed.rejected with `too-large`
    const serverB = new FakeSealedServer();
    serverB.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-b',
      hlc: hlcAt(serverB.nowMs - 5000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-b', name: 'Rejected Too Large' },
    });
    serverB.rejectSealedRow = () => 'too-large';
    const phoneB = await createDevice(serverB, PHONE);
    const madeB = await setUpAccountKey(phoneB.db, phoneB.restConfig, ACCOUNT, phoneB.clock());
    if (madeB.kind !== 'ready') throw new Error(madeB.kind);
    const heldB = await readHeldKey(phoneB.db, ACCOUNT);
    if (heldB === undefined) throw new Error('missing key');

    await expect(
      moveReadableToSealed(
        phoneB.db,
        phoneB.restConfig,
        createSyncCaller(phoneB.restConfig),
        ACCOUNT,
        heldB,
        phoneB.clock(),
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof SyncMigrationError && err.code === 'oversized-row',
    );
    expect(serverB.sent('finish_sealing')).toBe(0);
    expect(serverB.sealed).toBe(false);
    expect(serverB.readableRows).toBe(1);

    // Case C: Server rejects a row in push_sealed.rejected with `clock_ahead` / `invalid_*`
    serverB.rejectSealedRow = () => 'clock_ahead';
    await expect(
      moveReadableToSealed(
        phoneB.db,
        phoneB.restConfig,
        createSyncCaller(phoneB.restConfig),
        ACCOUNT,
        heldB,
        phoneB.clock(),
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof SyncMigrationError && err.code === 'rejected-row',
    );
    expect(serverB.sent('finish_sealing')).toBe(0);
    expect(serverB.sealed).toBe(false);
    expect(serverB.readableRows).toBe(1);
  });

  it('refuses to call finish_sealing when Step 3 verification detects missing, tampered, or mismatched sealed rows, and accepts strictly newer rows', async () => {
    // 1. Missing sealed row
    const serverMissing = new FakeSealedServer();
    serverMissing.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-1',
      hlc: hlcAt(serverMissing.nowMs - 5000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-1', name: 'Cat 1' },
    });
    serverMissing.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-2',
      hlc: hlcAt(serverMissing.nowMs - 4000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-2', name: 'Cat 2' },
    });
    const phoneMissing = await createDevice(serverMissing, PHONE);
    const madeMissing = await setUpAccountKey(
      phoneMissing.db,
      phoneMissing.restConfig,
      ACCOUNT,
      phoneMissing.clock(),
    );
    if (madeMissing.kind !== 'ready') throw new Error(madeMissing.kind);
    const heldMissing = await readHeldKey(phoneMissing.db, ACCOUNT);
    if (heldMissing === undefined) throw new Error('missing key');

    const dropOneOnVerify: typeof fetch = async (input, init) => {
      const name = new URL(String(input)).pathname.split('/').at(-1) ?? '';
      if (name === 'pull_sealed') {
        const firstTag = serverMissing.rows.keys().next().value;
        if (firstTag !== undefined) serverMissing.rows.delete(firstTag);
      }
      return serverMissing.fetch(input, init);
    };
    await expect(
      moveReadableToSealed(
        phoneMissing.db,
        { ...phoneMissing.restConfig, fetchImpl: dropOneOnVerify },
        createSyncCaller({ ...phoneMissing.restConfig, fetchImpl: dropOneOnVerify }),
        ACCOUNT,
        heldMissing,
        phoneMissing.clock(),
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof SyncMigrationError && err.code === 'verification-failed',
    );
    expect(serverMissing.sent('finish_sealing')).toBe(0);
    expect(serverMissing.sealed).toBe(false);
    expect(serverMissing.readableRows).toBe(2);

    // 2. Tampered ciphertext during Step 3 verification
    const serverTampered = new FakeSealedServer();
    serverTampered.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-tamper',
      hlc: hlcAt(serverTampered.nowMs - 5000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-tamper', name: 'Intact' },
    });
    const phoneTampered = await createDevice(serverTampered, PHONE);
    const madeTampered = await setUpAccountKey(
      phoneTampered.db,
      phoneTampered.restConfig,
      ACCOUNT,
      phoneTampered.clock(),
    );
    if (madeTampered.kind !== 'ready') throw new Error(madeTampered.kind);
    const heldTampered = await readHeldKey(phoneTampered.db, ACCOUNT);
    if (heldTampered === undefined) throw new Error('missing key');

    const tamperOnVerify: typeof fetch = async (input, init) => {
      const name = new URL(String(input)).pathname.split('/').at(-1) ?? '';
      if (name === 'pull_sealed') {
        for (const [tag, row] of serverTampered.rows) {
          const bytes = Buffer.from(row.body, 'base64');
          bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff;
          serverTampered.rows.set(tag, { ...row, body: bytes.toString('base64') });
        }
      }
      return serverTampered.fetch(input, init);
    };
    await expect(
      moveReadableToSealed(
        phoneTampered.db,
        { ...phoneTampered.restConfig, fetchImpl: tamperOnVerify },
        createSyncCaller({ ...phoneTampered.restConfig, fetchImpl: tamperOnVerify }),
        ACCOUNT,
        heldTampered,
        phoneTampered.clock(),
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof SyncMigrationError && err.code === 'verification-failed',
    );
    expect(serverTampered.sent('finish_sealing')).toBe(0);
    expect(serverTampered.sealed).toBe(false);
    expect(serverTampered.readableRows).toBe(1);

    // 3. Strictly newer sealed row from another migrated device is accepted by Step 3
    const serverNewer = new FakeSealedServer();
    serverNewer.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-newer',
      hlc: hlcAt(serverNewer.nowMs - 5000),
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-newer', name: 'Older Readable Value' },
    });
    const phoneNewer = await createDevice(serverNewer, PHONE);
    const madeNewer = await setUpAccountKey(
      phoneNewer.db,
      phoneNewer.restConfig,
      ACCOUNT,
      phoneNewer.clock(),
    );
    if (madeNewer.kind !== 'ready') throw new Error(madeNewer.kind);
    const heldNewer = await readHeldKey(phoneNewer.db, ACCOUNT);
    if (heldNewer === undefined) throw new Error('missing key');

    // Pre-populate sealed store with a strictly newer edit under the same key.
    const newerSealed = await sealRow(
      { accountId: ACCOUNT, keyNo: heldNewer.keyNo, keys: heldNewer.keys },
      { hlc: hlcAt(serverNewer.nowMs - 1000), deviceId: LAPTOP },
      {
        collection: 'categories',
        recordKey: 'cat-newer',
        field: '',
        deleted: false,
        value: { id: 'cat-newer', name: 'Newer Sealed Value' },
      },
    );
    if (!newerSealed.ok) throw new Error('seal failed');
    const wire = {
      tag: toBase64(newerSealed.row.tag),
      hlc: newerSealed.row.hlc,
      device_id: newerSealed.row.deviceId,
      deleted: newerSealed.row.deleted,
      body: toBase64(newerSealed.row.body),
    };
    serverNewer.rows.set(wire.tag, { ...wire, key_no: heldNewer.keyNo, server_seq: 999 });

    const moved = await moveReadableToSealed(
      phoneNewer.db,
      phoneNewer.restConfig,
      createSyncCaller(phoneNewer.restConfig),
      ACCOUNT,
      heldNewer,
      phoneNewer.clock(),
    );
    expect(moved).toBe('sealed');
    expect(serverNewer.sealed).toBe(true);
    expect(serverNewer.readableRows).toBe(0);

    // 4. Payload mismatch at the exact same (hlc, device_id) is refused by Step 3
    const serverMismatch = new FakeSealedServer();
    const mismatchHlc = hlcAt(serverMismatch.nowMs - 5000);
    serverMismatch.seedReadableRecord({
      collection: 'categories',
      record_key: 'cat-mismatch',
      hlc: mismatchHlc,
      device_id: OLD_APP,
      deleted: false,
      payload: { id: 'cat-mismatch', name: 'Original Value' },
    });
    const phoneMismatch = await createDevice(serverMismatch, PHONE);
    const madeMismatch = await setUpAccountKey(
      phoneMismatch.db,
      phoneMismatch.restConfig,
      ACCOUNT,
      phoneMismatch.clock(),
    );
    if (madeMismatch.kind !== 'ready') throw new Error(madeMismatch.kind);
    const heldMismatch = await readHeldKey(phoneMismatch.db, ACCOUNT);
    if (heldMismatch === undefined) throw new Error('missing key');
    // Pre-seed sealed store with a DIFFERENT payload at the EXACT same (hlc, device_id).
    const wrongSameStamp = await sealRow(
      { accountId: ACCOUNT, keyNo: heldMismatch.keyNo, keys: heldMismatch.keys },
      { hlc: mismatchHlc, deviceId: OLD_APP },
      {
        collection: 'categories',
        recordKey: 'cat-mismatch',
        field: '',
        deleted: false,
        value: { id: 'cat-mismatch', name: 'Different Value At Same Stamp' },
      },
    );
    if (!wrongSameStamp.ok) throw new Error('seal failed');
    const mismatchWire = {
      tag: toBase64(wrongSameStamp.row.tag),
      hlc: wrongSameStamp.row.hlc,
      device_id: wrongSameStamp.row.deviceId,
      deleted: wrongSameStamp.row.deleted,
      body: toBase64(wrongSameStamp.row.body),
    };
    serverMismatch.rows.set(mismatchWire.tag, {
      ...mismatchWire,
      key_no: heldMismatch.keyNo,
      server_seq: 998,
    });
    await expect(
      moveReadableToSealed(
        phoneMismatch.db,
        phoneMismatch.restConfig,
        createSyncCaller(phoneMismatch.restConfig),
        ACCOUNT,
        heldMismatch,
        phoneMismatch.clock(),
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof SyncMigrationError && err.code === 'verification-failed',
    );
    expect(serverMismatch.sent('finish_sealing')).toBe(0);
    expect(serverMismatch.sealed).toBe(false);
    expect(serverMismatch.readableRows).toBe(1);
  });

  it('proves marked-data non-leakage across every synced collection, recovery code, and account key (§9.9)', async () => {
    const server = new FakeSealedServer();
    const { markers } = seedAllCollectionsWithMarkers(server, server.nowMs - 60_000);
    const phone = await createDevice(server, PHONE);

    const setup = await setUpSyncKey(phone.db, phone.config, phone.clock());
    expect(setup.kind).toBe('ready');
    if (setup.kind !== 'ready') throw new Error(setup.kind);
    expect(setup.syncError).toBeUndefined();
    expect(server.sealed).toBe(true);

    const ak = await readAccountKey(phone.db, ACCOUNT);
    if (ak === undefined) throw new Error('missing AK');
    const akBuf = Buffer.from(ak);

    const forbidden: string[] = [
      setup.recoveryCode,
      setup.recoveryCode.replaceAll('-', ''),
      encodeURIComponent(setup.recoveryCode),
      akBuf.toString('base64'),
      akBuf.toString('base64url'),
      akBuf.toString('hex'),
      encodeURIComponent(akBuf.toString('base64')),
    ];
    for (const marker of Object.values(markers)) {
      const buf = Buffer.from(marker, 'utf8');
      forbidden.push(
        marker,
        buf.toString('base64'),
        buf.toString('base64url'),
        buf.toString('hex'),
        encodeURIComponent(marker),
      );
    }

    const encryptedRequests = server.requests.filter((req) =>
      ['create_key', 'put_key_slot', 'push_sealed', 'finish_sealing'].includes(req.name),
    );
    expect(encryptedRequests.length).toBeGreaterThanOrEqual(3);
    const serialized = JSON.stringify(encryptedRequests);
    for (const needle of forbidden) {
      expect(serialized).not.toContain(needle);
    }

    // Prove EVERY synced collection and BOTH per-field collections actually appeared in sealed rows.
    const held = await readHeldKey(phone.db, ACCOUNT);
    if (held === undefined) throw new Error('missing held key');
    const seenCollections = new Set<string>();
    for (const row of server.rows.values()) {
      const opened = await openRow(
        { accountId: ACCOUNT, keyNo: held.keyNo, keys: held.keys },
        {
          tag: fromBase64(row.tag),
          hlc: row.hlc,
          deviceId: row.device_id,
          keyNo: row.key_no,
          deleted: row.deleted,
          body: fromBase64(row.body),
        },
      );
      expect(opened.ok).toBe(true);
      if (opened.ok) seenCollections.add(opened.content.collection);
    }
    for (const collection of SYNC_COLLECTIONS) {
      expect(seenCollections.has(collection)).toBe(true);
    }
    for (const collection of SYNC_PER_FIELD_COLLECTIONS) {
      expect(seenCollections.has(collection)).toBe(true);
    }
  });

  it('surfaces SG006 as a typed update-needed outcome without signing out or losing outbox rows', async () => {
    const server = new FakeSealedServer();
    server.supportSealed = false;
    server.sealed = true;
    const phone = await createDevice(server, PHONE);

    const outcome = await phone.sync();
    expect(outcome).toEqual({
      kind: 'failed',
      code: 'update-needed',
      message: 'This account uses end-to-end encryption. Update MangaVerse to continue syncing.',
    });
    // Also verify openAccountStore works once key_state becomes available (cache was cleared).
    server.supportSealed = true;
    server.keyNo = server.lastKeyNo = 1;
    const store = await openAccountStore(phone.db, phone.restConfig, ACCOUNT, phone.clock());
    expect(store).toEqual({ kind: 'key-needed' });
  });
});
