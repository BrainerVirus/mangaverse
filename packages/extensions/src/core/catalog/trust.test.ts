import {
  listInstalledExtensions,
  upsertAppSetting,
  upsertInstalledExtension,
  type AppDrizzleDb,
} from '@app/db';
import type * as Db from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';
import { toExtensionInstallId } from '@app/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { MANGADEX_MANIFEST } from '../../mangadex/manifest.js';
import {
  buildSignedDescriptor,
  createSignedTestKey,
  recipeEdgeDocument,
  rootForSignedKeys,
  type SignedTestKey,
} from '../__tests__/signed-fixture.js';
import {
  loadCatalogTrustState,
  pinCustomPublisherKey,
  saveCatalogTrustState,
} from '../catalog-trust-store.js';
import { confirmExtensionInstall } from '../confirm-install.js';
import { setAppChannel } from '../host-version.js';
import { loadInstallLifecycles, toProviderTrustSummary } from '../install-lifecycle.js';
import { officialWebGateway } from '../official-web.js';
import { prepareRegistryExtensionInstall } from '../prepare-install.js';
import {
  confirmRecipeInstall,
  prepareRecipeInstall,
  type RecipeInstallDependencies,
} from '../recipe-install.js';
import { publisherKeyFingerprint } from '../registry-signatures.js';
import {
  applyProviderUpdate,
  checkAllProviderUpdates,
  checkProviderUpdate,
  compareInstalledWithCatalog,
} from '../update-check.js';
import {
  refreshSourceCatalog,
  sealSourceCatalog,
  SOURCE_CATALOG_SNAPSHOT_SETTING_KEY,
  type SourceCatalogKeys,
} from './index.js';
import { loadSourceTrust } from './trust.js';

type Json = Record<string, unknown>;

const storage = vi.hoisted(() => ({ unreadable: null as string | null }));
vi.mock('@app/db', async (importOriginal) => {
  const actual = await importOriginal<typeof Db>();
  return {
    ...actual,
    getAppSetting: (async (handle, key) => {
      if (key === storage.unreadable) throw new Error('disk error');
      return actual.getAppSetting(handle, key);
    }) satisfies typeof actual.getAppSetting,
  };
});

const NOW = Date.parse('2027-01-05T00:00:00Z');
const PLAN = 'd'.repeat(64);
const ID = 'edge-recipe';
const desktop = { runtime: 'desktop' as const, appVersion: '1.0.0' };
const web = { runtime: 'web' as const, appVersion: '1.0.0' };

let catalogKey: SignedTestKey;
let nightlyKey: SignedTestKey;
/** Known only through the catalogue. */
let family: SignedTestKey;
/** Shipped in the app. */
let shipped: SignedTestKey;
let catalogKeys: SourceCatalogKeys;

let db: AppDrizzleDb;
let now: number;
let revision: number;

beforeAll(async () => {
  catalogKey = await createSignedTestKey('catalog');
  nightlyKey = await createSignedTestKey('catalog-nightly');
  family = await createSignedTestKey('family-key', 'family');
  shipped = await createSignedTestKey('shipped-key', 'shipped');
  const active = (key: SignedTestKey) =>
    [{ keyId: key.keyId, role: 'active', publicKey: key.keyRecord.publicKey }] as const;
  catalogKeys = { stable: active(catalogKey), nightly: active(nightlyKey) };
});

beforeEach(async () => {
  ({ db } = await createSqlJsHarness());
  now = NOW;
  revision = 0;
});

afterEach(() => {
  setAppChannel('stable');
  storage.unreadable = null;
});

const deps = (overrides: Partial<RecipeInstallDependencies> = {}): RecipeInstallDependencies => ({
  db,
  policy: desktop,
  trustRoot: rootForSignedKeys([shipped]),
  catalogKeys,
  now: () => now,
  ...overrides,
});

