import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import {
  getAppSetting,
  listInstalledExtensions,
  upsertAppSetting,
  upsertInstalledExtension,
} from '@app/db';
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
  clearUninstallIntent,
  declineUnverifiedInstall,
  emptyInstallLifecycleState,
  holdUnverifiedInstall,
  loadInstallLifecycles,
  loadUninstallIntentProviderIds,
  type InstallLifecycleState,
} from './install-lifecycle.js';
import {
  disableInstalledProvider,
  enableInstalledProvider,
  uninstallInstalledProvider,
} from './providers-ops.js';
import { confirmRecipeInstall, prepareRecipeInstall } from './recipe-install.js';
import { recipeToManifest } from './recipe-manifest.js';
import { loadSourceStatuses, recordSourceSuccess } from './source-status.js';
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

it('binds the reviewed Asura gateway plan only to its verified family install', async () => {
  const digest = '8b913e20d72f9c66896236fe692c8e831f19e5c6eae7ba3e4f9d5a49005e4a40';
  const original = await row(recipe({ id: 'asurascans', version: '1.0.0' }), {
    publisher: 'brainervirus',
    signature:
      '3pEsyhQCRpL0hwnP-MFC_NDvFuKVyk58J5iz-OqIabSUzgfMqAXacXQ6U6RAiIPbEnXRTWAqwqo-_mS1XV95DQ',
  });
  const entry = {
    ...original,
    checksum: digest,
    manifest: { ...original.manifest, checksum: digest },
  };
  const binding = {
    ...PROVENANCE(digest, 'asura-key-1'),
    publisherId: 'brainervirus',
    fingerprint: 'vhzOV3tCNqpT6kx9teYA_IgPF3AgeKeIRoRVhl7SC30',
  };
  const trustState = emptyCatalogTrustState();
  const lifecycle = lifecycleWith({ provenance: { asurascans: binding } });
  expect(classifyInstall(entry, { trustState, lifecycle }).webGateway).toEqual({
    version: '1.0.0',
    digest: 'cdfb2d8c9546bf0800b42abfcea5388090601db777ae4a6d548e8051ee7ec3fc',
    required: true,
  });
  for (const provenance of [
    {},
    { asurascans: { ...binding, fingerprint: 'A'.repeat(43) } },
    { asurascans: { ...binding, digest: 'b'.repeat(64) } },
  ]) {
    expect(
      classifyInstall(entry, { trustState, lifecycle: lifecycleWith({ provenance }) }).webGateway,
    ).toBeUndefined();
  }
  expect(
    classifyInstall(entry, {
      trustState: { ...trustState, revokedKeyFingerprints: [binding.fingerprint] },
      lifecycle,
    }).webGateway,
  ).toBeUndefined();
  expect(classifyInstall(original, { trustState, lifecycle }).webGateway).toBeUndefined();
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
    // canStart: only undecided unsigned rows are held by default (proposal §6 step 5);
    // signed classes keep S13 semantics, the bundled provider is unchanged.
    const canStart: Record<string, boolean> = {
      unsigned: false,
      'signed-trusted': true,
      'signed-unverified': true,
      revoked: false,
      'official-bundled': true,
    };
    for (const [label, entry, context, expected] of cases) {
      const lifecycle = classifyInstall(entry, context);
      expect({
        label,
        trustClass: lifecycle.trustClass,
        canStart: lifecycle.refusal === null,
      }).toEqual({ label, trustClass: expected, canStart: canStart[expected] });
    }
  });

  it('offers actions per class: bundled none, unsigned held by default with keep/reinstall, revoked reinstall only', async () => {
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
      heldByDefault: true,
      refusal: { code: 'extensions.install.held', details: { heldBy: 'default' } },
      canReinstall: true,
      canDecline: true,
      canHold: false,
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
    ).toMatchObject({
      decision: null,
      needsDecision: true,
      heldByDefault: true,
      refusal: { code: 'extensions.install.held' },
    });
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

  it('a recorded hold keeps Keep and Reinstall available whatever the trust class; Keep stays digest-scoped', async () => {
    const signed = await row(recipe({ id: 'signed-recipe' }), {
      publisher: 'edge-publisher',
      signature: 'sig',
    });
    const held = {
      kind: 'held' as const,
      checksum: 'older',
      decidedAt: '2026-02-01T00:00:00.000Z',
    };
    const lifecycle = classifyInstall(signed, {
      trustState: emptyCatalogTrustState(),
      trustRoot: trustedRoot(),
      lifecycle: lifecycleWith({
        decisions: { 'signed-recipe': held },
        provenance: { 'signed-recipe': PROVENANCE(signed.checksum!) },
      }),
    });
    expect(lifecycle).toMatchObject({
      trustClass: 'signed-trusted',
      decision: 'held',
      refusal: { code: 'extensions.install.held' },
      canDecline: true,
      canReinstall: true,
      canHold: false,
    });
    // Without a hold a trusted row offers nothing (unchanged).
    const free = classifyInstall(signed, {
      trustState: emptyCatalogTrustState(),
      trustRoot: trustedRoot(),
      lifecycle: lifecycleWith({ provenance: { 'signed-recipe': PROVENANCE(signed.checksum!) } }),
    });
    expect(free).toMatchObject({ refusal: null, canDecline: false, canReinstall: false });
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

/** A row written before this cutover: no decision, exactly as pre-S15 installs exist. */
async function seedLegacyUnsigned(
  db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
  doc: Recipe,
) {
  const write = await upsertInstalledExtension(db, await row(doc));
  if (!write.ok) throw new Error(write.error.message);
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
  it('a legacy unsigned row is held by default; keep lifts it, persists device-locally and deletes nothing', async () => {
    const { db } = await createSqlJsHarness();
    await seedLegacyUnsigned(db, recipe());
    const before = await listInstalledExtensions(db);
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      heldByDefault: true,
      needsDecision: true,
      refusal: { code: 'extensions.install.held' },
    });
    // Holding an already default-held row is not a new choice.
    const hold = await holdUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    expect(hold.ok ? null : hold.error.code).toBe('extensions.install.decision_not_applicable');

    const declined = await declineUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    expect(declined.ok).toBe(true);
    expect(await listInstalledExtensions(db)).toEqual(before);
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      trustClass: 'unsigned',
      decision: 'declined',
      heldByDefault: false,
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

  it('a digest change on a kept legacy row (outside review) re-asks: held by default again', async () => {
    const { db } = await createSqlJsHarness();
    await seedLegacyUnsigned(db, recipe());
    await declineUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    await seedLegacyUnsigned(db, recipe({ version: '1.1.0' }));
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      decision: null,
      heldByDefault: true,
    });
  });

  it('confirming an unsigned review is explicit consent: the new install is kept, not held', async () => {
    const { db } = await createSqlJsHarness();
    await installUnsigned(db, recipe());
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      trustClass: 'unsigned',
      decision: 'declined',
      heldByDefault: false,
      refusal: null,
    });
    // A reviewed unsigned update of a default-held legacy row is consent for its digest too.
    const { db: legacyDb } = await createSqlJsHarness();
    await seedLegacyUnsigned(legacyDb, recipe());
    await installUnsigned(legacyDb, recipe({ version: '1.1.0' }));
    expect((await lifecycleOf(legacyDb, 'edge-recipe'))?.refusal).toBeNull();
  });

  it('an explicit hold refuses typed, survives the enable switch, restart and unsigned update; keep lifts it; uninstall forgets it', async () => {
    const { db } = await createSqlJsHarness();
    await installUnsigned(db, recipe());
    const held = await holdUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    expect(held.ok && held.value.refusal?.code).toBe('extensions.install.held');
    expect(await disableInstalledProvider('edge-recipe', { db })).toMatchObject({ ok: true });
    expect(await enableInstalledProvider('edge-recipe', { db, policy })).toMatchObject({
      ok: true,
    });
    // A fresh read of the stored state stands in for a restart.
    expect((await lifecycleOf(db, 'edge-recipe'))?.refusal?.code).toBe('extensions.install.held');

    // An unsigned update re-reviews but re-verifies nothing: the hold stays.
    await installUnsigned(db, recipe({ version: '1.1.0' }));
    expect((await lifecycleOf(db, 'edge-recipe'))?.decision).toBe('held');

    expect((await declineUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT })).ok).toBe(
      true,
    );
    expect((await lifecycleOf(db, 'edge-recipe'))?.refusal).toBeNull();

    await holdUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    await uninstallInstalledProvider('edge-recipe', { db });
    await seedLegacyUnsigned(db, recipe());
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      decision: null,
      heldByDefault: true,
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
    await seedLegacyUnsigned(db, doc);
    expect((await lifecycleOf(db, 'edge-recipe'))?.heldByDefault).toBe(true);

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
      officialKey: true,
      decision: null,
      heldByDefault: false,
      refusal: null,
      needsDecision: false,
    });
  });

  it('a first-use key reinstall stays unverified until its fingerprint is trusted out of band', async () => {
    const { db } = await createSqlJsHarness();
    const doc = recipe();
    await seedLegacyUnsigned(db, doc);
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
    // S13 pin continuity: a first-use signed install runs until the user holds it.
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      trustClass: 'signed-unverified',
      officialKey: false,
      heldByDefault: false,
      refusal: null,
      needsDecision: true,
    });

    if (review.authenticity.status !== 'verified') throw new Error('expected verified');
    const trusted = await trustCustomPublisherKey(db, { key: review.authenticity.keyTrust });
    expect(trusted.ok).toBe(true);
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      trustClass: 'signed-trusted',
      officialKey: false,
    });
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

  it('dead-end guard: a hold recorded while the key was untrusted stays after trusting the key, and Keep still lifts it', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey('late-key', 'late-publisher');
    const review = await signedReview(db, key, recipe(), EMPTY_ROOT, true);
    expect(
      (await confirmRecipeInstall(review, { db, policy, trustRoot: EMPTY_ROOT, now: () => NOW }))
        .ok,
    ).toBe(true);
    expect((await lifecycleOf(db, 'edge-recipe'))?.trustClass).toBe('signed-unverified');
    expect((await holdUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT })).ok).toBe(
      true,
    );

    if (review.authenticity.status !== 'verified') throw new Error('expected verified');
    expect((await trustCustomPublisherKey(db, { key: review.authenticity.keyTrust })).ok).toBe(
      true,
    );
    // Trust elevation is not consent to run: the recorded hold stays...
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      trustClass: 'signed-trusted',
      decision: 'held',
      refusal: { code: 'extensions.install.held', details: { heldBy: 'explicit' } },
      // ...and both exits stay reachable.
      canDecline: true,
      canReinstall: true,
      canHold: false,
    });

    const kept = await declineUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    expect(kept.ok).toBe(true);
    // Calls resume: no refusal left at the seam.
    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      trustClass: 'signed-trusted',
      decision: 'declined',
      refusal: null,
    });
  });

  it('a held and revoked row still refuses Keep: revocation wins', async () => {
    const { db } = await createSqlJsHarness();
    await installUnsigned(db, recipe());
    await holdUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    const [stored] = await listInstalledExtensions(db);
    const root: CatalogTrustRoot = { ...EMPTY_ROOT, revokedDigests: [stored!.checksum!] };
    expect(await lifecycleOf(db, 'edge-recipe', root)).toMatchObject({
      trustClass: 'revoked',
      decision: 'held',
      canDecline: false,
      refusal: { code: 'extensions.install.revoked' },
    });
    const keep = await declineUnverifiedInstall('edge-recipe', { db, trustRoot: root });
    expect(keep.ok ? null : keep.error.code).toBe('extensions.install.revoked');
  });

  it('loads a lifecycle state stored before uninstall intents existed and defaults the map on the next write', async () => {
    const { db } = await createSqlJsHarness();
    await seedLegacyUnsigned(db, recipe());
    await upsertAppSetting(db, INSTALL_LIFECYCLE_SETTING_KEY, {
      formatVersion: 1,
      decisions: {
        'edge-recipe': {
          kind: 'held',
          checksum: null,
          decidedAt: '2026-02-01T00:00:00.000Z',
        },
      },
      provenance: {},
    });

    expect(await lifecycleOf(db, 'edge-recipe')).toMatchObject({
      trustClass: 'unsigned',
      decision: 'held',
      refusal: { code: 'extensions.install.held', details: { heldBy: 'explicit' } },
    });
    const intents = await loadUninstallIntentProviderIds(db);
    expect(intents.ok && [...intents.value]).toEqual([]);

    const declined = await declineUnverifiedInstall('edge-recipe', { db, trustRoot: EMPTY_ROOT });
    expect(declined.ok).toBe(true);
    expect(await getAppSetting(db, INSTALL_LIFECYCLE_SETTING_KEY)).toMatchObject({
      formatVersion: 1,
      decisions: { 'edge-recipe': { kind: 'declined' } },
      uninstallIntents: {},
    });
  });

  it('uninstalling a bundled provider records durable provider-id-keyed intent; recipes keep none and leave it intact', async () => {
    const { db } = await createSqlJsHarness();
    await upsertInstalledExtension(db, bundledRow());
    expect((await uninstallInstalledProvider('mangadex', { db })).ok).toBe(true);
    expect(await listInstalledExtensions(db)).toEqual([]);

    const intents = await loadUninstallIntentProviderIds(db);
    expect(intents.ok && [...intents.value]).toEqual(['mangadex']);
    expect(await getAppSetting(db, INSTALL_LIFECYCLE_SETTING_KEY)).toMatchObject({
      formatVersion: 1,
      uninstallIntents: { mangadex: { uninstalledAt: expect.any(String) } },
    });
    // Unmarked device-only key: intent never syncs.
    expect(appSettingSyncPolicy(INSTALL_LIFECYCLE_SETTING_KEY)).toBe('device');

    // Uninstalling a non-bundled provider records no intent and leaves MangaDex's.
    await upsertInstalledExtension(db, await row(recipe()));
    await recordSourceSuccess(db, 'edge-recipe');
    expect((await uninstallInstalledProvider('edge-recipe', { db })).ok).toBe(true);
    expect(await loadSourceStatuses(db)).toEqual({});
    const afterRecipeUninstall = await loadUninstallIntentProviderIds(db);
    expect(afterRecipeUninstall.ok && [...afterRecipeUninstall.value]).toEqual(['mangadex']);
    const stored = await getAppSetting(db, INSTALL_LIFECYCLE_SETTING_KEY);
    expect(
      (stored as { uninstallIntents: Record<string, unknown> }).uninstallIntents['edge-recipe'],
    ).toBeUndefined();

    // Installing another provider clears only its own intent, never MangaDex's.
    await upsertInstalledExtension(db, bundledRow());
    await installUnsigned(db, recipe());
    const afterOtherInstall = await loadUninstallIntentProviderIds(db);
    expect(afterOtherInstall.ok && [...afterOtherInstall.value]).toEqual(['mangadex']);
  });

  it('a confirmed reinstall clears that provider intent; clearUninstallIntent is idempotent', async () => {
    const { db } = await createSqlJsHarness();
    await upsertAppSetting(db, INSTALL_LIFECYCLE_SETTING_KEY, {
      formatVersion: 1,
      decisions: {},
      provenance: {},
      uninstallIntents: {
        'edge-recipe': { uninstalledAt: '2026-02-01T00:00:00.000Z' },
        mangadex: { uninstalledAt: '2026-02-01T00:00:00.000Z' },
      },
    });

    await installUnsigned(db, recipe());
    const afterRecipe = await loadUninstallIntentProviderIds(db);
    expect(afterRecipe.ok && [...afterRecipe.value]).toEqual(['mangadex']);

    expect(await clearUninstallIntent(db, 'mangadex')).toEqual({ ok: true, value: undefined });
    expect(await clearUninstallIntent(db, 'mangadex')).toEqual({ ok: true, value: undefined });
    expect(await loadUninstallIntentProviderIds(db)).toEqual({ ok: true, value: new Set() });
  });
});
