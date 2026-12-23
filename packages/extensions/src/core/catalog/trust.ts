/**
 * What the saved source catalogue changes about trust: the family keys it vouches for, what
 * it revokes, pauses and publishes. Without a usable catalogue everything falls back to the
 * keys shipped in the app, never to less checking. An expired one only takes trust away.
 */
import type { AppDrizzleDb } from '@app/db';
import { getAppSetting } from '@app/db';
import type { AppResult, ExtensionInstallMetadata } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';

import { OFFICIAL_CATALOG_TRUST_ROOT } from '../catalog-trust.js';
import { getAppChannel } from '../host-version.js';
import {
  catalogKeyPinId,
  emptyCatalogTrustState,
  publisherKeyFingerprint,
  type CatalogTrustRoot,
  type CatalogTrustState,
  type PublisherKeyRecord,
  type SignedRecipeDescriptor,
} from '../registry-signatures.js';
import type { SourceCatalogKeys } from './public-keys.js';
import {
  openSourceCatalog,
  SOURCE_CATALOG_SNAPSHOT_SETTING_KEY,
  type SourceCatalogSnapshot,
} from './store.js';
import type {
  CatalogClaim,
  SourcePause,
  VerifiedCatalogSource,
  VerifiedSourceCatalog,
} from './verify.js';

/** The most keys a trust root may hold. */
const MAX_ROOT_KEYS = 64;
/** How long one verification of the same saved value is reused. */
const REUSE_MS = 60_000;

export interface SourceTrustDependencies {
  readonly db?: AppDrizzleDb;
  /** The keys shipped in the app; the catalogue adds to them. */
  readonly trustRoot?: CatalogTrustRoot;
  /** Injection seam for tests; defaults to the shipped catalogue keys. */
  readonly catalogKeys?: SourceCatalogKeys;
  readonly now?: () => number;
  readonly subtle?: SubtleCrypto | null;
}

export interface SourceTrust {
  /** Shipped keys, the keys a current catalogue vouches for, and every revocation. */
  readonly trustRoot: CatalogTrustRoot;
  /** Fingerprints of the keys trusted only through the catalogue, by pin id. */
  readonly catalogFingerprints: ReadonlyMap<string, string>;
  /** The current catalogue: the only one that approves anything. */
  readonly catalog: VerifiedSourceCatalog | null;
  /** The current catalogue or the expired one: what it holds back applies either way. */
  readonly limits: VerifiedSourceCatalog | null;
}

interface VerifiedSnapshot {
  readonly snapshot: SourceCatalogSnapshot;
  readonly fingerprints: ReadonlyMap<string, string>;
}

interface Reusable {
  readonly saved: string;
  readonly at: number;
  readonly keys: SourceCatalogKeys | undefined;
  readonly subtle: SubtleCrypto | null | undefined;
  readonly value: VerifiedSnapshot;
}

/** Every provider call asks, so the same saved value is not verified again each time. */
const reusable = new WeakMap<AppDrizzleDb, Reusable>();

async function readSnapshot(
  db: AppDrizzleDb,
  deps: SourceTrustDependencies,
): Promise<VerifiedSnapshot | null> {
  const stored = await getAppSetting(db, SOURCE_CATALOG_SNAPSHOT_SETTING_KEY);
  if (stored === undefined || stored === null) return null;
  const channel = getAppChannel();
  const now = (deps.now ?? Date.now)();
  const saved = `${channel}\n${JSON.stringify(stored)}`;
  const last = reusable.get(db);
  const expiresAt = last?.value.snapshot.catalog?.expiresAt;
  if (
    last !== undefined &&
    last.saved === saved &&
    last.keys === deps.catalogKeys &&
    last.subtle === deps.subtle &&
    now >= last.at &&
    now - last.at < REUSE_MS &&
    (expiresAt === undefined || now < Date.parse(expiresAt))
  ) {
    return last.value;
  }
  const snapshot = await openSourceCatalog(stored, {
    channel,
    now: () => now,
    ...(deps.catalogKeys === undefined ? {} : { keys: deps.catalogKeys }),
    ...(deps.subtle === undefined ? {} : { subtle: deps.subtle }),
  });
  const fingerprints = new Map<string, string>();
  await Promise.all(
    (snapshot.catalog?.trustRoot.keys ?? []).map(async (key) => {
      const fingerprint = await publisherKeyFingerprint(key, deps.subtle);
      if (fingerprint.ok) {
        fingerprints.set(catalogKeyPinId(key.publisherId, key.keyId), fingerprint.value);
      }
    }),
  );
  const value = { snapshot, fingerprints };
  reusable.set(db, { saved, at: now, keys: deps.catalogKeys, subtle: deps.subtle, value });
  return value;
}