function recipe(overrides: Json = {}): Recipe {
  const parsed = validateRecipeDocument(recipeEdgeDocument(overrides));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

interface Release {
  readonly recipe: Recipe;
  readonly descriptor: Awaited<ReturnType<typeof buildSignedDescriptor>>;
}

async function release(overrides: Json = {}, key = family, signed: Json = {}): Promise<Release> {
  const document = recipe(overrides);
  const minor = Number(document.version.split('.')[1]);
  return {
    recipe: document,
    descriptor: await buildSignedDescriptor(key, document, { revision: minor + 1, ...signed }),
  };
}

const text = (value: string) => ({ en: value, es: value });

/** An entry that approves `releases` for web, or a desktop-only one. */
function entry({ descriptor }: Release, onWeb: readonly Release[] = [], overrides: Json = {}) {
  return {
    id: descriptor.providerId,
    name: 'Edge',
    kind: 'manga',
    pitch: text('Pitch'),
    description: text('Description'),
    releaseNotes: text('Notes'),
    publishedAt: '2027-01-01T00:00:00Z',
    updatedAt: '2027-01-02T00:00:00Z',
    status: 'available',
    platforms: onWeb.length > 0 ? ['desktop', 'web'] : ['desktop'],
    bundleUrl: bundleUrl(descriptor.providerId),
    descriptor,
    webReleases: onWeb.map((item) => ({
      recipeDigest: item.descriptor.digest,
      gatewayVersion: '2.0.0',
      gatewayDigest: PLAN,
    })),
    ...overrides,
  };
}

const bundleUrl = (id: string) => `https://family.example/signed/${id}.json`;

/** Accepts a new catalogue the way the app does. */
async function publish(sources: readonly unknown[], overrides: Json = {}) {
  revision += 1;
  const document = {
    formatVersion: 1,
    catalogId: 'mangaverse',
    channel: 'stable',
    revision,
    issuedAt: '2027-01-04T10:00:00Z',
    keyId: catalogKey.keyId,
    publisherKeys: [family.keyRecord, shipped.keyRecord],
    revokedKeys: [],
    revokedDigests: [],
    sources,
    ...overrides,
  };
  const key = document.channel === 'nightly' ? nightlyKey : catalogKey;
  const envelope = await sealSourceCatalog(
    { ...document, keyId: key.keyId },
    async (bytes) =>
      new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key.privateKey, bytes.slice())),
  );
  const outcome = await refreshSourceCatalog(db, {
    channel: document.channel === 'nightly' ? 'nightly' : 'stable',
    keys: catalogKeys,
    now: () => now,
    force: true,
    fetchCatalog: async () => ({ kind: 'current', revision, envelope }),
  });
  expect(outcome).toMatchObject({ kind: 'updated' });
}

const review = ({ recipe: document, descriptor }: Release, overrides = {}, extra: Json = {}) =>
  prepareRecipeInstall(
    { kind: 'document', document: { descriptor, recipe: document, ...extra } },
    deps(overrides),
  );

async function install(item: Release, overrides = {}, extra: Json = {}) {
  const prepared = await review(item, overrides, extra);
  if (!prepared.ok) return prepared.error.code;
  const confirmed = await confirmRecipeInstall(prepared.value, deps(overrides));
  return confirmed.ok ? 'installed' : confirmed.error.code;
}

const unsignedReview = ({ recipe: document }: Release) =>
  prepareRecipeInstall({ kind: 'document', document }, deps());

async function installUnsigned(item: Release) {
  const prepared = await unsignedReview(item);
  if (!prepared.ok) return prepared.error.code;
  const confirmed = await confirmRecipeInstall(prepared.value, deps());
  return confirmed.ok ? 'installed' : confirmed.error.code;
}

async function lifecycle(id = ID) {
  const result = await loadInstallLifecycles(deps(), await listInstalledExtensions(db));
  if (!result.ok) throw new Error(result.error.message);
  return result.value.get(id);
}

