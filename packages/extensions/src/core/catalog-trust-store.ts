/**
 * Device-local catalog trust records (proposal §S13/§4).
 *
 * Stored in `app_settings` under a dedicated unmarked key: the shared sync
 * policy classifies unmarked keys as device-only, so trust decisions, revision
 * floors, revoked fingerprints and custom keys never leave the device. The
 * stored value stays public data only (keys, signatures, revisions); no
 * private key material is ever written here.
 */
import type { AppDrizzleDb } from '@app/db';
import { getAppSetting, upsertAppSetting } from '@app/db';
import type { AppResult } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';

import {
  loadSourceTrust,
  type SourceTrust,
  type SourceTrustDependencies,
} from './catalog/trust.js';
import {
  buildPublisherKeyTrustInfo,
  catalogKeyPinId,
  emptyCatalogTrustState,
  publisherKeyFingerprint,
  publisherKeyRecordSchema,
  validateCatalogTrustRoot,
  validateCatalogTrustState,
  verifyPresentedPublisherKey,
  type CatalogKeyPin,
  type CatalogTrustRoot,
  type CatalogTrustState,
  type CatalogVerificationOptions,
  type PublisherKeyRecord,
  type PublisherKeyTrustInfo,
} from './registry-signatures.js';

export const CATALOG_TRUST_STATE_SETTING_KEY = 'extensions.catalog.trust-state' as const;

export interface CatalogTrustContext extends SourceTrustDependencies {
  readonly presentedKeys?: readonly PublisherKeyRecord[];
}

function trustStoreError(code: string, message: string, cause?: unknown) {
  return createAppError({
    code,
    message,
    ...(cause !== undefined ? { cause } : {}),
  });
}

/** Reads the device-local trust state; absent means the empty initial state. */
export function loadCatalogTrustState(db: AppDrizzleDb): Promise<AppResult<CatalogTrustState>> {
  return getAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY).then(
    (stored): AppResult<CatalogTrustState> => {
      if (stored === undefined || stored === null) return ok(emptyCatalogTrustState());
      return validateCatalogTrustState(stored);
    },
    (cause): AppResult<CatalogTrustState> =>
      err(
        trustStoreError(
          'extensions.catalog.trust_store_failed',
          'Could not read the device catalog trust state.',
          cause,
        ),
      ),
  );
}

const trustStateQueues = new WeakMap<AppDrizzleDb, Promise<unknown>>();

/**
 * Serializes a read-verify-write of the trust state. The state is one stored
 * value, so two overlapping writers would drop each other's pins and floors.
 * Every writer loads, verifies and saves inside one task. Not re-entrant: never
 * call a locking function from inside a task, and keep network I/O out of it.
 */
export function withCatalogTrustLock<T>(db: AppDrizzleDb, task: () => Promise<T>): Promise<T> {
  const next = (trustStateQueues.get(db) ?? Promise.resolve()).then(task, task);
  trustStateQueues.set(db, next);
  return next;
}

/** Persists the next monotonic trust state. */
export function saveCatalogTrustState(
  db: AppDrizzleDb,
  state: CatalogTrustState,
): Promise<AppResult<void>> {
  const validated = validateCatalogTrustState(state);
  if (!validated.ok) return Promise.resolve(validated);
  return upsertAppSetting(db, CATALOG_TRUST_STATE_SETTING_KEY, validated.value).then(
    (): AppResult<void> => ok(undefined),
    (cause): AppResult<void> =>
      err(
        trustStoreError(
          'extensions.catalog.trust_store_failed',
          'Could not save the device catalog trust state.',
          cause,
        ),
      ),
  );
}

/** Loads device trust state when a database is supplied, else the empty state. */
export function loadTrustStateFor(ctx: CatalogTrustContext): Promise<AppResult<CatalogTrustState>> {
  if (ctx.db === undefined) return Promise.resolve(ok(emptyCatalogTrustState()));
  return loadCatalogTrustState(ctx.db);
}

/** Persists the next trust state when a database is supplied. */
export function saveTrustStateFor(
  ctx: CatalogTrustContext,
  state: CatalogTrustState,
): Promise<AppResult<void>> {
  if (ctx.db === undefined) return Promise.resolve(ok(undefined));
  return saveCatalogTrustState(ctx.db, state);
}