function isSameKey(a: PublisherKeyRecord, b: PublisherKeyRecord): boolean {
  return (
    a.publisherId === b.publisherId && a.algorithm === b.algorithm && a.publicKey === b.publicKey
  );
}

function mergeTrust(
  shipped: CatalogTrustRoot,
  { snapshot, fingerprints }: VerifiedSnapshot,
  trustState: CatalogTrustState,
): SourceTrust {
  const { catalog } = snapshot;
  const limits = catalog ?? snapshot.expired;
  if (limits === null) return withoutCatalog(shipped);
  const taken = new Set(shipped.keys.map((key) => key.keyId));
  const local = [
    ...trustState.customKeys,
    ...Object.values(trustState.pinnedKeys).map((pin) => pin.record),
  ];
  // A key id this device already ties to another key stays with that key. Two keys under
  // one id would make every signed install fail, not just this family's.
  const vouched = (catalog?.trustRoot.keys ?? [])
    .filter(
      (key) =>
        !taken.has(key.keyId) &&
        fingerprints.has(catalogKeyPinId(key.publisherId, key.keyId)) &&
        local.every((other) => other.keyId !== key.keyId || isSameKey(other, key)),
    )
    .slice(0, Math.max(0, MAX_ROOT_KEYS - shipped.keys.length));
  const revokedKeys = new Set([
    ...(shipped.revokedKeys ?? []),
    ...(limits.trustRoot.revokedKeys ?? []),
    ...limits.trustRoot.keys.filter((key) => key.status === 'revoked').map((key) => key.keyId),
  ]);
  const revokedDigests = new Set([
    ...(shipped.revokedDigests ?? []),
    ...(limits.trustRoot.revokedDigests ?? []),
  ]);
  return {
    trustRoot: {
      formatVersion: shipped.formatVersion,
      keys: [...shipped.keys, ...vouched],
      revokedKeys: [...revokedKeys],
      revokedDigests: [...revokedDigests],
    },
    catalogFingerprints: new Map(
      vouched.map((key) => {
        const id = catalogKeyPinId(key.publisherId, key.keyId);
        return [id, fingerprints.get(id)!];
      }),
    ),
    catalog,
    limits,
  };
}

function withoutCatalog(trustRoot: CatalogTrustRoot): SourceTrust {
  return { trustRoot, catalogFingerprints: new Map(), catalog: null, limits: null };
}

/**
 * Loads what the saved catalogue says. It fails only when the database cannot be read: a
 * revocation cannot be ruled out then, so callers must refuse like for the trust state.
 */
export async function loadSourceTrust(
  deps: SourceTrustDependencies,
  trustState: CatalogTrustState,
): Promise<AppResult<SourceTrust>> {
  const shipped = deps.trustRoot ?? OFFICIAL_CATALOG_TRUST_ROOT;
  if (deps.db === undefined) return ok(withoutCatalog(shipped));
  return readSnapshot(deps.db, deps).then(
    (verified): AppResult<SourceTrust> =>
      ok(verified === null ? withoutCatalog(shipped) : mergeTrust(shipped, verified, trustState)),
    (cause): AppResult<SourceTrust> =>
      err(
        createAppError({
          code: 'extensions.catalog.trust_store_failed',
          message: 'Could not read the saved source catalogue.',
          cause,
        }),
      ),
  );
}

