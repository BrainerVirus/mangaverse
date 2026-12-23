/**
 * Manual publisher-key entry completing the S13 TOFU residual: a user can
 * verify and trust a custom publisher's public key without importing a registry
 * or signed envelope that presents it. Preview validates the strict public-only
 * shape and derives the fingerprint with the same core function as signed
 * verification; nothing is written until the explicit trust confirmation, which
 * enforces the confirmed fingerprint against the recomputed one.
 *
 * No private key material is accepted or stored, and trust state stays in the
 * device-only catalog trust record.
 */
import type { AppDrizzleDb } from '@app/db';
import type { AppResult } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';

import { loadSourceTrust, type SourceTrustDependencies } from './catalog/trust.js';
import { loadCatalogTrustState, trustCustomPublisherKey } from './catalog-trust-store.js';
import {
  buildPublisherKeyTrustInfo,
  catalogKeyPinId,
  displayPublisherKeyFingerprint,
  emptyCatalogTrustState,
  parseManualPublisherKeyInput,
  publisherKeyFingerprint,
  publisherKeyRecordSchema,
  validateCatalogTrustRoot,
  type CatalogTrustRoot,
  type CatalogTrustState,
  type ManualPublisherKeyInput,
  type PublisherKeyRecord,
  type PublisherKeyTrustInfo,
} from './registry-signatures.js';

export interface ManualPublisherKeyPreview {
  /** Canonical trimmed fields used to compute the fingerprint and record. */
  readonly input: ManualPublisherKeyInput;
  /** Public key record that would be pinned; never includes private material. */
  readonly record: PublisherKeyRecord;
  /** Full base64url SHA-256 fingerprint (43 characters), passed unchanged on confirm. */
  readonly fingerprint: string;
  /** Truncated 128-bit grouped form for out-of-band comparison. */
  readonly displayFingerprint: string;
  readonly trust: PublisherKeyTrustInfo;
  /** True when the key matches the shipped official trust root (no write needed). */
  readonly official: boolean;
  /** True when the key is already official or trusted-custom on this device. */
  readonly alreadyTrusted: boolean;
  /** True when a pin or trusted key already exists for this key on this device. */
  readonly recorded: boolean;
}

export type PreviewManualPublisherKeyOptions = SourceTrustDependencies;

export interface TrustManualPublisherKeyInput extends Omit<SourceTrustDependencies, 'db'> {
  readonly input: ManualPublisherKeyInput;
  /** Full fingerprint shown before confirmation; core enforces exact equality. */
  readonly confirmedFingerprint: string;
}

function keyTrustError(
  code: string,
  message: string,
  details?: Readonly<Record<string, string | number | boolean | null>>,
) {
  return createAppError({
    code,
    message,
    ...(details !== undefined ? { details } : {}),
  });
}

function substitutionError(message: string, details: Readonly<Record<string, string>>) {
  return keyTrustError('extensions.catalog.key_substitution', message, details);
}

function recordFromInput(input: ManualPublisherKeyInput): AppResult<PublisherKeyRecord> {
  const parsed = publisherKeyRecordSchema.safeParse({
    keyId: input.keyId,
    publisherId: input.publisherId,
    algorithm: 'Ed25519',
    publicKey: input.publicKey,
    status: 'active',
  });
  if (!parsed.success) {
    return err(
      keyTrustError(
        'extensions.catalog.publisher_key_invalid',
        'Publisher key record is invalid; only a public 32-byte Ed25519 key is accepted.',
      ),
    );
  }
  return ok(parsed.data);
}

async function checkManualKeyConflicts(
  record: PublisherKeyRecord,
  fingerprint: string,
  trustRoot: CatalogTrustRoot,
  trustState: CatalogTrustState,
  subtle: SubtleCrypto | null | undefined,
): Promise<AppResult<'official' | 'trusted-custom' | 'pinned-unverified' | 'first-use'>> {
  const official = trustRoot.keys.find((candidate) => candidate.keyId === record.keyId);
  if (official !== undefined) {
    if (
      official.publisherId === record.publisherId &&
      official.algorithm === record.algorithm &&
      official.publicKey === record.publicKey
    ) {
      return ok('official');
    }
    const officialFingerprint = await publisherKeyFingerprint(official, subtle);
    if (!officialFingerprint.ok) return officialFingerprint;
    return err(
      substitutionError(
        'The publisher key conflicts with the shipped official key. Possible key substitution (man-in-the-middle); the key was refused.',
        {
          keyId: record.keyId,
          publisherId: record.publisherId,
          officialFingerprint: officialFingerprint.value,
          presentedFingerprint: fingerprint,
        },
      ),
    );
  }
  const pin = trustState.pinnedKeys[catalogKeyPinId(record.publisherId, record.keyId)];
  if (pin !== undefined) {
    if (
      pin.fingerprint !== fingerprint ||
      pin.record.publicKey !== record.publicKey ||
      pin.record.algorithm !== record.algorithm
    ) {
      return err(
        substitutionError(
          'The publisher key does not match the pinned fingerprint. Possible key substitution (man-in-the-middle); the key was refused.',
          {
            keyId: record.keyId,
            publisherId: record.publisherId,
            pinnedFingerprint: pin.fingerprint,
            presentedFingerprint: fingerprint,
          },
        ),
      );
    }
    return ok(pin.trusted ? 'trusted-custom' : 'pinned-unverified');
  }
  const custom = trustState.customKeys.find((candidate) => candidate.keyId === record.keyId);
  if (custom !== undefined) {
    if (
      custom.publisherId !== record.publisherId ||
      custom.algorithm !== record.algorithm ||
      custom.publicKey !== record.publicKey
    ) {
      const customFingerprint = await publisherKeyFingerprint(custom, subtle);
      if (!customFingerprint.ok) return customFingerprint;
      return err(
        substitutionError(
          'The publisher key does not match the already trusted key material. Possible key substitution (man-in-the-middle); the key was refused.',
          {
            keyId: record.keyId,
            publisherId: record.publisherId,
            pinnedFingerprint: customFingerprint.value,
            presentedFingerprint: fingerprint,
          },
        ),
      );
    }
    return ok('trusted-custom');
  }
  return ok('first-use');
}

