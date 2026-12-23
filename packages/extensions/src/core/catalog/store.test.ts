import { getAppSetting, upsertAppSetting, type SourceCatalogAnswer } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { appSettingSyncPolicy } from '@app/shared';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSignedTestKey, type SignedTestKey } from '../__tests__/signed-fixture.js';
import {
  SOURCE_CATALOG_SNAPSHOT_SETTING_KEY,
  loadSourceCatalog,
  refreshSourceCatalog,
  sealSourceCatalog,
  type SourceCatalogKeys,
  type SourceCatalogRefreshOptions,
} from './index.js';

type Json = Record<string, unknown>;
type Db = Awaited<ReturnType<typeof createSqlJsHarness>>['db'];

const START = Date.parse('2027-01-05T00:00:00Z');
const HOUR = 3_600_000;

const signers: Record<string, SignedTestKey> = {};
let keys: SourceCatalogKeys;
let db: Db;
let now: number;

beforeAll(async () => {
  for (const id of ['stable', 'stable-backup', 'nightly', 'nightly-backup']) {
    signers[id] = await createSignedTestKey(id);
  }
  const listed = (keyId: string, role: 'active' | 'backup') => ({
    keyId,
    role,
    publicKey: signers[keyId]!.keyRecord.publicKey,
  });
  keys = {
    stable: [listed('stable', 'active'), listed('stable-backup', 'backup')],
    nightly: [listed('nightly', 'active'), listed('nightly-backup', 'backup')],
  };
});

beforeEach(async () => {
  ({ db } = await createSqlJsHarness());
  now = START;
});

function seal(revision: number, overrides: Json = {}): Promise<string> {
  const document: Json = {
    formatVersion: 1,
    catalogId: 'mangaverse',
    channel: 'stable',
    revision,
    issuedAt: '2027-01-04T10:00:00Z',
    keyId: 'stable',
    publisherKeys: [],
    revokedKeys: [],
    revokedDigests: [],
    sources: [],
    ...overrides,
  };
  const { privateKey } = signers[String(document['keyId'])]!;
  return sealSourceCatalog(
    document,
    async (bytes) =>
      new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, bytes.slice())),
  );
}

const nightly = (revision: number) => seal(revision, { channel: 'nightly', keyId: 'nightly' });

const current = (envelope: string): SourceCatalogAnswer => ({
  kind: 'current',
  revision: (JSON.parse(envelope) as { revision: number }).revision,
  envelope,
});

function server(answer: SourceCatalogAnswer | Promise<SourceCatalogAnswer>) {
  return vi.fn<SourceCatalogRefreshOptions['fetchCatalog']>(async () => answer);
}

function refresh(
  fetchCatalog: SourceCatalogRefreshOptions['fetchCatalog'],
  overrides: Partial<SourceCatalogRefreshOptions> = {},
) {
  return refreshSourceCatalog(db, {
    channel: 'stable',
    keys,
    now: () => now,
    fetchCatalog,
    ...overrides,
  });
}

const load = (channel: 'stable' | 'nightly' = 'stable') =>
  loadSourceCatalog(db, { channel, keys, now: () => now });

const loadedRevision = async (channel?: 'stable' | 'nightly') =>
  (await load(channel)).catalog?.revision;

interface Stored {
  channels: Record<string, Json & { floor?: Json }>;
}

/** Changes the saved value behind the module's back. */
async function tamper(change: (stored: Stored) => void): Promise<void> {
  const stored = structuredClone(
    await getAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY),
  ) as Stored;
  change(stored);
  await upsertAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY, stored);
}

describe('saving a catalogue', () => {
  it('starts empty, then keeps the exact envelope and verifies it again on load', async () => {
    expect(await load()).toEqual({
      catalog: null,
      expired: null,
      fetchedAt: null,
      needsAppUpdate: false,
    });

    const envelope = await seal(5);
    const fetchCatalog = server(current(envelope));
    expect(await refresh(fetchCatalog)).toEqual({ kind: 'updated', revision: 5 });
    expect(fetchCatalog).toHaveBeenCalledWith(undefined);
    expect(await load()).toMatchObject({
      catalog: { revision: 5, keyId: 'stable' },
      fetchedAt: '2027-01-05T00:00:00.000Z',
    });
    const stored = (await getAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY)) as Stored;
    expect(stored.channels['stable']?.['envelope']).toBe(envelope);

    await tamper(({ channels }) => {
      channels['stable']!['envelope'] = envelope.replace('"revision":5', '"revision":6');
    });
    expect((await load()).catalog).toBeNull();
  });

  it('stays on this device', () => {
    expect(appSettingSyncPolicy(SOURCE_CATALOG_SNAPSHOT_SETTING_KEY)).not.toBe('share');
  });

  it('keeps each channel apart, with its own floor', async () => {
    await refresh(server(current(await seal(5))));
    await refresh(server(current(await nightly(90))), { channel: 'nightly' });
    expect(await loadedRevision()).toBe(5);
    expect(await loadedRevision('nightly')).toBe(90);

    now += 7 * HOUR;
    expect(await refresh(server(current(await seal(6))))).toMatchObject({ kind: 'updated' });
    expect(await refresh(server(current(await nightly(89))), { channel: 'nightly' })).toEqual({
      kind: 'refused',
      code: 'extensions.source_catalog.revision_rollback',
    });
    expect(await loadedRevision('nightly')).toBe(90);
  });
});