export interface TrustedVerification {
  readonly options: CatalogVerificationOptions;
  readonly sources: SourceTrust;
}

export async function verificationOptionsFor(
  ctx: CatalogTrustContext,
  trustState: CatalogTrustState,
): Promise<AppResult<TrustedVerification>> {
  const sources = await loadSourceTrust(ctx, trustState);
  if (!sources.ok) return sources;
  return ok({
    sources: sources.value,
    options: {
      trustRoot: sources.value.trustRoot,
      trustState,
      nowMs: (ctx.now ?? Date.now)(),
      ...(ctx.subtle !== undefined ? { subtle: ctx.subtle } : {}),
      ...(ctx.presentedKeys !== undefined ? { presentedKeys: ctx.presentedKeys } : {}),
    },
  });
}

type KeyInputDependencies = Omit<SourceTrustDependencies, 'db'>;

export interface TrustCustomPublisherKeyInput extends KeyInputDependencies {
  /** Public key trust info returned by verification/preview (public fields only). */
  readonly key: PublisherKeyTrustInfo;
}

export interface PinCustomPublisherKeyInput extends KeyInputDependencies {
  readonly record: PublisherKeyRecord;
}

function keyTrustError(code: string, message: string, details?: Readonly<Record<string, string>>) {
  return createAppError({
    code,
    message,
    ...(details !== undefined ? { details } : {}),
  });
}

function parseCustomKeyRecord(record: unknown): AppResult<PublisherKeyRecord> {
  const parsed = publisherKeyRecordSchema.safeParse(record);
  if (!parsed.success) {
    return err(
      keyTrustError(
        'extensions.catalog.publisher_key_invalid',
        'Custom publisher key record is invalid; it has no private fields and a 32-byte Ed25519 public key.',
      ),
    );
  }
  return ok(parsed.data);
}

function appendCustomKey(
  customKeys: readonly PublisherKeyRecord[],
  record: PublisherKeyRecord,
): readonly PublisherKeyRecord[] {
  const existing = customKeys.find((candidate) => candidate.keyId === record.keyId);
  if (existing === undefined) return [...customKeys, record];
  return customKeys.map((candidate) => (candidate.keyId === record.keyId ? record : candidate));
}