describe('family keys', () => {
  it('are official only while the verified catalogue lists them', async () => {
    const item = await release();
    expect(await install(item)).toBe('extensions.catalog.key_unknown');

    await publish([entry(item)]);
    expect(await review(item)).toMatchObject({
      ok: true,
      value: { authenticity: { keyTrust: { status: 'official', trusted: true } } },
    });
    expect(await install(item)).toBe('installed');
    expect(await lifecycle()).toMatchObject({ trustClass: 'signed-trusted', refusal: null });

    await publish([], { publisherKeys: [] });
    expect(await lifecycle()).toMatchObject({ trustClass: 'signed-unverified', refusal: null });
    expect(await install(await release({ version: '1.1.0' }))).toBe(
      'extensions.catalog.key_unknown',
    );
  });

  it('do not vouch for an install signed by another key with the same ids', async () => {
    const impostor = await createSignedTestKey(family.keyId, family.publisherId);
    const other = await release({ id: 'other-recipe' }, impostor);
    expect(await install(other, {}, { publisherKeys: [impostor.keyRecord] })).toBe('installed');
    // Even once the device forgot the pin, only the ids match.
    await publish([entry(await release())]);
    const state = await loadCatalogTrustState(db);
    if (!state.ok) throw new Error(state.error.message);
    expect(await lifecycle('other-recipe')).toMatchObject({ trustClass: 'signed-unverified' });
    await saveCatalogTrustState(db, { ...state.value, pinnedKeys: {} });
    expect(await lifecycle('other-recipe')).toMatchObject({ trustClass: 'signed-unverified' });
  });

  it('never take over a key id this device pinned to another key, nor break other families', async () => {
    const pinned = await createSignedTestKey(family.keyId, 'someone-else');
    expect(await pinCustomPublisherKey(db, { record: pinned.keyRecord })).toMatchObject({
      ok: true,
    });
    const item = await release();
    const own = await release({ id: 'shipped-recipe' }, shipped);
    await publish([entry(item), entry(own)]);
    expect(await install(item)).not.toBe('installed');
    expect(await install(own)).toBe('installed');
  });

  it('become official when the device had already pinned the same key', async () => {
    const item = await release();
    expect(await install(item, {}, { publisherKeys: [family.keyRecord] })).toBe('installed');
    expect(await lifecycle()).toMatchObject({ trustClass: 'signed-unverified' });
    // The catalogue's record has more fields than the pinned one.
    await publish([entry(item)], {
      publisherKeys: [{ ...family.keyRecord, validUntil: '2029-01-01T00:00:00Z' }],
    });
    expect(await lifecycle()).toMatchObject({ trustClass: 'signed-trusted' });
    const next = await release({ version: '1.1.0' });
    await publish([entry(next)], {
      publisherKeys: [{ ...family.keyRecord, validUntil: '2029-01-01T00:00:00Z' }],
    });
    expect(await install(next)).toBe('installed');
  });

  it("come only from the app's own channel", async () => {
    const item = await release();
    await publish([entry(item)], { channel: 'nightly' });
    expect(await install(item)).toBe('extensions.catalog.key_unknown');
    setAppChannel('nightly');
    expect(await install(item)).toBe('installed');
  });
});