describe('when to ask', () => {
  it('asks again only after six hours, or when forced', async () => {
    await refresh(server(current(await seal(5))));
    const fetchCatalog = server({ kind: 'unchanged', revision: 5 });
    now += 6 * HOUR - 1;
    expect(await refresh(fetchCatalog)).toEqual({ kind: 'fresh' });
    expect(fetchCatalog).not.toHaveBeenCalled();

    now += 1;
    expect(await refresh(fetchCatalog)).toEqual({ kind: 'unchanged' });
    expect(fetchCatalog).toHaveBeenCalledWith(5);
    expect((await load()).fetchedAt).toBe(new Date(now).toISOString());

    expect(await refresh(fetchCatalog)).toEqual({ kind: 'fresh' });
    expect(await refresh(fetchCatalog, { force: true })).toEqual({ kind: 'unchanged' });
  });

  it('asks when the device clock moved back behind the last check', async () => {
    await refresh(server(current(await seal(5))));
    now -= 24 * HOUR;
    const fetchCatalog = server({ kind: 'unchanged', revision: 5 });
    expect(await refresh(fetchCatalog)).toEqual({ kind: 'unchanged' });
  });

  it('runs overlapping refreshes one after the other, so the second one has nothing to do', async () => {
    const fetchCatalog = server(current(await seal(5)));
    const results = await Promise.all([refresh(fetchCatalog), refresh(fetchCatalog)]);
    expect(results.map((result) => result.kind)).toEqual(['updated', 'fresh']);
    expect(fetchCatalog).toHaveBeenCalledTimes(1);
  });
});

describe('failures keep the saved catalogue', () => {
  beforeEach(async () => {
    await refresh(server(current(await seal(5))));
    now += 7 * HOUR;
  });

  it.each<[string, SourceCatalogAnswer, string]>([
    ['no answer', { kind: 'failed', message: 'HTTP 429' }, 'failed'],
    ['signed out', { kind: 'signed-out' }, 'signed-out'],
    ['nothing published', { kind: 'empty' }, 'empty'],
    ['unchanged for another revision', { kind: 'unchanged', revision: 9 }, 'failed'],
  ])('%s', async (_name, answer, kind) => {
    const before = await load();
    expect(await refresh(server(answer))).toMatchObject({ kind });
    expect(await load()).toEqual(before);
  });

  it.each([
    ['an altered envelope', async () => (await seal(6)).replace('"revision":6', '"revision":7')],
    ['an older revision', () => seal(4)],
    ['the same revision with other content', () => seal(5, { issuedAt: '2027-01-04T11:00:00Z' })],
    ["the other channel's catalogue", () => nightly(6)],
  ])('%s', async (_name, envelope) => {
    const before = await load();
    expect(await refresh(server(current(await envelope())))).toMatchObject({ kind: 'refused' });
    expect(await load()).toEqual(before);
  });

  it('never rejects, even when the request or the database throws', async () => {
    const offline = async () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await refresh(offline)).toMatchObject({ kind: 'failed' });
    expect(await loadedRevision()).toBe(5);

    const broken = { select: () => undefined } as unknown as Db;
    expect(
      await refreshSourceCatalog(broken, { channel: 'stable', keys, fetchCatalog: offline }),
    ).toMatchObject({ kind: 'failed' });
    // A failed refresh does not block the next one.
    expect(await refresh(server(current(await seal(6))))).toMatchObject({ kind: 'updated' });
  });

  it('makes no request when the runtime cannot verify a signature', async () => {
    const fetchCatalog = server(current(await seal(6)));
    expect(await refresh(fetchCatalog, { subtle: null })).toEqual({
      kind: 'failed',
      code: 'extensions.catalog.crypto_unsupported',
    });
    expect(fetchCatalog).not.toHaveBeenCalled();
    expect(await loadedRevision()).toBe(5);
  });
});

describe('a catalogue this app is too old for', () => {
  it('keeps the saved one, remembers it across restarts and waits six hours to ask again', async () => {
    await refresh(server(current(await seal(5))));
    now += 7 * HOUR;
    const newer = server(current(await seal(6, { formatVersion: 2 })));
    expect(await refresh(newer)).toEqual({ kind: 'needs-app-update' });
    expect(await load()).toMatchObject({
      catalog: { revision: 5 },
      fetchedAt: '2027-01-05T00:00:00.000Z',
      needsAppUpdate: true,
    });
    expect(await refresh(newer)).toEqual({ kind: 'fresh' });

    expect(await refresh(server(current(await seal(7))), { force: true })).toMatchObject({
      kind: 'updated',
    });
    expect((await load()).needsAppUpdate).toBe(false);
  });

  it('asks at once after the app was updated to that format', async () => {
    await refresh(server(current(await seal(5, { formatVersion: 2 }))));
    expect((await load()).needsAppUpdate).toBe(true);
    // The saved format is now one this version reads.
    await tamper(({ channels }) => {
      channels['stable']!['newerFormat'] = {
        formatVersion: 1,
        seenAt: new Date(now).toISOString(),
      };
    });
    expect((await load()).needsAppUpdate).toBe(false);
    expect(await refresh(server(current(await seal(5))))).toMatchObject({ kind: 'updated' });
  });
});

