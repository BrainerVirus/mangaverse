import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { getAppSetting, listInstalledExtensions, upsertInstalledExtension } from '@app/db';
import {
  appSettingSyncPolicy,
  toExtensionInstallId,
  type ExtensionInstallMetadata,
} from '@app/shared';
import { recipeDocumentDigest, validateRecipeDocument, type Recipe } from '@app/extensions-sdk';
import { MANGADEX_MANIFEST } from '../mangadex/manifest.js';

import {
  buildSignedDescriptor,
  createSignedTestKey,
  recipeEdgeDocument,
  rootForSignedKeys,
  type SignedTestKey,
} from './__tests__/signed-fixture.js';
import {
  loadCatalogTrustState,
  saveCatalogTrustState,
  trustCustomPublisherKey,
} from './catalog-trust-store.js';
import {
  INSTALL_LIFECYCLE_SETTING_KEY,
  checkReinstallReview,
  classifyInstall,
  declineUnverifiedInstall,
  emptyInstallLifecycleState,
  holdUnverifiedInstall,
  loadInstallLifecycles,
  type InstallLifecycleState,
} from './install-lifecycle.js';
import {
  disableInstalledProvider,
  enableInstalledProvider,
  uninstallInstalledProvider,
} from './providers-ops.js';
import { confirmRecipeInstall, prepareRecipeInstall } from './recipe-install.js';
import { recipeToManifest } from './recipe-manifest.js';
import {
  emptyCatalogTrustState,
  type CatalogTrustRoot,
  type CatalogTrustState,
} from './registry-signatures.js';

const policy = { runtime: 'desktop' as const, appVersion: '0.0.3' };
const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const EMPTY_ROOT: CatalogTrustRoot = { formatVersion: 1, keys: [] };