describe('without a usable catalogue', () => {
  it('shipped families install, update and run as before', async () => {
    const item = await release({}, shipped);
    expect(await install(item)).toBe('installed');
    expect(await lifecycle()).toMatchObject({ trustClass: 'signed-trusted', refusal: null });
  });

  it.each([
    ['altered', (value: string) => value.replace('"revision":1', '"revision":2')],
    ['cut short', (value: string) => value.slice(0, -20)],
  ])('an %s one gives no trust and stops nothing', async (_name, damage) => {
    const item = await release();
    const own = await release({ id: 'shipped-recipe' }, shipped);
    await publish([entry(item, [item]), entry(own)]);
    await install(item);
    await install(own);
    const envelope = await savedEnvelope();
    await upsertAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY, {
      channels: { stable: { envelope: damage(envelope) } },
    });
    const row = await lifecycle();
    expect(row).toMatchObject({ trustClass: 'signed-unverified', refusal: null });
    expect(row?.webGateway).toBeUndefined();
    expect(await lifecycle('shipped-recipe')).toMatchObject({
      trustClass: 'signed-trusted',
      refusal: null,
    });
  });

  it('one that expires counts as expired at once, even if it was just verified', async () => {
    const item = await release();
    const expiresAt = '2027-01-05T00:00:30Z';
    await publish([entry(item, [item])], { expiresAt });
    await install(item);
    now = Date.parse(expiresAt) - 1;
    expect((await lifecycle())?.webGateway).toBeDefined();
    now += 1;
    expect(await lifecycle()).toMatchObject({ trustClass: 'signed-unverified' });
    expect((await lifecycle())?.webGateway).toBeUndefined();
  });

  it('an expired one approves nothing for web, not even for a shipped family', async () => {
    const item = await release({}, shipped);
    const other = await release({ version: '1.1.0' }, shipped);
    const expiresAt = '2027-01-05T02:00:00Z';
    await publish([entry(item, [item])], { expiresAt });
    expect(await install(item, { policy: web })).toBe('installed');
    now = Date.parse(expiresAt);
    const row = await lifecycle();
    expect(row).toMatchObject({
      trustClass: 'signed-trusted',
      refusal: null,
      webRefusal: { code: 'extensions.source.catalog_expired' },
    });
    expect(row?.webGateway).toBeUndefined();
    expect(await review(item, { policy: web })).toMatchObject({ value: { desktopOnly: false } });
    expect(await install(item, { policy: web })).toBe('extensions.source.catalog_expired');
    expect(await install(other, { policy: web })).toBe('extensions.source.not_published');
  });

  it('an expired one approves nothing but still revokes, pauses and pins', async () => {
    const expiresAt = '2027-01-05T02:00:00Z';
    const item = await release();
    const paused = await release({ id: 'paused-recipe' }, shipped);
    const revoked = await release({ id: 'revoked-recipe' }, shipped);
    const own = await release({ id: 'shipped-recipe' }, shipped);
    await publish([entry(item, [item]), entry(paused), entry(revoked), entry(own)]);
    for (const each of [item, paused, revoked, own]) {
      expect(await install(each)).toBe('installed');
    }
    await publish(
      [
        entry(item, [item]),
        entry(own),
        entry(paused, [], { status: 'paused', pausedReason: text('Site is down') }),
      ],
      { expiresAt, revokedDigests: [revoked.descriptor.digest] },
    );
    expect((await lifecycle())?.webGateway).toBeDefined();

    now = Date.parse(expiresAt);
    expect(await lifecycle()).toMatchObject({ trustClass: 'signed-unverified', refusal: null });
    expect((await lifecycle())?.webGateway).toBeUndefined();
    expect(await lifecycle('paused-recipe')).toMatchObject({
      pause: { reason: text('Site is down') },
    });
    expect(await lifecycle('revoked-recipe')).toMatchObject({ revokedBy: 'digest' });
    expect(await lifecycle('shipped-recipe')).toMatchObject({ refusal: null });
    const next = await release({ id: 'shipped-recipe', version: '1.1.0' }, shipped);
    expect(await install(next)).toBe('extensions.source.not_published');
    const fetch = vi.fn<typeof globalThis.fetch>();
    const checks = await checkAllProviderUpdates({ ...updateDeps(), fetch });
    expect(new Set(checks.map((check) => check.status))).toEqual(new Set(['not-offered']));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses while only the saved catalogue cannot be read', async () => {
    const item = await release({}, shipped);
    await install(item);
    const rows = await listInstalledExtensions(db);
    storage.unreadable = SOURCE_CATALOG_SNAPSHOT_SETTING_KEY;
    const failure = { ok: false, error: { code: 'extensions.catalog.trust_store_failed' } };
    expect(await loadCatalogTrustState(db)).toMatchObject({ ok: true });
    expect(await loadInstallLifecycles(deps(), rows)).toMatchObject(failure);
    expect(await review(item)).toMatchObject(failure);
    expect(await unsignedReview(item)).toMatchObject(failure);
    const fetch = vi.fn<typeof globalThis.fetch>();
    expect(await checkProviderUpdate(ID, { ...updateDeps(), fetch })).toMatchObject({
      status: 'invalid',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses when the saved value cannot be read at all', async () => {
    const item = await release({}, shipped);
    await install(item);
    const rows = await listInstalledExtensions(db);
    const broken = { select: () => undefined } as unknown as AppDrizzleDb;
    expect(await loadInstallLifecycles(deps({ db: broken }), rows)).toMatchObject({ ok: false });
  });
});

async function savedEnvelope(): Promise<string> {
  const { getAppSetting } = await import('@app/db');
  const stored = (await getAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY)) as {
    channels: { stable: { envelope: string } };
  };
  return stored.channels.stable.envelope;
}

describe('revocations', () => {
  it.each<[string, (item: Release) => Json, string]>([
    ['digest', (item) => ({ revokedDigests: [item.descriptor.digest] }), 'digest'],
    ['key id', () => ({ revokedKeys: [shipped.keyId] }), 'key'],
    ['key status', () => ({ publisherKeys: [{ ...shipped.keyRecord, status: 'revoked' }] }), 'key'],
  ])('by %s stop an installed source and new installs', async (_name, revocation, revokedBy) => {
    const item = await release({}, shipped);
    await install(item);
    await publish([], revocation(item));
    expect(await lifecycle()).toMatchObject({
      trustClass: 'revoked',
      revokedBy,
      refusal: { code: 'extensions.install.revoked' },
    });
    expect(await install(item)).toMatch(/revoked$/);
  });
});

