import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { getAppSetting, upsertAppSetting } from '@app/db';

import {
  CATALOG_TRUST_STATE_SETTING_KEY,
  loadCatalogTrustState,
  pinCustomPublisherKey,
  saveCatalogTrustState,
} from './catalog-trust-store.js';
import { createSignedTestKey } from './__tests__/signed-fixture.js';
import { previewManualPublisherKey, trustManualPublisherKey } from './manual-publisher-key.js';
import {
  OFFICIAL_CATALOG_TRUST_ROOT,
  REFERENCE_PUBLISHER_ID,
  REFERENCE_PUBLISHER_KEY_ID,
  REFERENCE_PUBLISHER_PUBLIC_KEY,
} from './catalog-trust.js';
import {
  catalogKeyPinId,
  displayPublisherKeyFingerprint,
  publisherKeyFingerprint,
  type CatalogTrustRoot,
} from './registry-signatures.js';

const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const REFERENCE_FINGERPRINT = 'dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo';

function emptyRoot(): CatalogTrustRoot {
  return { formatVersion: 1, keys: [] };
}

describe('manual publisher key preview', () => {
  it('derives the official reference fingerprint with the shared core derivation and never writes', async () => {
    const { db } = await createSqlJsHarness();
    const preview = await previewManualPublisherKey(
      {
        publisherId: REFERENCE_PUBLISHER_ID,
        keyId: REFERENCE_PUBLISHER_KEY_ID,
        publicKey: REFERENCE_PUBLISHER_PUBLIC_KEY,
      },
      { db },
    );
    if (!preview.ok) throw new Error(preview.error.message);
    const expected = await publisherKeyFingerprint({
      algorithm: 'Ed25519',
      publisherId: REFERENCE_PUBLISHER_ID,
      keyId: REFERENCE_PUBLISHER_KEY_ID,
      publicKey: REFERENCE_PUBLISHER_PUBLIC_KEY,
    });
    if (!expected.ok) throw new Error(expected.error.message);
    expect(preview.value.fingerprint).toBe(REFERENCE_FINGERPRINT);
    expect(preview.value.fingerprint).toBe(expected.value);
    expect(preview.value.displayFingerprint).toBe(displayPublisherKeyFingerprint(expected.value));
    expect(preview.value.displayFingerprint).toBe('dBGr IDHr iRri GJrs BWMU 8Q');
    expect(preview.value.trust.status).toBe('official');
    expect(preview.value.trust.trusted).toBe(true);
    expect(preview.value.official).toBe(true);
    expect(preview.value.alreadyTrusted).toBe(true);
    expect(preview.value.recorded).toBe(true);
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });

  it('previews a custom key purely (no trust-state write) and trims only surrounding whitespace', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('manual-key', 'custom-publisher');
    const preview = await previewManualPublisherKey(
      {
        publisherId: '  custom-publisher  ',
        keyId: ' manual-key ',
        publicKey: ` ${key.keyRecord.publicKey}\n`,
      },
      { db },
    );
    if (!preview.ok) throw new Error(preview.error.message);
    expect(preview.value.input).toEqual({
      publisherId: 'custom-publisher',
      keyId: 'manual-key',
      publicKey: key.keyRecord.publicKey,
    });
    expect(preview.value.record).toEqual(key.keyRecord);
    const expected = await publisherKeyFingerprint(key.keyRecord);
    if (!expected.ok) throw new Error(expected.error.message);
    expect(preview.value.fingerprint).toBe(expected.value);
    expect(preview.value.displayFingerprint).toBe(displayPublisherKeyFingerprint(expected.value));
    expect(preview.value.trust.status).toBe('first-use');
    expect(preview.value.trust.trusted).toBe(false);
    expect(preview.value.recorded).toBe(false);
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });

  it('rejects private, PEM, unknown-field and malformed keys typed before any write', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('manual-key', 'custom-publisher');
    const badInputs: unknown[] = [
      null,
      {},
      {
        publisherId: 'custom-publisher',
        keyId: 'manual-key',
        publicKey: key.keyRecord.publicKey,
        privateKey: 'secret-material',
      },
      {
        publisherId: 'custom-publisher',
        keyId: 'manual-key',
        publicKey: key.keyRecord.publicKey,
        extra: 'unknown',
      },
      {
        publisherId: 'custom-publisher',
        keyId: 'manual-key',
        publicKey: '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEI\n-----END PRIVATE KEY-----',
      },
      {
        publisherId: '-----BEGIN PRIVATE KEY-----',
        keyId: 'manual-key',
        publicKey: key.keyRecord.publicKey,
      },
      {
        publisherId: 'custom-publisher',
        keyId: 'manual-key',
        publicKey: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----',
      },
      {
        publisherId: 'custom-publisher',
        keyId: 'manual-key',
        publicKey: key.keyRecord.publicKey.slice(0, 42),
      },
      {
        publisherId: 'custom-publisher',
        keyId: 'manual-key',
        publicKey: `${key.keyRecord.publicKey.slice(0, 42)}B`,
      },
      {
        publisherId: 'bad publisher id',
        keyId: 'manual-key',
        publicKey: key.keyRecord.publicKey,
      },
    ];
    for (const input of badInputs) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- bounded invalid-input matrix checking every typed refusal before any write.
      const result = await previewManualPublisherKey(input, { db });
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected typed refusal');
      expect(result.error.code).toBe('extensions.catalog.publisher_key_invalid');
      expect(result.error.message).not.toContain('secret-material');
      expect(result.error.message).not.toContain('MC4CAQAw');
    }
    const unknown = await previewManualPublisherKey(
      {
        publisherId: 'custom-publisher',
        keyId: 'manual-key',
        publicKey: key.keyRecord.publicKey,
        privateKey: 'secret-material',
      },
      { db },
    );
    expect(unknown.ok).toBe(false);
    if (unknown.ok) throw new Error('expected refusal');
    expect(unknown.error.details?.reason).toBe('private_key_material');
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });

  it('shows pinned-unverified and trusted statuses for existing records and rejects revoked fingerprints', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('manual-key', 'custom-publisher');
    const input = {
      publisherId: 'custom-publisher',
      keyId: 'manual-key',
      publicKey: key.keyRecord.publicKey,
    };
    const pinned = await pinCustomPublisherKey(db, {
      record: key.keyRecord,
      trustRoot: emptyRoot(),
      now: () => NOW,
    });
    if (!pinned.ok) throw new Error(pinned.error.message);
    const unverified = await previewManualPublisherKey(input, { db, trustRoot: emptyRoot() });
    if (!unverified.ok) throw new Error(unverified.error.message);
    expect(unverified.value.trust.status).toBe('pinned-unverified');
    expect(unverified.value.recorded).toBe(true);
    expect(unverified.value.alreadyTrusted).toBe(false);

    const trusted = await trustManualPublisherKey(db, {
      input,
      confirmedFingerprint: unverified.value.fingerprint,
      trustRoot: emptyRoot(),
      now: () => NOW + 1_000,
    });
    if (!trusted.ok) throw new Error(trusted.error.message);
    expect(trusted.value.status).toBe('trusted-custom');
    const after = await previewManualPublisherKey(input, { db, trustRoot: emptyRoot() });
    if (!after.ok) throw new Error(after.error.message);
    expect(after.value.trust.status).toBe('trusted-custom');
    expect(after.value.alreadyTrusted).toBe(true);
    expect(after.value.recorded).toBe(true);

    const state = await loadCatalogTrustState(db);
    if (!state.ok) throw new Error(state.error.message);
    const saved = await saveCatalogTrustState(db, {
      ...state.value,
      revokedKeyFingerprints: [after.value.fingerprint],
    });
    expect(saved.ok).toBe(true);
    const revoked = await previewManualPublisherKey(input, { db, trustRoot: emptyRoot() });
    expect(revoked.ok).toBe(false);
    if (revoked.ok) throw new Error('expected revocation refusal');
    expect(revoked.error.code).toBe('extensions.catalog.key_revoked');
  });
});