async function buildTrustedKeyResult(
  db: AppDrizzleDb,
  input: {
    readonly record: PublisherKeyRecord;
    readonly trustRoot: CatalogTrustRoot;
    readonly trustState: CatalogTrustState;
    readonly nowMs: number;
    readonly subtle?: SubtleCrypto | null;
  },
): Promise<AppResult<PublisherKeyTrustInfo>> {
  const fingerprint = await publisherKeyFingerprint(input.record, input.subtle);
  if (!fingerprint.ok) return fingerprint;
  const fingerprintValue = fingerprint.value;
  const pinId = catalogKeyPinId(input.record.publisherId, input.record.keyId);
  const existingPin = input.trustState.pinnedKeys[pinId];
  const existingCustom = input.trustState.customKeys.find(
    (candidate) => candidate.keyId === input.record.keyId,
  );
  if (
    existingCustom !== undefined &&
    (existingCustom.publisherId !== input.record.publisherId ||
      existingCustom.publicKey !== input.record.publicKey ||
      existingCustom.algorithm !== input.record.algorithm)
  ) {
    return err(
      keyTrustError(
        'extensions.catalog.key_substitution',
        'The publisher key does not match the already trusted key material. Possible key substitution (man-in-the-middle); the key was refused.',
        { keyId: input.record.keyId, publisherId: input.record.publisherId },
      ),
    );
  }
  if (existingPin !== undefined) {
    if (
      existingPin.publisherId !== input.record.publisherId ||
      existingPin.keyId !== input.record.keyId ||
      existingPin.fingerprint !== fingerprintValue ||
      existingPin.record.publicKey !== input.record.publicKey ||
      existingPin.record.algorithm !== input.record.algorithm
    ) {
      return err(
        keyTrustError(
          'extensions.catalog.key_substitution',
          'The publisher key does not match the pinned fingerprint. Possible key substitution (man-in-the-middle); the key was refused.',
          {
            keyId: input.record.keyId,
            publisherId: input.record.publisherId,
            pinnedFingerprint: existingPin.fingerprint,
            presentedFingerprint: fingerprintValue,
          },
        ),
      );
    }
    if (existingPin.trusted && existingCustom !== undefined) {
      return ok(
        buildPublisherKeyTrustInfo(
          existingPin.record,
          existingPin.fingerprint,
          'trusted-custom',
          existingPin,
        ),
      );
    }
    const nowIso = new Date(input.nowMs).toISOString();
    const trustedPin: CatalogKeyPin = {
      ...existingPin,
      trusted: true,
      verifiedAt: nowIso,
    };
    const nextState: CatalogTrustState = {
      ...input.trustState,
      customKeys: appendCustomKey(input.trustState.customKeys, trustedPin.record),
      pinnedKeys: {
        ...input.trustState.pinnedKeys,
        [pinId]: trustedPin,
      },
    };
    const saved = await saveCatalogTrustState(db, nextState);
    if (!saved.ok) return saved;
    return ok(
      buildPublisherKeyTrustInfo(
        trustedPin.record,
        trustedPin.fingerprint,
        'trusted-custom',
        trustedPin,
      ),
    );
  }
  const chainCheck = await verifyPresentedPublisherKey({
    record: input.record,
    trustRoot: input.trustRoot,
    trustState: input.trustState,
    nowMs: input.nowMs,
    ...(input.subtle !== undefined ? { subtle: input.subtle } : {}),
  });
  if (!chainCheck.ok) return chainCheck;
  const nowIso = new Date(input.nowMs).toISOString();
  const trustedPin: CatalogKeyPin = {
    publisherId: input.record.publisherId,
    keyId: input.record.keyId,
    record: input.record,
    fingerprint: fingerprintValue,
    trusted: true,
    firstSeenAt: nowIso,
    verifiedAt: nowIso,
    ...(chainCheck.value.rotatedFromKeyId !== undefined
      ? { rotatedFromKeyId: chainCheck.value.rotatedFromKeyId }
      : {}),
  };
  const nextState: CatalogTrustState = {
    ...input.trustState,
    customKeys: appendCustomKey(input.trustState.customKeys, input.record),
    pinnedKeys: {
      ...input.trustState.pinnedKeys,
      [pinId]: trustedPin,
    },
  };
  const saved = await saveCatalogTrustState(db, nextState);
  if (!saved.ok) return saved;
  return ok(
    buildPublisherKeyTrustInfo(
      trustedPin.record,
      trustedPin.fingerprint,
      'trusted-custom',
      trustedPin,
    ),
  );
}

/**
 * Explicit out-of-band verification of a custom publisher key. The caller must
 * pass the key trust info whose displayed fingerprint the user compared out of
 * band; the recomputed fingerprint must match it. This never grants campaign
 * signature trust by itself beyond this pinned key and never crosses devices.
 */
export async function trustCustomPublisherKey(
  db: AppDrizzleDb,
  input: TrustCustomPublisherKeyInput,
): Promise<AppResult<PublisherKeyTrustInfo>> {
  const recordResult = parseCustomKeyRecord(input.key.record);
  if (!recordResult.ok) return recordResult;
  const record = recordResult.value;
  if (
    input.key.publisherId !== record.publisherId ||
    input.key.keyId !== record.keyId ||
    input.key.algorithm !== record.algorithm ||
    input.key.publicKey !== record.publicKey
  ) {
    return err(
      keyTrustError(
        'extensions.catalog.publisher_key_invalid',
        'Confirmed publisher key info does not match its key record.',
      ),
    );
  }
  const nowMs = (input.now ?? Date.now)();
  if (!Number.isFinite(nowMs)) {
    return err(
      keyTrustError('extensions.catalog.descriptor_invalid', 'Key trust time is invalid.'),
    );
  }
  const subtle = input.subtle;
  const fingerprint = await publisherKeyFingerprint(record, subtle);
  if (!fingerprint.ok) return fingerprint;
  if (input.key.fingerprint !== fingerprint.value) {
    return err(
      keyTrustError(
        'extensions.catalog.key_fingerprint_mismatch',
        'The confirmed fingerprint does not match the presented publisher key.',
        {
          keyId: record.keyId,
          publisherId: record.publisherId,
          confirmedFingerprint: input.key.fingerprint,
          presentedFingerprint: fingerprint.value,
        },
      ),
    );
  }
  return withCatalogTrustLock(db, () =>
    trustVerifiedKey(db, input, record, fingerprint.value, nowMs),
  );
}