describe('paused sources', () => {
  const paused = { status: 'paused', pausedReason: text('Site is down') };

  it('refuse new calls and installs until they are resumed', async () => {
    const item = await release();
    await publish([entry(item)]);
    await install(item);
    await publish([entry(item, [], paused)]);
    expect(await lifecycle()).toMatchObject({
      trustClass: 'signed-trusted',
      pause: { reason: text('Site is down') },
      refusal: { code: 'extensions.source.paused' },
    });
    expect(await install(item)).toBe('extensions.source.paused');
    await publish([entry(item)]);
    expect(await lifecycle()).toMatchObject({ pause: null, refusal: null });
  });

  it('stay paused when the rest of the entry is refused', async () => {
    const item = await release();
    await publish([entry(item)]);
    await install(item);
    await publish([entry(item, [], { ...paused, pitch: {} })]);
    expect(await lifecycle()).toMatchObject({ pause: { reason: text('Site is down') } });
  });

  it('cover every publisher when theirs cannot be read', async () => {
    const item = await release();
    await publish([entry(item)]);
    await install(item);
    await publish([{ ...withDescriptor(item, { publisherId: 7 }), ...paused }]);
    expect(await lifecycle()).toMatchObject({ refusal: { code: 'extensions.source.paused' } });
  });

  it('hold when the entry is repeated, whichever copy is paused', async () => {
    const mine = await release({}, shipped);
    const other = await release();
    await install(mine);
    for (const sources of [
      [entry(mine, [], paused), entry(mine)],
      [entry(mine), entry(mine, [], paused)],
      [entry(mine, [], paused), entry(other, [], paused)],
      [entry(other, [], paused), entry(mine, [], paused)],
    ]) {
      await publish(sources);
      expect(await lifecycle()).toMatchObject({ refusal: { code: 'extensions.source.paused' } });
    }
  });

  it('cover an unsigned copy of the same recipe, but not a recipe of the reader', async () => {
    const item = await release();
    const own = { ...item, recipe: recipe({ name: 'Mine' }) };
    expect(await installUnsigned(item)).toBe('installed');
    await publish([entry(item, [], paused)]);
    expect(await lifecycle()).toMatchObject({
      trustClass: 'unsigned',
      refusal: { code: 'extensions.source.paused' },
    });
    expect(await installUnsigned(item)).toBe('extensions.source.paused');
    expect(await installUnsigned(own)).toBe('installed');
    expect(await lifecycle()).toMatchObject({ pause: null, refusal: null });
  });

  it('stop an unsigned copy that was reviewed before the pause', async () => {
    const item = await release();
    const review = await prepareRecipeInstall({ kind: 'document', document: item.recipe }, deps());
    if (!review.ok) throw new Error(review.error.message);
    await publish([entry(item, [], paused)]);
    expect(await confirmRecipeInstall(review.value, deps())).toMatchObject({
      ok: false,
      error: { code: 'extensions.source.paused' },
    });
    expect(await listInstalledExtensions(db)).toEqual([]);
  });

  it("reach the screens with the owner's reason", async () => {
    const item = await release();
    await publish([entry(item)]);
    await install(item);
    expect(toProviderTrustSummary((await lifecycle())!)).toMatchObject({ refused: null });
    await publish([entry(item, [], paused)]);
    expect(toProviderTrustSummary((await lifecycle())!)).toMatchObject({
      refused: 'paused',
      pausedReason: text('Site is down'),
    });
    await publish([entry(item, [], { status: 'paused', pausedReason: 3 })]);
    expect(toProviderTrustSummary((await lifecycle())!)).toMatchObject({
      refused: 'paused',
      pausedReason: null,
    });
  });

  it('do not touch the same id from another publisher', async () => {
    const mine = await release({}, shipped);
    await install(mine);
    await publish([entry(await release(), [], paused)]);
    expect(await lifecycle()).toMatchObject({ pause: null, refusal: null });
  });
});