describe('manual publisher key trust confirmation', () => {
  it('requires the exact confirmed fingerprint (case and whitespace are significant) and writes nothing on mismatch', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('manual-key', 'custom-publisher');
    const input = {
      publisherId: 'custom-publisher',
      keyId: 'manual-key',
      publicKey: key.keyRecord.publicKey,
    };
    const preview = await previewManualPublisherKey(input, { db, trustRoot: emptyRoot() });
    if (!preview.ok) throw new Error(preview.error.message);
    const mismatchInputs = [
      preview.value.fingerprint.toUpperCase(),
      `${preview.value.fingerprint} `,
      ` ${preview.value.fingerprint}`,
      preview.value.fingerprint.slice(0, 42),
    ];
    for (const confirmedFingerprint of mismatchInputs) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- bounded mismatch matrix verifying the core fingerprint guard before any trust write.
      const result = await trustManualPublisherKey(db, {
        input,
        confirmedFingerprint,
        trustRoot: emptyRoot(),
        now: () => NOW,
      });
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected fingerprint mismatch');
      expect(result.error.code).toBe('extensions.catalog.key_fingerprint_mismatch');
      expect(result.error.details).toMatchObject({
        confirmedFingerprint,
        presentedFingerprint: preview.value.fingerprint,
      });
    }
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });

  it('pins a trusted public key on exact confirmation, stores no private material and is idempotent on re-entry', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('manual-key', 'custom-publisher');
    const input = {
      publisherId: 'custom-publisher',
      keyId: 'manual-key',
      publicKey: key.keyRecord.publicKey,
    };
    const preview = await previewManualPublisherKey(input, { db, trustRoot: emptyRoot() });
    if (!preview.ok) throw new Error(preview.error.message);

    const trusted = await trustManualPublisherKey(db, {
      input,
      confirmedFingerprint: preview.value.fingerprint,
      trustRoot: emptyRoot(),
      now: () => NOW,
    });
    if (!trusted.ok) throw new Error(trusted.error.message);
    expect(trusted.value).toMatchObject({
      publisherId: 'custom-publisher',
      keyId: 'manual-key',
      status: 'trusted-custom',
      trusted: true,
      fingerprint: preview.value.fingerprint,
      displayFingerprint: preview.value.displayFingerprint,
    });
    expect(trusted.value.record).toEqual(key.keyRecord);
    const stored = await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY);
    if (stored === undefined) throw new Error('expected stored trust state');
    const serialized = JSON.stringify(stored);
    expect(serialized).toContain(preview.value.fingerprint);
    expect(serialized).not.toMatch(/private|secret|signing|seed|passphrase/i);
    const state = await loadCatalogTrustState(db);
    if (!state.ok) throw new Error(state.error.message);
    expect(state.value.pinnedKeys[catalogKeyPinId('custom-publisher', 'manual-key')]?.trusted).toBe(
      true,
    );
    expect(state.value.customKeys.some((candidate) => candidate.keyId === 'manual-key')).toBe(true);

    const firstSnapshot = JSON.stringify(state.value);
    const again = await trustManualPublisherKey(db, {
      input,
      confirmedFingerprint: preview.value.fingerprint,
      trustRoot: emptyRoot(),
      now: () => NOW + 5_000,
    });
    if (!again.ok) throw new Error(again.error.message);
    expect(again.value.status).toBe('trusted-custom');
    expect(again.value.fingerprint).toBe(preview.value.fingerprint);
    const stateAfter = await loadCatalogTrustState(db);
    if (!stateAfter.ok) throw new Error(stateAfter.error.message);
    expect(JSON.stringify(stateAfter.value)).toBe(firstSnapshot);
  });

  it('refuses substitution with both fingerprints against a trusted or official key and keeps the pin intact', async () => {
    const { db } = await createSqlJsHarness();
    const original = await createSignedTestKey('manual-key', 'custom-publisher');
    const substitute = await createSignedTestKey('manual-key', 'custom-publisher');
    const originalInput = {
      publisherId: 'custom-publisher',
      keyId: 'manual-key',
      publicKey: original.keyRecord.publicKey,
    };
    const originalPreview = await previewManualPublisherKey(originalInput, {
      db,
      trustRoot: emptyRoot(),
    });
    if (!originalPreview.ok) throw new Error(originalPreview.error.message);
    const trusted = await trustManualPublisherKey(db, {
      input: originalInput,
      confirmedFingerprint: originalPreview.value.fingerprint,
      trustRoot: emptyRoot(),
      now: () => NOW,
    });
    if (!trusted.ok) throw new Error(trusted.error.message);
    const stateBefore = await loadCatalogTrustState(db);
    if (!stateBefore.ok) throw new Error(stateBefore.error.message);

    const substituteInput = {
      publisherId: 'custom-publisher',
      keyId: 'manual-key',
      publicKey: substitute.keyRecord.publicKey,
    };
    const substitutePreview = await previewManualPublisherKey(substituteInput, {
      db,
      trustRoot: emptyRoot(),
    });
    expect(substitutePreview.ok).toBe(false);
    if (substitutePreview.ok) throw new Error('expected substitution refusal');
    expect(substitutePreview.error.code).toBe('extensions.catalog.key_substitution');
    expect(substitutePreview.error.message).toMatch(
      /Possible key substitution \(man-in-the-middle\)/,
    );
    const substituteFingerprint = await publisherKeyFingerprint(substitute.keyRecord);
    if (!substituteFingerprint.ok) throw new Error(substituteFingerprint.error.message);
    expect(substitutePreview.error.details).toMatchObject({
      keyId: 'manual-key',
      publisherId: 'custom-publisher',
      pinnedFingerprint: originalPreview.value.fingerprint,
      presentedFingerprint: substituteFingerprint.value,
    });

    const substituteTrust = await trustManualPublisherKey(db, {
      input: substituteInput,
      confirmedFingerprint: substituteFingerprint.value,
      trustRoot: emptyRoot(),
      now: () => NOW + 1_000,
    });
    expect(substituteTrust.ok).toBe(false);
    if (substituteTrust.ok) throw new Error('expected substitution refusal');
    expect(substituteTrust.error.code).toBe('extensions.catalog.key_substitution');
    const stateAfter = await loadCatalogTrustState(db);
    if (!stateAfter.ok) throw new Error(stateAfter.error.message);
    expect(JSON.stringify(stateAfter.value)).toBe(JSON.stringify(stateBefore.value));

    const conflictingOfficial = await previewManualPublisherKey(
      {
        publisherId: REFERENCE_PUBLISHER_ID,
        keyId: REFERENCE_PUBLISHER_KEY_ID,
        publicKey: substitute.keyRecord.publicKey,
      },
      { db },
    );
    expect(conflictingOfficial.ok).toBe(false);
    if (conflictingOfficial.ok) throw new Error('expected official conflict');
    const conflictingFingerprint = await publisherKeyFingerprint({
      algorithm: 'Ed25519',
      publisherId: REFERENCE_PUBLISHER_ID,
      keyId: REFERENCE_PUBLISHER_KEY_ID,
      publicKey: substitute.keyRecord.publicKey,
    });
    if (!conflictingFingerprint.ok) throw new Error(conflictingFingerprint.error.message);
    expect(conflictingOfficial.error.code).toBe('extensions.catalog.key_substitution');
    expect(conflictingOfficial.error.details).toMatchObject({
      officialFingerprint: REFERENCE_FINGERPRINT,
      presentedFingerprint: conflictingFingerprint.value,
    });
  });

  it('refuses a new unrotated key id under an existing publisher as substitution', async () => {
    const { db } = await createSqlJsHarness();
    const original = await createSignedTestKey('manual-key-1', 'custom-publisher');
    const fresh = await createSignedTestKey('manual-key-2', 'custom-publisher');
    const originalInput = {
      publisherId: 'custom-publisher',
      keyId: 'manual-key-1',
      publicKey: original.keyRecord.publicKey,
    };
    const preview = await previewManualPublisherKey(originalInput, {
      db,
      trustRoot: emptyRoot(),
    });
    if (!preview.ok) throw new Error(preview.error.message);
    const trusted = await trustManualPublisherKey(db, {
      input: originalInput,
      confirmedFingerprint: preview.value.fingerprint,
      trustRoot: emptyRoot(),
      now: () => NOW,
    });
    if (!trusted.ok) throw new Error(trusted.error.message);
    const freshInput = {
      publisherId: 'custom-publisher',
      keyId: 'manual-key-2',
      publicKey: fresh.keyRecord.publicKey,
    };
    const freshPreview = await previewManualPublisherKey(freshInput, {
      db,
      trustRoot: emptyRoot(),
    });
    if (!freshPreview.ok) throw new Error(freshPreview.error.message);
    const refused = await trustManualPublisherKey(db, {
      input: freshInput,
      confirmedFingerprint: freshPreview.value.fingerprint,
      trustRoot: emptyRoot(),
      now: () => NOW + 1_000,
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error('expected substitution refusal');
    expect(refused.error.code).toBe('extensions.catalog.key_substitution');
    expect(refused.error.message).toMatch(/Possible key substitution \(man-in-the-middle\)/);
  });

  it('refuses revoked root key ids and records nothing', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('manual-key', 'custom-publisher');
    const input = {
      publisherId: 'custom-publisher',
      keyId: 'manual-key',
      publicKey: key.keyRecord.publicKey,
    };
    const preview = await previewManualPublisherKey(input, { db, trustRoot: emptyRoot() });
    if (!preview.ok) throw new Error(preview.error.message);
    const revokedRoot: CatalogTrustRoot = {
      formatVersion: 1,
      keys: [],
      revokedKeys: ['manual-key'],
    };
    const previewRevoked = await previewManualPublisherKey(input, {
      db,
      trustRoot: revokedRoot,
    });
    expect(previewRevoked.ok).toBe(false);
    if (previewRevoked.ok) throw new Error('expected revocation');
    expect(previewRevoked.error.code).toBe('extensions.catalog.key_revoked');
    const trustRevoked = await trustManualPublisherKey(db, {
      input,
      confirmedFingerprint: preview.value.fingerprint,
      trustRoot: revokedRoot,
      now: () => NOW,
    });
    expect(trustRevoked.ok).toBe(false);
    if (trustRevoked.ok) throw new Error('expected revocation');
    expect(trustRevoked.error.code).toBe('extensions.catalog.key_revoked');
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });

  it('treats an official-root key confirm as a no-op without writing trust state', async () => {
    const { db } = await createSqlJsHarness();
    const input = {
      publisherId: REFERENCE_PUBLISHER_ID,
      keyId: REFERENCE_PUBLISHER_KEY_ID,
      publicKey: REFERENCE_PUBLISHER_PUBLIC_KEY,
    };
    const trusted = await trustManualPublisherKey(db, {
      input,
      confirmedFingerprint: REFERENCE_FINGERPRINT,
      now: () => NOW,
    });
    if (!trusted.ok) throw new Error(trusted.error.message);
    expect(trusted.value.status).toBe('official');
    expect(trusted.value.fingerprint).toBe(REFERENCE_FINGERPRINT);
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });

  it('rejects private-shaped input on trust too and never persists it', async () => {
    const { db } = await createSqlJsHarness();
    const result = await trustManualPublisherKey(db, {
      input: {
        publisherId: 'custom-publisher',
        keyId: 'manual-key',
        publicKey: '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEI\n-----END PRIVATE KEY-----',
      },
      confirmedFingerprint: REFERENCE_FINGERPRINT,
      now: () => NOW,
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected refusal');
    expect(result.error.code).toBe('extensions.catalog.publisher_key_invalid');
    expect(result.error.details?.reason).toBe('private_key_material');
    expect(await getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY)).toBeUndefined();
  });
});

describe('manual key trust state classification', () => {
  it('stores manual trust in the same unmarked device-only setting and rejects tampered state closed', async () => {
    expect(OFFICIAL_CATALOG_TRUST_ROOT.keys[0]?.keyId).toBe(REFERENCE_PUBLISHER_KEY_ID);
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('manual-key', 'custom-publisher');
    const input = {
      publisherId: 'custom-publisher',
      keyId: 'manual-key',
      publicKey: key.keyRecord.publicKey,
    };
    const preview = await previewManualPublisherKey(input, { db, trustRoot: emptyRoot() });
    if (!preview.ok) throw new Error(preview.error.message);
    const trusted = await trustManualPublisherKey(db, {
      input,
      confirmedFingerprint: preview.value.fingerprint,
      trustRoot: emptyRoot(),
      now: () => NOW,
    });
    if (!trusted.ok) throw new Error(trusted.error.message);
    await upsertAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY, { tampered: true });
    const tampered = await previewManualPublisherKey(input, { db, trustRoot: emptyRoot() });
    expect(tampered.ok).toBe(false);
    if (tampered.ok) throw new Error('expected tamper refusal');
    expect(tampered.error.code).toBe('extensions.catalog.trust_state_invalid');
  });
});
