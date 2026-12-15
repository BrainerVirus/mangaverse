import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import {
  deleteAppSetting,
  getAppSetting,
  listExtensionRegistries,
  listInstalledExtensions,
  upsertAppSetting,
} from '@app/db';
import { appSettingSyncPolicy, checkPulledAppSettingField } from '@app/shared';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';

import {
  buildSignedDescriptor,
  createSignedTestKey,
  recipeEdgeDocument,
  type SignedTestKey,
} from './__tests__/signed-fixture.js';
import {
  CATALOG_TRUST_STATE_SETTING_KEY,
  loadCatalogTrustState,
  pinCustomPublisherKey,
  trustCustomPublisherKey,
} from './catalog-trust-store.js';
import { confirmRecipeInstall, prepareRecipeInstall } from './recipe-install.js';
import {
  importExtensionRegistry,
  parseExtensionRegistryDocument,
  verifyExtensionImportPreview,
} from './registry-import.js';
import {
  catalogKeyPinId,
  displayPublisherKeyFingerprint,
  keyRotationSigningBytes,
  publisherKeyFingerprint,
  publisherKeyFingerprintText,
  emptyCatalogTrustState,
  verifySignedRecipeDescriptor,
  type CatalogTrustRoot,
  type CatalogTrustState,
  type PublisherKeyRecord,
} from './registry-signatures.js';

const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const DESKTOP = { runtime: 'desktop' as const, appVersion: '0.0.3' };
const REGISTRY_URL = 'https://custom.example/registry.json';

function recipe(): Recipe {
  const parsed = validateRecipeDocument(recipeEdgeDocument());
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

function emptyRoot(): CatalogTrustRoot {
  return { formatVersion: 1, keys: [] };
}

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

async function rotatedRecordFor(
  previous: SignedTestKey,
  next: SignedTestKey,
): Promise<PublisherKeyRecord> {
  const statement = {
    formatVersion: 1 as const,
    descriptorType: 'key-rotation' as const,
    publisherId: prevPublisher(previous),
    previousKeyId: previous.keyId,
    nextKeyId: next.keyId,
    nextPublicKey: next.keyRecord.publicKey,
  };
  const signature = await crypto.subtle.sign(
    { name: 'Ed25519' },
    previous.privateKey,
    keyRotationSigningBytes(statement) as unknown as BufferSource,
  );
  return {
    ...next.keyRecord,
    rotatedFrom: { keyId: previous.keyId, signature: toBase64Url(new Uint8Array(signature)) },
  };
}

function prevPublisher(key: SignedTestKey): string {
  return key.publisherId;
}

function descriptorFor(
  key: SignedTestKey,
  recipeValue: Recipe,
  options: { keyId?: string; revision?: number } = {},
) {
  return buildSignedDescriptor(key, recipeValue, {
    ...(options.keyId !== undefined ? { keyId: options.keyId } : {}),
    ...(options.revision !== undefined ? { revision: options.revision } : {}),
  });
}

describe('publisher key fingerprint', () => {
  it('matches the pinned golden vector and independent SHA-256 computation', async () => {
    const record = {
      publisherId: 'mangaverse',
      keyId: 'mangaverse-slice13-reference',
      algorithm: 'Ed25519' as const,
      publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
    };
    const canonical =
      'mangaverse.publisher-key.v1\n' +
      '{"algorithm":"Ed25519","keyId":"mangaverse-slice13-reference","publicKey":"wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k","publisherId":"mangaverse"}';
    expect(publisherKeyFingerprintText(record)).toBe(canonical);
    const independent = createHash('sha256').update(canonical).digest('base64url');
    expect(independent).toBe('dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo');
    expect(await publisherKeyFingerprint(record)).toEqual({
      ok: true,
      value: 'dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo',
    });
    expect(displayPublisherKeyFingerprint('dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo')).toBe(
      'dBGr IDHr iRri GJrs BWMU 8Q',
    );
    // The display form is the first 16 bytes (128 bits) in 4-character groups.
    expect(
      displayPublisherKeyFingerprint('dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo'),
    ).toHaveLength(27);
    expect(await publisherKeyFingerprint(record, null)).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.crypto_unsupported' },
    });
  });
});