describe('web approval', () => {
  it('blames the expiry only for a release the expired catalogue listed for web', async () => {
    const item = await release({}, shipped);
    await install(item);
    const expiresAt = '2027-01-05T02:00:00Z';
    const desktopOnly = { webRefusal: { code: 'extensions.recipe.desktop_only' } };
    await publish([entry(item, [item], { status: 'withdrawn' })]);
    expect(await lifecycle()).toMatchObject(desktopOnly);
    await publish([entry(item)], { expiresAt });
    now = Date.parse(expiresAt);
    expect(await lifecycle()).toMatchObject(desktopOnly);
  });

  it('needs the signed recipe and the key binding of the approved release', async () => {
    const item = await release();
    await publish([entry(item, [item])]);
    await install(item);
    const trustState = await loadCatalogTrustState(db);
    if (!trustState.ok) throw new Error(trustState.error.message);
    const trust = await loadSourceTrust(deps(), trustState.value);
    const binding = async ({ keyRecord }: SignedTestKey) => {
      const fingerprint = await publisherKeyFingerprint(keyRecord);
      if (!fingerprint.ok) throw new Error(fingerprint.error.message);
      const { publisherId, keyId } = keyRecord;
      return { publisherId, keyId, fingerprint: fingerprint.value, digest: item.descriptor.digest };
    };
    if (!trust.ok) throw new Error(trust.error.message);
    const row = (await listInstalledExtensions(db))[0]!;
    const proof = await binding(family);
    const { recipe: _recipe, ...codeManifest } = row.manifest;
    const { signature: _signature, ...unsignedManifest } = row.manifest;
    const gateway = (manifest = row.manifest, provenance: typeof proof | undefined = proof) =>
      officialWebGateway({ ...row, manifest }, provenance, trust.value);

    expect(gateway()).toEqual({ required: true, version: '2.0.0', digest: PLAN });
    expect(officialWebGateway(row, undefined, trust.value)).toBeUndefined();
    const refused = {
      'no recipe': gateway(codeManifest),
      'no signature': gateway(unsignedManifest),
      'another id': gateway({ ...row.manifest, id: MANGADEX_MANIFEST.id }),
      'another checksum': gateway({ ...row.manifest, checksum: PLAN }),
      'another publisher': gateway({ ...row.manifest, source: MANGADEX_MANIFEST.source }),
      "another family's official key": gateway(row.manifest, await binding(shipped)),
      'a binding to another release': gateway(row.manifest, { ...proof, digest: PLAN }),
      'a key with the same ids': gateway(row.manifest, { ...proof, fingerprint: 'A'.repeat(43) }),
      'an unknown key': gateway(row.manifest, { ...proof, keyId: 'other' }),
    };
    expect(Object.entries(refused).filter(([, value]) => value !== undefined)).toEqual([]);
  });

  it('covers the current release and older ones still listed', async () => {
    const first = await release();
    const second = await release({ version: '1.1.0' });
    await publish([entry(first, [first])]);
    expect(await install(first, { policy: web })).toBe('installed');
    const approved = { required: true, version: '2.0.0', digest: PLAN };
    expect((await lifecycle())?.webGateway).toEqual(approved);

    await publish([entry(second, [second, first])]);
    expect((await lifecycle())?.webGateway).toEqual(approved);
    await publish([entry(second, [second])]);
    expect((await lifecycle())?.webGateway).toBeUndefined();
  });

  it('refuses unsigned, unlisted and unapproved recipes at install, only on web', async () => {
    const item = await release();
    const unlisted = await release({ id: 'unlisted-recipe' });
    await publish([entry(item)]);
    expect(await install(item, { policy: web })).toBe('extensions.recipe.desktop_only');
    expect(await install(unlisted, { policy: web })).toBe('extensions.recipe.desktop_only');
    const unsigned = await prepareRecipeInstall(
      { kind: 'document', document: recipe({ id: 'local-recipe' }) },
      deps({ policy: web }),
    );
    if (!unsigned.ok) throw new Error(unsigned.error.message);
    expect(await confirmRecipeInstall(unsigned.value, deps({ policy: web }))).toMatchObject({
      error: { code: 'extensions.recipe.desktop_only' },
    });
    expect(await listInstalledExtensions(db)).toEqual([]);
    expect(await install(item)).toBe('installed');
  });

  it('needs the official key even for an approved digest', async () => {
    const item = await release();
    expect(await install(item, {}, { publisherKeys: [family.keyRecord] })).toBe('installed');
    await publish([entry(item, [item])]);
    expect((await lifecycle())?.webGateway).toBeDefined();
    await publish([entry(item, [item])], { revokedKeys: [] });
    const rows = await listInstalledExtensions(db);
    const row = rows[0]!;
    await upsertInstalledExtension(db, {
      ...row,
      manifest: { ...row.manifest, source: { ...row.manifest.source, publisher: 'someone' } },
    });
    expect((await lifecycle())?.webGateway).toBeUndefined();
  });
});

it('still installs an older release that the entry approves for web', async () => {
  const older = await release();
  const current = await release({ version: '1.1.0' });
  await publish([entry(current, [current, older])]);
  expect(await install(older, { policy: web })).toBe('installed');
});