describe('a damaged floor', () => {
  const damages: [string, (floor: Json) => unknown][] = [
    ['missing', () => undefined],
    ['malformed', (floor) => ({ ...floor, revision: 'five' })],
    ["signed by the other channel's key", (floor) => ({ ...floor, keyId: 'nightly' })],
  ];

  it.each(damages)('%s: is rebuilt from the saved envelope', async (_name, damage) => {
    await refresh(server(current(await seal(5))));
    await tamper(({ channels }) => {
      channels['stable']!.floor = damage(channels['stable']!.floor!) as Json;
    });
    expect(await loadedRevision()).toBe(5);

    now += 7 * HOUR;
    expect(await refresh(server(current(await seal(4))))).toEqual({
      kind: 'refused',
      code: 'extensions.source_catalog.revision_rollback',
    });
    expect(await refresh(server(current(await seal(6))))).toMatchObject({ kind: 'updated' });
  });

  it('is rebuilt from an expired envelope too, which is still not shown', async () => {
    await refresh(server(current(await seal(5, { expiresAt: '2027-01-05T02:00:00Z' }))));
    await tamper(({ channels }) => {
      delete channels['stable']!.floor;
    });
    now += 7 * HOUR;
    expect((await load()).catalog).toBeNull();
    const older = server(current(await seal(4)));
    expect(await refresh(older)).toMatchObject({ kind: 'refused' });
    expect(older).toHaveBeenCalledWith(undefined);
  });

  describe('with a readable value and an expired envelope', () => {
    const saveExpired = async (floor: Json, keyId = 'stable') => {
      const envelope = await seal(5, { expiresAt: '2027-01-05T02:00:00Z', keyId });
      await refresh(server(current(envelope)));
      await tamper(({ channels }) => {
        channels['stable']!.floor = { ...channels['stable']!.floor, ...floor };
      });
      now += 7 * HOUR;
    };

    it.each<[string, Json]>([
      ['a lower revision', { revision: 2 }],
      ['an unknown key', { keyId: 'nobody', revision: 1 }],
    ])('%s: the envelope proves the higher one', async (_name, damage) => {
      await saveExpired(damage);
      expect(await load()).toMatchObject({ catalog: null, expired: { revision: 5 } });
      expect(await refresh(server(current(await seal(4))))).toEqual({
        kind: 'refused',
        code: 'extensions.source_catalog.revision_rollback',
      });
      expect(await refresh(server(current(await seal(6))))).toMatchObject({ kind: 'updated' });
    });

    it('a higher revision stays, because it only refuses more', async () => {
      await saveExpired({ revision: 9 });
      expect(await load()).toMatchObject({ catalog: null, expired: null });
      expect(await refresh(server(current(await seal(6))))).toMatchObject({ kind: 'refused' });
    });

    it('a floor of the backup key is never replaced by an envelope of the retired key', async () => {
      await saveExpired({ revision: 1, keyId: 'stable-backup' });
      expect(await load()).toMatchObject({ catalog: null, expired: null });
      expect(await refresh(server(current(await seal(6))))).toEqual({
        kind: 'refused',
        code: 'extensions.source_catalog.key_retired',
      });
    });
  });

  it('still protects when only the envelope is damaged, and asks for a full copy', async () => {
    await refresh(server(current(await seal(5))));
    await tamper(({ channels }) => {
      channels['stable']!['envelope'] = 42;
    });
    expect((await load()).catalog).toBeNull();
    // Nothing to show, so the last check does not count.
    expect(await refresh(server(current(await seal(4))))).toMatchObject({ kind: 'refused' });
    const again = server(current(await seal(5)));
    expect(await refresh(again)).toMatchObject({ kind: 'updated' });
    expect(again).toHaveBeenCalledWith(undefined);
  });

  it('starts over like a new install when nothing saved can be trusted', async () => {
    await upsertAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY, 'garbage');
    expect(await load()).toEqual({
      catalog: null,
      expired: null,
      fetchedAt: null,
      needsAppUpdate: false,
    });
    expect(await refresh(server(current(await seal(3))))).toMatchObject({ kind: 'updated' });
    expect(await loadedRevision()).toBe(3);
  });
});

it('a recovery catalogue replaces a poisoned one, and the leaked key stays refused', async () => {
  await refresh(server(current(await seal(Number.MAX_SAFE_INTEGER))));
  const recovery = await seal(6, { keyId: 'stable-backup' });
  expect(await refresh(server(current(recovery)), { force: true })).toMatchObject({
    kind: 'updated',
  });
  expect(await refresh(server(current(await seal(7))), { force: true })).toEqual({
    kind: 'refused',
    code: 'extensions.source_catalog.key_retired',
  });
  expect(await loadedRevision()).toBe(6);
});