/** The read-verify-write of `trustCustomPublisherKey`; runs under the trust lock. */
async function trustVerifiedKey(
  db: AppDrizzleDb,
  input: TrustCustomPublisherKeyInput,
  record: PublisherKeyRecord,
  fingerprint: string,
  nowMs: number,
): Promise<AppResult<PublisherKeyTrustInfo>> {
  const subtle = input.subtle;
  const stateResult = await loadCatalogTrustState(db);
  if (!stateResult.ok) return stateResult;
  const trustState = stateResult.value;
  const sources = await loadSourceTrust({ ...input, db }, trustState);
  if (!sources.ok) return sources;
  const rootResult = validateCatalogTrustRoot(sources.value.trustRoot);
  if (!rootResult.ok) return rootResult;
  const trustRoot = rootResult.value;
  const official = trustRoot.keys.find((candidate) => candidate.keyId === record.keyId);
  if (official !== undefined) {
    if (
      official.publisherId === record.publisherId &&
      official.algorithm === record.algorithm &&
      official.publicKey === record.publicKey
    ) {
      return ok(buildPublisherKeyTrustInfo(record, fingerprint, 'official'));
    }
    const officialFingerprint = await publisherKeyFingerprint(official, subtle);
    return err(
      keyTrustError(
        'extensions.catalog.key_substitution',
        'The publisher key conflicts with the shipped official key. Possible key substitution (man-in-the-middle); the key was refused.',
        {
          keyId: record.keyId,
          publisherId: record.publisherId,
          officialFingerprint: officialFingerprint.ok ? officialFingerprint.value : fingerprint,
          presentedFingerprint: fingerprint,
        },
      ),
    );
  }
  if (
    record.status === 'revoked' ||
    (trustRoot.revokedKeys ?? []).includes(record.keyId) ||
    trustState.revokedKeyIds.includes(record.keyId) ||
    trustState.revokedKeyFingerprints.includes(fingerprint)
  ) {
    return err(
      keyTrustError('extensions.catalog.key_revoked', 'The publisher key has been revoked.', {
        keyId: record.keyId,
      }),
    );
  }
  return buildTrustedKeyResult(db, {
    record,
    trustRoot,
    trustState,
    nowMs,
    ...(subtle !== undefined ? { subtle } : {}),
  });
}

/**
 * Records an unverified first-use pin for a manually presented custom key (or
 * a chain-verified rotation). Never marks a first-use key trusted; use
 * `trustCustomPublisherKey` for explicit out-of-band verification.
 */
export function pinCustomPublisherKey(
  db: AppDrizzleDb,
  input: PinCustomPublisherKeyInput,
): Promise<AppResult<PublisherKeyTrustInfo>> {
  return withCatalogTrustLock(db, () => pinKeyLocked(db, input));
}