/**
 * Pure preview: validates the manual key shape, derives the fingerprint via the
 * shared core derivation and reports the current device status. Never writes,
 * even with a database handle; a read of the device trust state only determines
 * whether the key is official, already trusted or a saved unverified pin.
 */
export async function previewManualPublisherKey(
  input: unknown,
  options: PreviewManualPublisherKeyOptions = {},
): Promise<AppResult<ManualPublisherKeyPreview>> {
  const parsed = parseManualPublisherKeyInput(input);
  if (!parsed.ok) return parsed;
  const parsedInput = parsed.value;
  const recordResult = recordFromInput(parsedInput);
  if (!recordResult.ok) return recordResult;
  const record = recordResult.value;
  const fingerprintResult = await publisherKeyFingerprint(record, options.subtle);
  if (!fingerprintResult.ok) return fingerprintResult;
  const fingerprint = fingerprintResult.value;
  const displayFingerprint = displayPublisherKeyFingerprint(fingerprint);
  let trustState = emptyCatalogTrustState();
  if (options.db !== undefined) {
    const stateResult = await loadCatalogTrustState(options.db);
    if (!stateResult.ok) return stateResult;
    trustState = stateResult.value;
  }
  const sources = await loadSourceTrust(options, trustState);
  if (!sources.ok) return sources;
  const rootResult = validateCatalogTrustRoot(sources.value.trustRoot);
  if (!rootResult.ok) return rootResult;
  const trustRoot = rootResult.value;
  if (
    trustRoot.revokedKeys?.includes(record.keyId) ||
    trustState.revokedKeyIds.includes(record.keyId) ||
    trustState.revokedKeyFingerprints.includes(fingerprint)
  ) {
    return err(
      keyTrustError('extensions.catalog.key_revoked', 'The publisher key has been revoked.', {
        keyId: record.keyId,
      }),
    );
  }
  const statusResult = await checkManualKeyConflicts(
    record,
    fingerprint,
    trustRoot,
    trustState,
    options.subtle,
  );
  if (!statusResult.ok) return statusResult;
  const status = statusResult.value;
  const pin =
    status === 'pinned-unverified' || status === 'trusted-custom'
      ? trustState.pinnedKeys[catalogKeyPinId(record.publisherId, record.keyId)]
      : undefined;
  const trust = buildPublisherKeyTrustInfo(record, fingerprint, status, pin);
  return ok({
    input: parsedInput,
    record,
    fingerprint,
    displayFingerprint,
    trust,
    official: status === 'official',
    alreadyTrusted: status === 'official' || status === 'trusted-custom',
    recorded: status !== 'first-use',
  });
}

/**
 * Explicit out-of-band trust of a manually entered publisher key. The caller
 * passes the full fingerprint shown by the preview; the core recomputes it and
 * refuses `key_fingerprint_mismatch` unless the exact string matches (case and
 * whitespace are significant). Delegates to the same S13 trust lifecycle as
 * document-presented keys: official keys are a no-op, substitutions and revoked
 * keys refuse typed, and the device-only trust record is updated atomically.
 */
export async function trustManualPublisherKey(
  db: AppDrizzleDb,
  input: TrustManualPublisherKeyInput,
): Promise<AppResult<PublisherKeyTrustInfo>> {
  const parsed = parseManualPublisherKeyInput(input.input);
  if (!parsed.ok) return parsed;
  const recordResult = recordFromInput(parsed.value);
  if (!recordResult.ok) return recordResult;
  const record = recordResult.value;
  const fingerprintResult = await publisherKeyFingerprint(record, input.subtle);
  if (!fingerprintResult.ok) return fingerprintResult;
  const fingerprint = fingerprintResult.value;
  if (input.confirmedFingerprint !== fingerprint) {
    return err(
      keyTrustError(
        'extensions.catalog.key_fingerprint_mismatch',
        'The confirmed fingerprint does not match the presented publisher key.',
        {
          keyId: record.keyId,
          publisherId: record.publisherId,
          confirmedFingerprint: input.confirmedFingerprint,
          presentedFingerprint: fingerprint,
        },
      ),
    );
  }
  return trustCustomPublisherKey(db, {
    key: buildPublisherKeyTrustInfo(record, fingerprint, 'first-use'),
    ...(input.trustRoot !== undefined ? { trustRoot: input.trustRoot } : {}),
    ...(input.catalogKeys !== undefined ? { catalogKeys: input.catalogKeys } : {}),
    ...(input.now !== undefined ? { now: input.now } : {}),
    ...(input.subtle !== undefined ? { subtle: input.subtle } : {}),
  });
}