describe('custom registry TOFU lifecycle', () => {
  it('records an unverified first-use pin on first import, then proceeds silently on the same fingerprint', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('custom-key-1', 'custom-publisher');
    const recipeValue = recipe();
    const descriptor = await descriptorFor(key, recipeValue);
    const document = {
      name: 'Custom registry',
      registryUrl: REGISTRY_URL,
      publisherKeys: [key.keyRecord],
      entries: [{ name: 'Edge Recipe', descriptor }],
    };

    const parsed = parseExtensionRegistryDocument(document);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(parsed.value.publisherKeys).toEqual([key.keyRecord]);
    expect(parsed.value.entries[0]?.publisherKeys).toEqual([key.keyRecord]);
    expect(await loadCatalogTrustState(db)).toMatchObject({
      ok: true,
      value: emptyCatalogTrustState(),
    });

    // Preview verification is pure: it computes first-use trust info but writes nothing.
    const preview = await verifyExtensionImportPreview(
      {
        kind: 'registry',
        registries: [parsed.value.registry],
        entries: parsed.value.entries,
        providers: [],
        warnings: parsed.value.warnings,
        ...(parsed.value.publisherKeys !== undefined
          ? { publisherKeys: parsed.value.publisherKeys }
          : {}),
      },
      { now: () => NOW },
    );
    if (!preview.ok) throw new Error(preview.error.message);
    const previewTrust = preview.value.entries[0]?.verification?.keyTrust;
    if (previewTrust === undefined) throw new Error('missing preview key trust');
    expect(previewTrust).toMatchObject({
      publisherId: 'custom-publisher',
      keyId: 'custom-key-1',
      status: 'first-use',
      trusted: false,
    });
    expect(previewTrust.displayFingerprint).toMatch(
      /^[A-Za-z0-9_-]{4}( [A-Za-z0-9_-]{4}){4} [A-Za-z0-9_-]{2}$/,
    );
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();

    const imported = await importExtensionRegistry({ document }, { db }, { now: () => NOW });
    if (!imported.ok) throw new Error(imported.error.message);
    expect(imported.value.entries[0]?.verification?.keyTrust).toMatchObject({
      status: 'first-use',
      trusted: false,
      fingerprint: previewTrust.fingerprint,
    });
    expect(await listExtensionRegistries(db)).toHaveLength(1);
    expect(await listInstalledExtensions(db)).toEqual([]);

    const state = await loadCatalogTrustState(db);
    if (!state.ok) throw new Error('missing trust state');
    const pinId = catalogKeyPinId('custom-publisher', 'custom-key-1');
    const pin = state.value.pinnedKeys[pinId];
    expect(pin).toMatchObject({
      publisherId: 'custom-publisher',
      keyId: 'custom-key-1',
      fingerprint: previewTrust.fingerprint,
      trusted: false,
    });
    expect(state.value.customKeys).toEqual([]);
    expect(JSON.stringify(state.value)).not.toMatch(/private|secret|seed/i);

    // Same fingerprint on a later import: silent proceed, no new prompt, pin unchanged.
    const second = await importExtensionRegistry({ document }, { db }, { now: () => NOW + 1_000 });
    if (!second.ok) throw new Error(second.error.message);
    expect(second.value.entries[0]?.verification?.keyTrust).toMatchObject({
      status: 'pinned-unverified',
      trusted: false,
      fingerprint: previewTrust.fingerprint,
    });
    const afterSecond = await loadCatalogTrustState(db);
    expect(afterSecond.ok && afterSecond.value.pinnedKeys[pinId]).toEqual(pin);
  });

  it('requires an explicit out-of-band trust confirmation separate from install and import', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('oob-key', 'oob-publisher');
    const recipeValue = recipe();
    const descriptor = await descriptorFor(key, recipeValue);
    const document = {
      name: 'OOB registry',
      registryUrl: REGISTRY_URL,
      publisherKeys: [key.keyRecord],
      entries: [{ name: 'Edge Recipe', descriptor }],
    };
    const imported = await importExtensionRegistry({ document }, { db }, { now: () => NOW });
    if (!imported.ok) throw new Error(imported.error.message);
    const trust = imported.value.entries[0]?.verification?.keyTrust;
    if (trust === undefined) throw new Error('missing key trust');

    // Importing a registry trusts nothing and installs no provider.
    expect(await listInstalledExtensions(db)).toEqual([]);
    const before = await loadCatalogTrustState(db);
    expect(
      before.ok && before.value.pinnedKeys[catalogKeyPinId('oob-publisher', 'oob-key')]?.trusted,
    ).toBe(false);

    // Wrong confirmed fingerprint refuses without writing trust.
    const wrongFingerprint = `${'A'.repeat(43)}`;
    const rejected = await trustCustomPublisherKey(db, {
      key: { ...trust, fingerprint: wrongFingerprint },
      now: () => NOW + 5_000,
    });
    await assertError(rejected, 'extensions.catalog.key_fingerprint_mismatch');

    const trusted = await trustCustomPublisherKey(db, { key: trust, now: () => NOW + 5_000 });
    if (!trusted.ok) throw new Error(trusted.error.message);
    expect(trusted.value).toMatchObject({
      status: 'trusted-custom',
      trusted: true,
      verifiedAt: new Date(NOW + 5_000).toISOString(),
    });
    // Trusting the key installs nothing.
    expect(await listInstalledExtensions(db)).toEqual([]);
    const after = await loadCatalogTrustState(db);
    if (!after.ok) throw new Error('missing trust state');
    expect(after.value.customKeys).toEqual([key.keyRecord]);
    expect(after.value.pinnedKeys[catalogKeyPinId('oob-publisher', 'oob-key')]).toMatchObject({
      trusted: true,
      verifiedAt: new Date(NOW + 5_000).toISOString(),
    });

    // A re-import now reports the trusted custom key without another prompt.
    const reimported = await importExtensionRegistry(
      { document },
      { db },
      { now: () => NOW + 6_000 },
    );
    if (!reimported.ok) throw new Error(reimported.error.message);
    expect(reimported.value.entries[0]?.verification?.keyTrust).toMatchObject({
      status: 'trusted-custom',
      trusted: true,
    });
  });

  it('keeps the official root pre-trusted and never TOFU-prompts or records it', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('official-key', 'mangaverse');
    const trustRoot: CatalogTrustRoot = {
      formatVersion: 1,
      keys: [key.keyRecord],
    };
    const recipeValue = recipe();
    const descriptor = await descriptorFor(key, recipeValue);
    const verified = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot,
      nowMs: NOW,
    });
    if (!verified.ok) throw new Error(verified.error.message);
    expect(verified.value.keyTrust).toMatchObject({
      publisherId: 'mangaverse',
      keyId: 'official-key',
      status: 'official',
      trusted: true,
    });
    expect(verified.value.requiresKeyTrustPrompt).toBe(false);
    expect(verified.value.trustState.pinnedKeys).toEqual({});

    const trustResult = await trustCustomPublisherKey(db, {
      key: verified.value.keyTrust,
      trustRoot,
      now: () => NOW,
    });
    if (!trustResult.ok) throw new Error(trustResult.error.message);
    expect(trustResult.value.status).toBe('official');
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });

  it('records first-use only for signed custom envelopes and never for unsigned manual recipes', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('envelope-key', 'envelope-publisher');
    const recipeValue = recipe();
    const descriptor = await descriptorFor(key, recipeValue);
    const envelope = {
      descriptor,
      recipe: recipeEdgeDocument(),
      publisherKeys: [key.keyRecord],
    };
    const prepared = await prepareRecipeInstall(
      { kind: 'document', document: envelope },
      { db, policy: DESKTOP, now: () => NOW },
    );
    if (!prepared.ok) throw new Error(prepared.error.message);
    if (prepared.value.authenticity.status !== 'verified') throw new Error('expected verified');
    expect(prepared.value.authenticity.keyTrust).toMatchObject({
      status: 'first-use',
      trusted: false,
    });
    const stored = await loadCatalogTrustState(db);
    expect(
      stored.ok && stored.value.pinnedKeys[catalogKeyPinId('envelope-publisher', 'envelope-key')],
    ).toBeDefined();
    expect(
      await confirmRecipeInstall(prepared.value, {
        db,
        policy: DESKTOP,
        now: () => NOW,
      }),
    ).toEqual({ ok: true, value: undefined });
    expect(await listInstalledExtensions(db)).toHaveLength(1);

    const manualHarness = await createSqlJsHarness();
    const manual = await prepareRecipeInstall(
      { kind: 'document', document: recipeEdgeDocument() },
      { db: manualHarness.db, policy: DESKTOP, now: () => NOW },
    );
    if (!manual.ok) throw new Error(manual.error.message);
    expect(manual.value.authenticity).toEqual({
      status: 'unverified',
      reason: 'unsigned-manual',
    });
    expect(await getAppSetting(manualHarness.db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
    expect(
      await confirmRecipeInstall(manual.value, {
        db: manualHarness.db,
        policy: DESKTOP,
        now: () => NOW,
      }),
    ).toEqual({ ok: true, value: undefined });
    expect(await getAppSetting(manualHarness.db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });

  it('rejects a presented key with private material in registry and envelope documents', async () => {
    const key = await createSignedTestKey('private-check', 'pub');
    const recipeValue = recipe();
    const descriptor = await descriptorFor(key, recipeValue);
    const withPrivate = { ...key.keyRecord, privateKey: 'AAAA' };
    const registry = parseExtensionRegistryDocument({
      name: 'Bad',
      registryUrl: REGISTRY_URL,
      publisherKeys: [withPrivate],
      entries: [{ name: 'Edge Recipe', descriptor }],
    });
    expect(registry.ok).toBe(false);
    await assertError(registry, 'extensions.catalog.publisher_key_invalid');
    const { db } = await createSqlJsHarness();
    const prepared = await prepareRecipeInstall(
      {
        kind: 'document',
        document: {
          descriptor,
          recipe: recipeEdgeDocument(),
          publisherKeys: [withPrivate],
        },
      },
      { db, policy: DESKTOP, now: () => NOW },
    );
    expect(prepared.ok).toBe(false);
    await assertError(prepared, 'extensions.catalog.publisher_key_invalid');
  });
});

describe('custom key substitution, rotation and revocation', () => {
  async function trustedCustomKey(
    db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
    key: SignedTestKey,
    now = NOW,
  ): Promise<CatalogTrustState> {
    const pinned = await pinCustomPublisherKey(db, {
      record: key.keyRecord,
      trustRoot: emptyRoot(),
      now: () => now,
    });
    if (!pinned.ok) throw new Error(pinned.error.message);
    expect(pinned.value.status).toBe('first-use');
    const trusted = await trustCustomPublisherKey(db, {
      key: pinned.value,
      trustRoot: emptyRoot(),
      now: () => now,
    });
    if (!trusted.ok) throw new Error(trusted.error.message);
    const state = await loadCatalogTrustState(db);
    if (!state.ok) throw new Error('missing trust state');
    return state.value;
  }

  it('refuses a same publisher/key substitution with a typed MITM warning and never silently accepts it', async () => {
    const { db } = await createSqlJsHarness();
    const original = await createSignedTestKey('shared-key-id', 'publisher-x');
    const state = await trustedCustomKey(db, original);

    const substitute = await createSignedTestKey('shared-key-id', 'publisher-x');
    const recipeValue = recipe();
    const descriptor = await descriptorFor(substitute, recipeValue, { revision: 2 });
    const result = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: state,
      presentedKeys: [substitute.keyRecord],
      nowMs: NOW,
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected substitution refusal');
    expect(result.error.code).toBe('extensions.catalog.key_substitution');
    expect(result.error.message).toMatch(/Possible key substitution \(man-in-the-middle\)/);
    expect(result.error.details).toMatchObject({
      publisherId: 'publisher-x',
      keyId: 'shared-key-id',
    });
    expect(result.error.details?.pinnedFingerprint).not.toBe(
      result.error.details?.presentedFingerprint,
    );

    // The pinned fingerprint stays intact and the same one keeps working silently.
    const unchanged = await loadCatalogTrustState(db);
    expect(
      unchanged.ok &&
        unchanged.value.pinnedKeys[catalogKeyPinId('publisher-x', 'shared-key-id')]?.fingerprint,
    ).toBe(state.pinnedKeys[catalogKeyPinId('publisher-x', 'shared-key-id')]?.fingerprint);
    const originalDescriptor = await descriptorFor(original, recipeValue, { revision: 3 });
    const accepted = await verifySignedRecipeDescriptor(originalDescriptor, {
      trustRoot: emptyRoot(),
      trustState: unchanged.ok ? unchanged.value : state,
      nowMs: NOW,
    });
    expect(accepted.ok).toBe(true);
  });

  it('refuses an unrotated new key id under an existing publisher as possible substitution', async () => {
    const { db } = await createSqlJsHarness();
    const original = await createSignedTestKey('old-key', 'publisher-x');
    const state = await trustedCustomKey(db, original);
    const fresh = await createSignedTestKey('new-key', 'publisher-x');
    const descriptor = await descriptorFor(fresh, recipe(), { revision: 2 });
    const result = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: state,
      presentedKeys: [fresh.keyRecord],
      nowMs: NOW,
    });
    expect(result.ok).toBe(false);
    await assertError(result, 'extensions.catalog.key_substitution');
  });

  it('accepts a signed rotation chain from a trusted key without a second OOB prompt, and inherits unverified pins honestly', async () => {
    const { db } = await createSqlJsHarness();
    const oldKey = await createSignedTestKey('old-key', 'publisher-x');
    const newKey = await createSignedTestKey('new-key', 'publisher-x');
    const rotatedRecord = await rotatedRecordFor(oldKey, newKey);
    const descriptor = await descriptorFor(newKey, recipe(), { keyId: newKey.keyId });

    const trustedState = await trustedCustomKey(db, oldKey);
    const verified = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: trustedState,
      presentedKeys: [rotatedRecord],
      nowMs: NOW,
    });
    if (!verified.ok) throw new Error(verified.error.message);
    const newFingerprint = await publisherKeyFingerprint(rotatedRecord);
    if (!newFingerprint.ok) throw new Error(newFingerprint.error.message);
    expect(verified.value.keyTrust).toMatchObject({
      publisherId: 'publisher-x',
      keyId: 'new-key',
      status: 'trusted-custom',
      trusted: true,
      fingerprint: newFingerprint.value,
      rotatedFromKeyId: 'old-key',
    });
    expect(verified.value.requiresKeyTrustPrompt).toBe(false);
    const newPin = verified.value.trustState.pinnedKeys[catalogKeyPinId('publisher-x', 'new-key')];
    expect(newPin).toMatchObject({
      trusted: true,
      rotatedFromKeyId: 'old-key',
      fingerprint: newFingerprint.value,
    });
    expect(
      verified.value.trustState.customKeys.some((candidate) => candidate.keyId === 'new-key'),
    ).toBe(true);
    // The rotated-to fingerprint was recorded through the chain; subsequent use is silent.
    const savedState = verified.value.trustState;
    const again = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: savedState,
      nowMs: NOW + 1_000,
    });
    if (!again.ok) throw new Error(again.error.message);
    expect(again.value.keyTrust).toMatchObject({
      status: 'trusted-custom',
      fingerprint: newFingerprint.value,
    });
    expect(again.value.requiresKeyTrustPrompt).toBe(false);

    // A rotated key from an unverified pin stays unverified and does not prompt as trusted.
    const { db: unverifiedDb } = await createSqlJsHarness();
    const pinned = await pinCustomPublisherKey(unverifiedDb, {
      record: oldKey.keyRecord,
      trustRoot: emptyRoot(),
      now: () => NOW,
    });
    if (!pinned.ok) throw new Error(pinned.error.message);
    const unverifiedState = await loadCatalogTrustState(unverifiedDb);
    if (!unverifiedState.ok) throw new Error('missing state');
    const rotatedUnverified = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: unverifiedState.value,
      presentedKeys: [rotatedRecord],
      nowMs: NOW,
    });
    if (!rotatedUnverified.ok) throw new Error(rotatedUnverified.error.message);
    expect(rotatedUnverified.value.keyTrust).toMatchObject({
      status: 'pinned-unverified',
      trusted: false,
      rotatedFromKeyId: 'old-key',
    });
    expect(rotatedUnverified.value.requiresKeyTrustPrompt).toBe(false);
    expect(rotatedUnverified.value.trustState.customKeys).toEqual([]);
  });

  it('refuses a forged rotation chain typed', async () => {
    const { db } = await createSqlJsHarness();
    const oldKey = await createSignedTestKey('old-key', 'publisher-x');
    const newKey = await createSignedTestKey('new-key', 'publisher-x');
    const forged = await createSignedTestKey('forged-key', 'publisher-x');
    const valid = await rotatedRecordFor(oldKey, newKey);
    const statement = {
      formatVersion: 1 as const,
      descriptorType: 'key-rotation' as const,
      publisherId: 'publisher-x',
      previousKeyId: 'old-key',
      nextKeyId: 'new-key',
      nextPublicKey: newKey.keyRecord.publicKey,
    };
    const forgedSignature = await crypto.subtle.sign(
      { name: 'Ed25519' },
      forged.privateKey,
      keyRotationSigningBytes(statement) as unknown as BufferSource,
    );
    const state = await trustedCustomKey(db, oldKey);
    const descriptor = await descriptorFor(newKey, recipe(), { keyId: newKey.keyId });
    const result = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: state,
      presentedKeys: [
        {
          ...valid,
          rotatedFrom: {
            keyId: 'old-key',
            signature: toBase64Url(new Uint8Array(forgedSignature)),
          },
        },
      ],
      nowMs: NOW,
    });
    expect(result.ok).toBe(false);
    await assertError(result, 'extensions.catalog.key_rotation_invalid');
  });

  it('lets revoked keys and revoked fingerprints win over a TOFU-trusted pin', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('revoked-key', 'publisher-x');
    const state = await trustedCustomKey(db, key);
    const descriptor = await descriptorFor(key, recipe());
    const byKeyId = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: { ...state, revokedKeyIds: ['revoked-key'] },
      nowMs: NOW,
    });
    expect(byKeyId.ok).toBe(false);
    await assertError(byKeyId, 'extensions.catalog.key_revoked');
    const fingerprint =
      state.pinnedKeys[catalogKeyPinId('publisher-x', 'revoked-key')]!.fingerprint;
    const byFingerprint = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: { ...state, revokedKeyFingerprints: [fingerprint] },
      nowMs: NOW,
    });
    expect(byFingerprint.ok).toBe(false);
    await assertError(byFingerprint, 'extensions.catalog.key_revoked');
    const byRoot = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: { formatVersion: 1, keys: [], revokedKeys: ['revoked-key'] },
      trustState: state,
      nowMs: NOW,
    });
    expect(byRoot.ok).toBe(false);
    await assertError(byRoot, 'extensions.catalog.key_revoked');
    const revokedRecord: PublisherKeyRecord = { ...key.keyRecord, status: 'revoked' };
    const pinResult = await pinCustomPublisherKey(db, {
      record: revokedRecord,
      trustRoot: emptyRoot(),
      now: () => NOW,
    });
    expect(pinResult.ok).toBe(false);
    await assertError(pinResult, 'extensions.catalog.key_revoked');
  });

  it('honours trust-state deletion as fresh TOFU and refuses tampered trust state closed', async () => {
    const { db } = await createSqlJsHarness();
    const first = await createSignedTestKey('first-key', 'publisher-x');
    const state = await trustedCustomKey(db, first);
    const replacement = await createSignedTestKey('first-key', 'publisher-x');
    const descriptor = await descriptorFor(replacement, recipe(), { revision: 2 });

    const tampered: CatalogTrustState = {
      ...state,
      pinnedKeys: {
        ...state.pinnedKeys,
        [catalogKeyPinId('publisher-x', 'first-key')]: {
          ...state.pinnedKeys[catalogKeyPinId('publisher-x', 'first-key')]!,
          fingerprint: 'B'.repeat(43),
        },
      },
    };
    const tamperedResult = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: tampered,
      presentedKeys: [replacement.keyRecord],
      nowMs: NOW,
    });
    await assertError(tamperedResult, 'extensions.catalog.trust_state_invalid');

    // Deleting the device trust state loses the old pin; the next encounter is a fresh TOFU pin.
    await deleteAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY);
    const fresh = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      presentedKeys: [replacement.keyRecord],
      nowMs: NOW,
    });
    if (!fresh.ok) throw new Error(fresh.error.message);
    expect(fresh.value.keyTrust.status).toBe('first-use');
    expect(fresh.value.keyTrust.publisherId).toBe('publisher-x');
    expect(fresh.value.keyTrust.keyId).toBe('first-key');
    expect(
      fresh.value.trustState.pinnedKeys[catalogKeyPinId('publisher-x', 'first-key')],
    ).toMatchObject({
      trusted: false,
      record: { publicKey: replacement.keyRecord.publicKey },
    });

    // Restoring a malformed state fails closed instead of silently trusting.
    await upsertAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY, {
      ...emptyCatalogTrustState(),
      formatVersion: 2,
    });
    const malformed = await loadCatalogTrustState(db);
    await assertError(malformed, 'extensions.catalog.trust_state_invalid');
    const malformedVerification = await verifySignedRecipeDescriptor(descriptor, {
      trustRoot: emptyRoot(),
      trustState: { ...emptyCatalogTrustState(), formatVersion: 2 } as never,
      presentedKeys: [replacement.keyRecord],
      nowMs: NOW,
    });
    await assertError(malformedVerification, 'extensions.catalog.trust_state_invalid');
  });
});

describe('TOFU trust state sync classification', () => {
  it('keeps extensions.catalog.trust-state device-only and never applies it from sync', () => {
    expect(CATALOG_TRUST_STATE_SETTING_KEY).toBe('extensions.catalog.trust-state');
    expect(appSettingSyncPolicy(CATALOG_TRUST_STATE_SETTING_KEY)).toBe('device');
    expect(
      checkPulledAppSettingField(CATALOG_TRUST_STATE_SETTING_KEY, {
        pinnedKeys: {},
      }),
    ).toEqual({ ok: false });
    expect(checkPulledAppSettingField('extensions.catalog.trust-state', null)).toEqual({
      ok: false,
    });
  });
});

async function assertError(
  result: { readonly ok: boolean; readonly error?: { code: string } },
  code: string,
) {
  expect(result.ok).toBe(false);
  expect((result as { readonly error?: { code: string } }).error?.code).toBe(code);
}