/** Refuses an unsigned copy of a release whose source is paused. */
export async function checkUnsignedCopy(
  deps: SourceTrustDependencies,
  providerId: string,
  digest: string,
): Promise<AppResult<void>> {
  const trust = await loadSourceTrust(deps, emptyCatalogTrustState());
  if (!trust.ok) return trust;
  const pause = findPause(trust.value, { providerId, publisherId: undefined, digest });
  return pause === null ? ok(undefined) : err(sourcePausedError(providerId));
}

interface KeyBinding {
  readonly publisherId: string;
  readonly keyId: string;
  readonly fingerprint: string;
}

/**
 * Whether an install was signed by an active official key. A key known only from the
 * catalogue must match by fingerprint: the row may come from another key with the same ids.
 */
export function isOfficialKey(
  { publisherId, keyId, fingerprint }: KeyBinding,
  trust: Pick<SourceTrust, 'trustRoot' | 'catalogFingerprints'>,
): boolean {
  const vouched = trust.catalogFingerprints.get(catalogKeyPinId(publisherId, keyId));
  return (
    trust.trustRoot.keys.some(
      (key) => key.keyId === keyId && key.publisherId === publisherId && key.status === 'active',
    ) &&
    (vouched === undefined || vouched === fingerprint)
  );
}

/** Every entry about this source, hidden ones included. */
export function claimsFor(
  trust: Pick<SourceTrust, 'limits'> | undefined,
  providerId: string,
): readonly CatalogClaim[] {
  return trust?.limits?.claims.filter((claim) => claim.ids.includes(providerId)) ?? [];
}

function publishes(claim: CatalogClaim, digest: string): boolean {
  return claim.digest === digest || claim.webDigests.includes(digest);
}

function isFrom(claim: CatalogClaim, publisherId: string): boolean {
  return claim.publisherId === null || claim.publisherId === publisherId;
}

interface InstalledRelease {
  readonly providerId: string;
  /** Absent for an unsigned recipe. */
  readonly publisherId: string | undefined;
  readonly digest: string | undefined;
}

/**
 * The pause that covers this release. An unsigned recipe names no publisher, so it is
 * covered only when it is an exact copy of a release the entry lists.
 */
export function findPause(
  trust: Pick<SourceTrust, 'limits'>,
  { providerId, publisherId, digest }: InstalledRelease,
): SourcePause | null {
  const pauses = claimsFor(trust, providerId)
    .filter((claim) =>
      publisherId === undefined
        ? digest !== undefined && publishes(claim, digest)
        : isFrom(claim, publisherId),
    )
    .map((claim) => claim.pause)
    .filter((pause) => pause !== null);
  return pauses.find((pause) => pause.reason !== null) ?? pauses[0] ?? null;
}

/** The listing of an installed source: same id and same publisher. */
export function findListing(
  catalog: VerifiedSourceCatalog | null,
  { id, manifest }: Pick<ExtensionInstallMetadata, 'id' | 'manifest'>,
): VerifiedCatalogSource | undefined {
  if (manifest.recipe === undefined || manifest.signature === undefined) return undefined;
  return catalog?.sources.find(
    (source) =>
      source.id === String(id) && source.descriptor.publisherId === manifest.source.publisher,
  );
}

export function sourcePausedError(providerId: string) {
  return createAppError({
    code: 'extensions.source.paused',
    message:
      'This source is paused. Stored chapters stay readable; new provider calls are refused.',
    details: { providerId },
  });
}

/**
 * Refuses to install a paused source, or a release that an entry of its source does not
 * list: a stolen family key alone must not be enough.
 */
export function checkPublished(
  descriptor: SignedRecipeDescriptor,
  trust: Pick<SourceTrust, 'limits'>,
): AppResult<void> {
  const { providerId, publisherId, digest } = descriptor;
  if (findPause(trust, descriptor) !== null) return err(sourcePausedError(providerId));
  const claims = claimsFor(trust, providerId).filter((claim) => isFrom(claim, publisherId));
  if (claims.every((claim) => publishes(claim, digest))) return ok(undefined);
  return err(
    createAppError({
      code: 'extensions.source.not_published',
      message: 'This is not the version MangaVerse published for this source.',
      details: { providerId },
    }),
  );
}