async function pinKeyLocked(
  db: AppDrizzleDb,
  input: PinCustomPublisherKeyInput,
): Promise<AppResult<PublisherKeyTrustInfo>> {
  const recordResult = parseCustomKeyRecord(input.record);
  if (!recordResult.ok) return recordResult;
  const record = recordResult.value;
  const nowMs = (input.now ?? Date.now)();
  if (!Number.isFinite(nowMs)) {
    return err(
      keyTrustError('extensions.catalog.descriptor_invalid', 'Key trust time is invalid.'),
    );
  }
  const subtle = input.subtle;
  const fingerprint = await publisherKeyFingerprint(record, subtle);
  if (!fingerprint.ok) return fingerprint;
  const stateResult = await loadCatalogTrustState(db);
  if (!stateResult.ok) return stateResult;
  const trustState = stateResult.value;
  const sources = await loadSourceTrust({ ...input, db }, trustState);
  if (!sources.ok) return sources;
  const rootResult = validateCatalogTrustRoot(sources.value.trustRoot);
  if (!rootResult.ok) return rootResult;
  const trustRoot = rootResult.value;
  const official = trustRoot.keys.find((candidate) => candidate.keyId === record.keyId);
  if (official !== undefined) {
    if (
      official.publisherId === record.publisherId &&
      official.algorithm === record.algorithm &&
      official.publicKey === record.publicKey
    ) {
      return ok(buildPublisherKeyTrustInfo(record, fingerprint.value, 'official'));
    }
    return err(
      keyTrustError(
        'extensions.catalog.key_substitution',
        'The publisher key conflicts with the shipped official key. Possible key substitution (man-in-the-middle); the key was refused.',
        { keyId: record.keyId, publisherId: record.publisherId },
      ),
    );
  }
  if (
    record.status === 'revoked' ||
    (trustRoot.revokedKeys ?? []).includes(record.keyId) ||
    trustState.revokedKeyIds.includes(record.keyId) ||
    trustState.revokedKeyFingerprints.includes(fingerprint.value)
  ) {
    return err(
      keyTrustError('extensions.catalog.key_revoked', 'The publisher key has been revoked.', {
        keyId: record.keyId,
      }),
    );
  }
  const pinId = catalogKeyPinId(record.publisherId, record.keyId);
  const existingPin = trustState.pinnedKeys[pinId];
  const existingCustom = trustState.customKeys.find(
    (candidate) => candidate.keyId === record.keyId,
  );
  if (existingCustom !== undefined) {
    if (
      existingCustom.publisherId !== record.publisherId ||
      existingCustom.publicKey !== record.publicKey ||
      existingCustom.algorithm !== record.algorithm
    ) {
      return err(
        keyTrustError(
          'extensions.catalog.key_substitution',
          'The publisher key does not match the already trusted key material. Possible key substitution (man-in-the-middle); the key was refused.',
          { keyId: record.keyId, publisherId: record.publisherId },
        ),
      );
    }
    return ok(
      buildPublisherKeyTrustInfo(existingCustom, fingerprint.value, 'trusted-custom', existingPin),
    );
  }
  if (existingPin !== undefined) {
    if (
      existingPin.fingerprint !== fingerprint.value ||
      existingPin.record.publicKey !== record.publicKey ||
      existingPin.record.algorithm !== record.algorithm
    ) {
      return err(
        keyTrustError(
          'extensions.catalog.key_substitution',
          'The publisher key does not match the pinned fingerprint. Possible key substitution (man-in-the-middle); the key was refused.',
          {
            keyId: record.keyId,
            publisherId: record.publisherId,
            pinnedFingerprint: existingPin.fingerprint,
            presentedFingerprint: fingerprint.value,
          },
        ),
      );
    }
    const status = existingPin.trusted ? 'trusted-custom' : 'pinned-unverified';
    return ok(
      buildPublisherKeyTrustInfo(existingPin.record, existingPin.fingerprint, status, existingPin),
    );
  }
  const chainCheck = await verifyPresentedPublisherKey({
    record,
    trustRoot,
    trustState,
    nowMs,
    ...(subtle !== undefined ? { subtle } : {}),
  });
  if (!chainCheck.ok) return chainCheck;
  const nowIso = new Date(nowMs).toISOString();
  const trusted = !chainCheck.value.firstUse && chainCheck.value.inheritedTrust;
  const pin: CatalogKeyPin = {
    publisherId: record.publisherId,
    keyId: record.keyId,
    record,
    fingerprint: fingerprint.value,
    trusted,
    firstSeenAt: nowIso,
    ...(chainCheck.value.firstUse ? {} : { verifiedAt: nowIso }),
    ...(chainCheck.value.rotatedFromKeyId !== undefined
      ? { rotatedFromKeyId: chainCheck.value.rotatedFromKeyId }
      : {}),
  };
  const nextState: CatalogTrustState = {
    ...trustState,
    customKeys: trusted ? appendCustomKey(trustState.customKeys, record) : trustState.customKeys,
    pinnedKeys: { ...trustState.pinnedKeys, [pinId]: pin },
  };
  const saved = await saveCatalogTrustState(db, nextState);
  if (!saved.ok) return saved;
  return ok(
    buildPublisherKeyTrustInfo(
      record,
      fingerprint.value,
      trusted ? 'trusted-custom' : chainCheck.value.firstUse ? 'first-use' : 'pinned-unverified',
      pin,
    ),
  );
}