it('checks the published release in the registry install too, before and after the review', async () => {
  const listed = await release();
  const next = await release({ version: '1.1.0' });
  const prepare = (item: Release) =>
    prepareRegistryExtensionInstall(
      'https://catalog.example/index.json',
      { name: 'Edge', manifestUrl: '', descriptor: item.descriptor },
      { fetch: async () => new Response(JSON.stringify(item.recipe)) },
      desktop,
      deps(),
    );
  const refused = { ok: false, error: { code: 'extensions.source.not_published' } };
  await publish([entry(listed)]);
  expect(await prepare(next)).toMatchObject(refused);
  const prepared = await prepare(listed);
  if (!prepared.ok) throw new Error(prepared.error.message);
  await publish([entry(next)]);
  expect(await confirmExtensionInstall(prepared.value, deps())).toMatchObject(refused);
  expect(await listInstalledExtensions(db)).toEqual([]);
  await publish([entry(listed)]);
  expect(await confirmExtensionInstall(prepared.value, deps())).toMatchObject({ ok: true });
});

it('refuses a release of a listed source that the catalogue does not publish', async () => {
  const listed = await release();
  await publish([entry(listed)]);
  expect(await install(await release({ version: '1.1.0' }))).toBe(
    'extensions.source.not_published',
  );
});

describe('a hidden entry', () => {
  const unknownStatus = { status: 'withdrawn' };

  it.each<[string, (item: Release) => Promise<unknown>]>([
    ['has an unknown status', async (item) => entry(item, [], unknownStatus)],
    [
      'has a descriptor that ran out',
      async ({ recipe: document }) =>
        entry({
          recipe: document,
          descriptor: await buildSignedDescriptor(shipped, document, {
            validUntil: '2027-01-02T00:00:00Z',
          }),
        }),
    ],
    [
      'names its source only in the descriptor',
      async (item) => ({ ...entry(item), id: undefined }),
    ],
    ['has no readable publisher', async (item) => withDescriptor(item, { publisherId: 7 })],
  ])('still limits its source when it %s', async (_name, hide) => {
    const item = await release({}, shipped);
    await publish([await hide(item)]);
    expect(await install(await release({ version: '1.1.0' }, shipped))).toBe(
      'extensions.source.not_published',
    );
    expect(await install(await release({ id: 'unlisted-recipe' }, shipped))).toBe('installed');
  });

  it('refuses every release when it names none', async () => {
    const item = await release({}, shipped);
    await publish([{ ...withDescriptor(item, { digest: null }), webReleases: 'none' }]);
    expect(await install(item)).toBe('extensions.source.not_published');
  });

  it('limits a source to what every copy of a repeated entry lists', async () => {
    const first = await release({}, shipped);
    const second = await release({ version: '1.1.0' }, shipped);
    await publish([entry(first), entry(second, [first])]);
    expect(await install(second)).toBe('extensions.source.not_published');
    expect(await install(first)).toBe('installed');
  });
});

const withDescriptor = (item: Release, overrides: Json) => ({
  ...entry(item),
  descriptor: { ...item.descriptor, ...overrides },
});

const updateDeps = (policy: typeof desktop | typeof web = desktop) => ({
  db,
  policy,
  trustRoot: rootForSignedKeys([shipped]),
  catalogKeys,
  verificationNow: () => now,
});

function serve(items: Readonly<Record<string, Release>>) {
  return vi.fn<typeof globalThis.fetch>(async (input) => {
    const item = items[String(input)];
    return item === undefined
      ? new Response('', { status: 404 })
      : new Response(JSON.stringify({ descriptor: item.descriptor, recipe: item.recipe }));
  });
}