function recipe(overrides: Record<string, unknown> = {}): Recipe {
  const parsed = validateRecipeDocument(recipeEdgeDocument(overrides));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

async function row(
  doc: Recipe,
  signed?: { readonly publisher: string; readonly signature: string },
): Promise<ExtensionInstallMetadata> {
  const checksum = await recipeDocumentDigest(doc);
  return {
    id: toExtensionInstallId(doc.id),
    manifest: recipeToManifest(doc, {
      checksum,
      ...(signed !== undefined ? signed : {}),
    }),
    sourceUrl: doc.source,
    checksum,
    installedVersion: doc.version,
    enabled: true,
    installedAt: '2026-01-01T00:00:00.000Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  };
}

function bundledRow(): ExtensionInstallMetadata {
  return {
    id: toExtensionInstallId('mangadex'),
    manifest: MANGADEX_MANIFEST,
    sourceUrl: MANGADEX_MANIFEST.source.url,
    installedVersion: MANGADEX_MANIFEST.version,
    enabled: true,
    installedAt: '2026-01-01T00:00:00.000Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  };
}

function lifecycleWith(partial: Partial<InstallLifecycleState> = {}): InstallLifecycleState {
  return { ...emptyInstallLifecycleState(), ...partial };
}

const PROVENANCE = (digest: string, keyId = 'edge-key-2026') => ({
  publisherId: 'edge-publisher',
  keyId,
  fingerprint: 'A'.repeat(43),
  digest,
  verifiedAt: '2026-02-01T00:00:00.000Z',
});

function trustedRoot(keyId = 'edge-key-2026'): CatalogTrustRoot {
  return {
    formatVersion: 1,
    keys: [
      {
        keyId,
        publisherId: 'edge-publisher',
        algorithm: 'Ed25519',
        publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
        status: 'active',
      },
    ],
  };
}

describe('install trust classification matrix', () => {
  const signedMark = { publisher: 'edge-publisher', signature: 'sig' };

  it('classifies each install shape; revocation wins and the bundled provider is never legacy', async () => {
    const unsigned = await row(recipe());
    const signed = await row(recipe({ id: 'signed-recipe' }), signedMark);
    const digest = signed.checksum!;
    const trust = emptyCatalogTrustState();
    const cases: [
      string,
      ExtensionInstallMetadata,
      Parameters<typeof classifyInstall>[1],
      string,
    ][] = [
      [
        'unsigned manual / pre-S13',
        unsigned,
        { trustState: trust, lifecycle: lifecycleWith(), trustRoot: EMPTY_ROOT },
        'unsigned',
      ],
      [
        'signed, official key provenance',
        signed,
        {
          trustState: trust,
          trustRoot: trustedRoot(),
          lifecycle: lifecycleWith({ provenance: { 'signed-recipe': PROVENANCE(digest) } }),
        },
        'signed-trusted',
      ],
      [
        'signed, first-use key provenance',
        signed,
        {
          trustState: trust,
          trustRoot: EMPTY_ROOT,
          lifecycle: lifecycleWith({ provenance: { 'signed-recipe': PROVENANCE(digest) } }),
        },
        'signed-unverified',
      ],
      [
        'signed, no recorded key binding',
        signed,
        { trustState: trust, trustRoot: trustedRoot(), lifecycle: lifecycleWith() },
        'signed-unverified',
      ],
      [
        'signed, provenance for an older digest',
        signed,
        {
          trustState: trust,
          trustRoot: trustedRoot(),
          lifecycle: lifecycleWith({ provenance: { 'signed-recipe': PROVENANCE('old-digest') } }),
        },
        'signed-unverified',
      ],
      [
        'signed, revoked key',
        signed,
        {
          trustState: { ...trust, revokedKeyIds: ['edge-key-2026'] },
          trustRoot: trustedRoot(),
          lifecycle: lifecycleWith({ provenance: { 'signed-recipe': PROVENANCE(digest) } }),
        },
        'revoked',
      ],
      [
        'signed, revoked fingerprint',
        signed,
        {
          trustState: { ...trust, revokedKeyFingerprints: ['A'.repeat(43)] },
          trustRoot: trustedRoot(),
          lifecycle: lifecycleWith({ provenance: { 'signed-recipe': PROVENANCE(digest) } }),
        },
        'revoked',
      ],
      [
        'unsigned, revoked digest (root list)',
        unsigned,
        {
          trustState: trust,
          trustRoot: { ...EMPTY_ROOT, revokedDigests: [unsigned.checksum!] },
          lifecycle: lifecycleWith(),
        },
        'revoked',
      ],
      [
        'official bundled code provider',
        bundledRow(),
        { trustState: trust, lifecycle: lifecycleWith() },
        'official-bundled',
      ],
      [
        'non-bundled code manifest',
        {
          ...bundledRow(),
          id: toExtensionInstallId('old-code'),
          manifest: { ...MANGADEX_MANIFEST, id: 'old-code' as never },
        },
        { trustState: trust, lifecycle: lifecycleWith() },
        'unsigned',
      ],
    ];
    for (const [label, entry, context, expected] of cases) {
      expect({ label, trustClass: classifyInstall(entry, context).trustClass }).toEqual({
        label,
        trustClass: expected,
      });
    }
  });

  it('offers actions per class: bundled none, trusted none, unverified all three, revoked reinstall only', async () => {
    const trust = emptyCatalogTrustState();
    const bundled = classifyInstall(bundledRow(), {
      trustState: trust,
      lifecycle: lifecycleWith(),
    });
    expect(bundled).toMatchObject({
      needsDecision: false,
      refusal: null,
      canReinstall: false,
      canDecline: false,
      canHold: false,
    });
    const unsigned = await row(recipe());
    expect(
      classifyInstall(unsigned, {
        trustState: trust,
        lifecycle: lifecycleWith(),
        trustRoot: EMPTY_ROOT,
      }),
    ).toMatchObject({
      needsDecision: true,
      refusal: null,
      canReinstall: true,
      canDecline: true,
      canHold: true,
    });
    const revoked = classifyInstall(unsigned, {
      trustState: { ...trust, revokedDigests: [unsigned.checksum!] },
      lifecycle: lifecycleWith({
        decisions: {
          'edge-recipe': {
            kind: 'declined',
            checksum: unsigned.checksum!,
            decidedAt: '2026-02-01T00:00:00.000Z',
          },
        },
      }),
      trustRoot: EMPTY_ROOT,
    });
    // A decline never outranks revocation.
    expect(revoked.trustClass).toBe('revoked');
    expect(revoked.refusal?.code).toBe('extensions.install.revoked');
    expect(revoked.refusal?.details).toMatchObject({ revokedBy: 'digest' });
    expect(revoked).toMatchObject({
      canReinstall: true,
      canDecline: false,
      canHold: false,
      needsDecision: false,
    });
  });

  it('a decline covers only the digest it was made on; a hold survives a digest change', async () => {
    const entry = await row(recipe());
    const base = { trustState: emptyCatalogTrustState(), trustRoot: EMPTY_ROOT };
    const stale = {
      kind: 'declined' as const,
      checksum: 'other',
      decidedAt: '2026-02-01T00:00:00.000Z',
    };
    expect(
      classifyInstall(entry, {
        ...base,
        lifecycle: lifecycleWith({ decisions: { 'edge-recipe': stale } }),
      }),
    ).toMatchObject({ decision: null, needsDecision: true });
    const held = {
      kind: 'held' as const,
      checksum: 'other',
      decidedAt: '2026-02-01T00:00:00.000Z',
    };
    const lifecycle = classifyInstall(entry, {
      ...base,
      lifecycle: lifecycleWith({ decisions: { 'edge-recipe': held } }),
    });
    expect(lifecycle.decision).toBe('held');
    expect(lifecycle.refusal?.code).toBe('extensions.install.held');
  });

  it('ignores a stored decision on the bundled provider', () => {
    const lifecycle = classifyInstall(bundledRow(), {
      trustState: emptyCatalogTrustState(),
      lifecycle: lifecycleWith({
        decisions: {
          mangadex: { kind: 'held', checksum: null, decidedAt: '2026-02-01T00:00:00.000Z' },
        },
      }),
    });
    expect(lifecycle).toMatchObject({
      trustClass: 'official-bundled',
      decision: null,
      refusal: null,
    });
  });
});

async function installUnsigned(
  db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
  doc: Recipe,
) {
  const review = await prepareRecipeInstall({ kind: 'document', document: doc }, { db, policy });
  if (!review.ok) throw new Error(review.error.message);
  const confirmed = await confirmRecipeInstall(review.value, { db, policy });
  if (!confirmed.ok) throw new Error(confirmed.error.message);
}

async function lifecycleOf(
  db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
  id: string,
  trustRoot: CatalogTrustRoot = EMPTY_ROOT,
) {
  const installed = await listInstalledExtensions(db);
  const result = await loadInstallLifecycles({ db, trustRoot }, installed);
  if (!result.ok) throw new Error(result.error.message);
  return result.value.get(id);
}

async function signedReview(
  db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
  key: SignedTestKey,
  doc: Recipe,
  trustRoot: CatalogTrustRoot,
  present = false,
) {
  const descriptor = await buildSignedDescriptor(key, doc);
  const review = await prepareRecipeInstall(
    {
      kind: 'document',
      document: { descriptor, recipe: doc, ...(present ? { publisherKeys: [key.keyRecord] } : {}) },
    },
    { db, policy, trustRoot, now: () => NOW },
  );
  if (!review.ok) throw new Error(`${review.error.code}: ${review.error.message}`);
  return review.value;
}

describe('explicit cutover flows on a real database', () => {
  it('decline persists as a device-local choice and deletes nothing', async () => {
    const { db } = await createSqlJsHarness();
    await installUnsigned(db, recipe());
    const before = await listInstalledExtensions(db);
    expect((await lifecycleOf(db, 'edge-recipe'))?.needsDecision).toBe(true);

    const declined = await declineUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    expect(declined.ok).toBe(true);
    expect(await listInstalledExtensions(db)).toEqual(before);
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      trustClass: 'unsigned',
      decision: 'declined',
      needsDecision: false,
      refusal: null,
    });
    // Unmarked key: never synced, and backup only writes normalized AppSettings.
    expect(appSettingSyncPolicy(INSTALL_LIFECYCLE_SETTING_KEY)).toBe('device');
    expect(await getAppSetting(db, INSTALL_LIFECYCLE_SETTING_KEY)).toMatchObject({
      decisions: { 'edge-recipe': { kind: 'declined' } },
    });
    const again = await declineUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    expect(again.ok ? null : again.error.code).toBe('extensions.install.decision_not_applicable');
  });

  it('hold refuses new calls typed; the enable switch does not lift it; uninstall forgets it', async () => {
    const { db } = await createSqlJsHarness();
    await installUnsigned(db, recipe());
    const held = await holdUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    expect(held.ok && held.value.refusal?.code).toBe('extensions.install.held');
    expect(await disableInstalledProvider('edge-recipe', { db })).toMatchObject({ ok: true });
    expect(await enableInstalledProvider('edge-recipe', { db, policy })).toMatchObject({
      ok: true,
    });
    expect((await lifecycleOf(db, 'edge-recipe'))?.refusal?.code).toBe('extensions.install.held');

    // An unsigned update re-reviews but re-verifies nothing: the hold stays.
    await installUnsigned(db, recipe({ version: '1.1.0' }));
    expect((await lifecycleOf(db, 'edge-recipe'))?.decision).toBe('held');

    await uninstallInstalledProvider('edge-recipe', { db });
    await installUnsigned(db, recipe());
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      decision: null,
      needsDecision: true,
    });
  });

  it('refuses hold and decline on the bundled provider and on a missing row', async () => {
    const { db } = await createSqlJsHarness();
    const missing = await holdUnverifiedInstall('nope', { db });
    expect(missing.ok ? null : missing.error.code).toBe('extensions.core.providers.not_found');
    await upsertInstalledExtension(db, bundledRow());
    const bundledHold = await holdUnverifiedInstall('mangadex', { db });
    expect(bundledHold.ok ? null : bundledHold.error.code).toBe(
      'extensions.install.decision_not_applicable',
    );
    const bundledDecline = await declineUnverifiedInstall('mangadex', { db });
    expect(bundledDecline.ok ? null : bundledDecline.error.code).toBe(
      'extensions.install.decision_not_applicable',
    );
    expect(await lifecycleOf(db, 'mangadex')).toMatchObject({
      trustClass: 'official-bundled',
      refusal: null,
    });
  });

  it('reinstall through full verification replaces the row, records the key and clears a hold', async () => {
    const { db } = await createSqlJsHarness();
    const doc = recipe();
    await installUnsigned(db, doc);
    await holdUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });

    const key = await createSignedTestKey();
    const root = rootForSignedKeys([key]);
    const review = await signedReview(db, key, doc, root);
    expect(review.state).toBe('update');
    expect(checkReinstallReview(review, 'edge-recipe')).toEqual({ ok: true, value: undefined });
    const confirmed = await confirmRecipeInstall(review, {
      db,
      policy,
      trustRoot: root,
      now: () => NOW,
    });
    expect(confirmed.ok).toBe(true);

    const [stored] = await listInstalledExtensions(db);
    expect(stored?.manifest.signature).toBeDefined();
    expect(await lifecycleOf(db, 'edge-recipe', root)).toMatchObject({
      trustClass: 'signed-trusted',
      decision: null,
      refusal: null,
      needsDecision: false,
    });
  });

  it('a first-use key reinstall stays unverified until its fingerprint is trusted out of band', async () => {
    const { db } = await createSqlJsHarness();
    const doc = recipe();
    await installUnsigned(db, doc);
    const key = await createSignedTestKey('tofu-key', 'tofu-publisher');
    const review = await signedReview(db, key, doc, EMPTY_ROOT, true);
    expect(review.authenticity).toMatchObject({
      status: 'verified',
      keyTrust: { status: 'first-use' },
    });
    const confirmed = await confirmRecipeInstall(review, {
      db,
      policy,
      trustRoot: EMPTY_ROOT,
      now: () => NOW,
    });
    expect(confirmed.ok).toBe(true);
    expect((await lifecycleOf(db, 'edge-recipe'))?.trustClass).toBe('signed-unverified');

    if (review.authenticity.status !== 'verified') throw new Error('expected verified');
    const trusted = await trustCustomPublisherKey(db, { key: review.authenticity.keyTrust });
    expect(trusted.ok).toBe(true);
    expect((await lifecycleOf(db, 'edge-recipe'))?.trustClass).toBe('signed-trusted');
  });

  it('refuses a substituted or unsigned reinstall review', async () => {
    const { db } = await createSqlJsHarness();
    await installUnsigned(db, recipe());
    const key = await createSignedTestKey();
    const root = rootForSignedKeys([key]);
    const other = await signedReview(db, key, recipe({ id: 'other-recipe' }), root);
    const substitution = checkReinstallReview(other, 'edge-recipe');
    expect(substitution.ok ? null : substitution.error.code).toBe(
      'extensions.install.reinstall_substitution',
    );

    const unsigned = await prepareRecipeInstall(
      { kind: 'document', document: recipe() },
      { db, policy },
    );
    if (!unsigned.ok) throw new Error(unsigned.error.message);
    const result = checkReinstallReview(unsigned.value, 'edge-recipe');
    expect(result.ok ? null : result.error.code).toBe('extensions.install.reinstall_unsigned');
  });

  it('a later key revocation makes the installed row revoked and refuses decline', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey();
    const root = rootForSignedKeys([key]);
    const review = await signedReview(db, key, recipe(), root);
    await confirmRecipeInstall(review, { db, policy, trustRoot: root, now: () => NOW });
    expect((await lifecycleOf(db, 'edge-recipe', root))?.trustClass).toBe('signed-trusted');

    const state = await loadCatalogTrustState(db);
    if (!state.ok) throw new Error('trust state');
    const revoked: CatalogTrustState = { ...state.value, revokedKeyIds: [key.keyId] };
    await saveCatalogTrustState(db, revoked);
    const lifecycle = await lifecycleOf(db, 'edge-recipe', root);
    expect(lifecycle).toMatchObject({ trustClass: 'revoked', revokedBy: 'key' });
    expect(lifecycle?.refusal?.code).toBe('extensions.install.revoked');
    const decline = await declineUnverifiedInstall('edge-recipe', { db, trustRoot: root });
    expect(decline.ok ? null : decline.error.code).toBe('extensions.install.revoked');
    // Re-verification through the revoked key is refused by S13, so no reinstall bypass.
    const retry = await prepareRecipeInstall(
      {
        kind: 'document',
        document: { descriptor: await buildSignedDescriptor(key, recipe()), recipe: recipe() },
      },
      { db, policy, trustRoot: root, now: () => NOW },
    );
    expect(retry.ok ? null : retry.error.code).toBe('extensions.catalog.key_revoked');
  });
});