describe('updates by comparison', () => {
  async function bundled() {
    await upsertInstalledExtension(db, {
      id: toExtensionInstallId('mangadex'),
      manifest: MANGADEX_MANIFEST,
      sourceUrl: MANGADEX_MANIFEST.source.url,
      installedVersion: MANGADEX_MANIFEST.version,
      enabled: true,
      installedAt: '2026-01-01T00:00:00.000Z',
      state: 'installed',
      health: 'ok',
      warnings: [],
    });
  }

  const statuses = async (policy?: typeof desktop | typeof web) =>
    Object.fromEntries(
      (await compareInstalledWithCatalog(updateDeps(policy))).map((check) => [
        check.providerId,
        check.status,
      ]),
    );

  it('answers for every installed source without a request, and for none without a catalogue', async () => {
    const same = await release({ id: 'same-recipe' });
    const old = await release({ id: 'old-recipe' });
    const external = await createSignedTestKey('external-key', 'external');
    const foreign = await release({ id: 'foreign-recipe' }, external);
    const next = await release({ id: 'old-recipe', version: '1.1.0' });
    await bundled();
    expect(await compareInstalledWithCatalog(updateDeps())).toEqual([]);
    await publish([entry(same), entry(old)]);
    await install(same);
    await install(old);
    await install(foreign, {}, { publisherKeys: [external.keyRecord] });
    await publish([entry(same), entry(next, [old])]);

    const expected = {
      mangadex: 'up-to-date',
      'same-recipe': 'up-to-date',
      'old-recipe': 'available',
      'foreign-recipe': 'not-offered',
    };
    expect(await statuses()).toEqual(expected);
    // The new release does not run on web, so taking it would lose the source there.
    expect(await statuses(web)).toEqual({ ...expected, 'old-recipe': 'not-offered' });

    const fetch = serve({ [bundleUrl('old-recipe')]: next });
    const checks = await checkAllProviderUpdates({ ...updateDeps(), fetch });
    expect(Object.fromEntries(checks.map((c) => [c.providerId, c.status]))).toEqual(expected);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([bundleUrl('old-recipe')]);
  });

  it.each<[string, Json, Json, string]>([
    ['paused', {}, { status: 'paused', pausedReason: text('Down') }, 'not-offered'],
    ['for a newer app', { minHostVersion: '9.0.0' }, {}, 'not-offered'],
  ])('offers no release that is %s', async (_name, signed, overrides, status) => {
    const old = await release();
    await publish([entry(old)]);
    await install(old);
    await publish([entry(await release({ version: '1.1.0' }, family, signed), [], overrides)]);
    expect(await statuses()).toEqual({ [ID]: status });
  });

  it('asks before an update that adds a site, and applies the published release', async () => {
    const old = await release();
    await publish([entry(old)]);
    await install(old);
    const plain = await release({ version: '1.1.0' });
    await publish([entry(plain)]);
    expect(await compareInstalledWithCatalog(updateDeps())).toMatchObject([
      { status: 'available', remoteVersion: '1.1.0', requiresConfirmation: false },
    ]);
    const next = await release({
      version: '1.2.0',
      domains: ['api.example.com', 'cdn.example.com'],
    });
    await publish([entry(next)]);
    const reviewed = {
      status: 'available',
      currentVersion: '1.0.0',
      remoteVersion: '1.2.0',
      requiresConfirmation: true,
      reviewReasons: ['domains'],
      additions: { domains: ['cdn.example.com'], permissions: [], contentFlags: [] },
    };
    expect(await compareInstalledWithCatalog(updateDeps())).toMatchObject([reviewed]);

    const fetch = serve({ [bundleUrl(ID)]: next });
    const check = await checkProviderUpdate(ID, { ...updateDeps(), fetch });
    expect(check).toMatchObject(reviewed);
    expect(await applyProviderUpdate(ID, check.remoteManifest!, deps())).toMatchObject({
      ok: true,
    });
    expect((await listInstalledExtensions(db))[0]).toMatchObject({
      installedVersion: '1.2.0',
      manifestUrl: bundleUrl(ID),
    });
  });

  it('offers no update from another publisher that uses the same id', async () => {
    await install(await release({}, shipped));
    await publish([entry(await release({ version: '1.1.0' }))]);
    expect(await statuses()).toEqual({ [ID]: 'not-offered' });
  });

  it('asks when the family changed its key', async () => {
    const nextKey = await createSignedTestKey('family-key-2', family.publisherId);
    const old = await release();
    await publish([entry(old)]);
    await install(old);
    await publish([entry(await release({ version: '1.1.0' }, nextKey))], {
      publisherKeys: [family.keyRecord, nextKey.keyRecord],
    });
    expect(await compareInstalledWithCatalog(updateDeps())).toMatchObject([
      { requiresConfirmation: true, reviewReasons: ['publisher-key'] },
    ]);
  });

  it('refuses a download that is not the published release', async () => {
    const old = await release();
    const next = await release({ version: '1.1.0' });
    await publish([entry(old)]);
    await install(old);
    await publish([entry(next, [next, old])]);
    const ahead = await release({ version: '1.2.0' });
    for (const served of [ahead, old]) {
      const check = await checkProviderUpdate(ID, {
        ...updateDeps(),
        fetch: serve({ [bundleUrl(ID)]: served }),
      });
      expect(check).toMatchObject({ status: 'invalid', notPublished: true });
      expect(check.remoteManifest).toBeUndefined();
    }
  });
});
