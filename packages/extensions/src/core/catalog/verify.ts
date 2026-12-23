/**
 * Source catalogue verification. The order matters: size, bounded parse,
 * signature, format, channel, expiry, revision floor and only then content.
 * Every envelope problem refuses the whole catalogue with a typed error, so the
 * caller keeps what it had; a bad source entry hides only that source.
 */
import type { AppResult } from '@app/shared';
import { createAppError, err, isPlainObject, ok } from '@app/shared';
import { parseBoundedJson } from '@app/extensions-sdk';

import { OFFICIAL_CATALOG_TRUST_ROOT } from '../catalog-trust.js';
import {
  CATALOG_TRUST_FORMAT_VERSION,
  encodeBase64Url,
  toBufferSource,
  verifyEd25519Signature,
  verifySignedRecipeDescriptor,
  type CatalogTrustRoot,
  type PublisherKeyRecord,
} from '../registry-signatures.js';
import {
  SOURCE_CATALOG_PUBLIC_KEYS,
  type SourceCatalogKeys,
  type SourceCatalogPublicKey,
} from './public-keys.js';
import {
  catalogEnvelopeSchema,
  catalogSourceSchema,
  pausedReasonSchema,
  signedCatalogHeadSchema,
  SOURCE_CATALOG_FORMAT_VERSION,
  SOURCE_CATALOG_MAX_BYTES,
  sourceCatalogFloorSchema,
  type CatalogSource,
  type LocalizedText,
  type SourceCatalogChannel,
} from './schema.js';
import { sourceCatalogSigningText } from './signing.js';

/** The newest catalogue this device accepted on one channel. */
export interface SourceCatalogFloor {
  readonly revision: number;
  /** base64url SHA-256 of the signing text. */
  readonly digest: string;
  /** The catalogue key that signed it; its role decides who may replace it. */
  readonly keyId: string;
}

export interface SourceCatalogVerificationOptions {
  /** The app's own channel; a catalogue for another one is refused. */
  readonly channel: SourceCatalogChannel;
  /** Required, so a caller cannot forget it. `null` only when none was ever accepted. */
  readonly floor: SourceCatalogFloor | null;
  /** Defaults to the shipped catalogue keys. Only the list for `channel` is used. */
  readonly keys?: SourceCatalogKeys;
  readonly nowMs?: number;
  /** Injection seam for tests; defaults to globalThis.crypto.subtle. */
  readonly subtle?: SubtleCrypto | null;
}

export type VerifiedCatalogSource = CatalogSource & {
  /** The catalogue-listed family key that signed `descriptor`. */
  readonly publisherKey: PublisherKeyRecord;
};

export interface RejectedCatalogSource {
  readonly index: number;
  readonly id?: string;
  readonly code: string;
  readonly message: string;
}

export interface SourcePause {
  /** The owner's reason, or `null` when it cannot be read. */
  readonly reason: LocalizedText | null;
}

/**
 * What one entry says about its source, read without the rest of the entry. It may only
 * hold something back, never approve it: nothing in it was checked beyond the signature of
 * the catalogue. A digest that cannot be read is simply not listed.
 */
export interface CatalogClaim {
  /** The entry's id and its descriptor's, which differ only in a damaged entry. */
  readonly ids: readonly string[];
  /** `null` when it cannot be read; the claim then covers every publisher. */
  readonly publisherId: string | null;
  readonly digest: string | null;
  readonly webDigests: readonly string[];
  readonly pause: SourcePause | null;
}

export interface VerifiedSourceCatalog {
  readonly channel: SourceCatalogChannel;
  readonly revision: number;
  readonly issuedAt: string;
  readonly expiresAt?: string;
  /** Which catalogue key signed it. */
  readonly keyId: string;
  /** Family keys and revocations vouched for by this catalogue, and nothing else. */
  readonly trustRoot: CatalogTrustRoot;
  readonly sources: readonly VerifiedCatalogSource[];
  /**
   * One per entry, hidden ones included: whatever is wrong with an entry, it must not lift
   * the limits of its source.
   */
  readonly claims: readonly CatalogClaim[];
  /** Hidden entries, for diagnostics and for the publisher's own check. */
  readonly rejected: readonly RejectedCatalogSource[];
  /** Save this with the envelope and pass it to the next verification. */
  readonly floor: SourceCatalogFloor;
}

/** Bundled with the app, so no catalogue entry may claim it. */
const RESERVED_SOURCE_ID = 'mangadex';

function refuse(
  reason: string,
  message: string,
  details?: Readonly<Record<string, string | number>>,
) {
  return err(
    createAppError({
      code: `extensions.source_catalog.${reason}`,
      message,
      ...(details !== undefined ? { details } : {}),
    }),
  );
}

/** Verifies an exact envelope text. Use it on downloads and again on every cache load. */
export async function verifySourceCatalog(
  text: string,
  options: SourceCatalogVerificationOptions,
): Promise<AppResult<VerifiedSourceCatalog>> {
  const nowMs = options.nowMs ?? Date.now();
  if (!Number.isFinite(nowMs)) {
    return refuse('invalid', 'Catalogue verification time is invalid.');
  }
  const parsed = parseBoundedJson(text, SOURCE_CATALOG_MAX_BYTES);
  if (!parsed.ok) {
    return parsed.reason === 'too_large'
      ? refuse('too_large', 'The catalogue is larger than the supported size.')
      : refuse('invalid', 'The catalogue is not valid JSON.');
  }
  const keys = options.keys ?? SOURCE_CATALOG_PUBLIC_KEYS;
  const authentic = await authenticate(parsed.value, keys[options.channel], options.subtle);
  if (!authentic.ok) return authentic;
  const { document, formatVersion, key, digest } = authentic.value;

  if (formatVersion !== SOURCE_CATALOG_FORMAT_VERSION) {
    return refuse('format_unsupported', 'This catalogue needs a newer version of the app.', {
      formatVersion,
    });
  }
  const envelopeResult = catalogEnvelopeSchema.safeParse(document);
  if (!envelopeResult.success) {
    const issue = envelopeResult.error.issues[0];
    return refuse('invalid', `The catalogue is invalid: ${issue?.message ?? 'invalid value'}.`, {
      path: issue?.path.join('.') ?? '',
    });
  }
  const envelope = envelopeResult.data;
  if (envelope.channel !== options.channel) {
    return refuse('wrong_channel', 'The catalogue belongs to another release channel.', {
      channel: envelope.channel,
    });
  }
  if (envelope.expiresAt !== undefined && nowMs >= Date.parse(envelope.expiresAt)) {
    return refuse('expired', 'The catalogue has expired.', { expiresAt: envelope.expiresAt });
  }
  const allowed = checkFloor(options.floor, { revision: envelope.revision, digest, key }, options);
  if (!allowed.ok) return allowed;
  const conflict = findKeyConflict(envelope.publisherKeys);
  if (conflict !== undefined) {
    return refuse('key_conflict', 'The catalogue reuses a publisher key id.', { keyId: conflict });
  }

  const trustRoot: CatalogTrustRoot = {
    formatVersion: CATALOG_TRUST_FORMAT_VERSION,
    keys: envelope.publisherKeys,
    revokedKeys: envelope.revokedKeys,
    revokedDigests: envelope.revokedDigests,
  };
  const { sources, rejected } = await verifySources(
    envelope.sources,
    envelope.channel,
    trustRoot,
    nowMs,
    options.subtle,
  );
  return ok({
    channel: envelope.channel,
    revision: envelope.revision,
    issuedAt: envelope.issuedAt,
    ...(envelope.expiresAt !== undefined ? { expiresAt: envelope.expiresAt } : {}),
    keyId: key.keyId,
    trustRoot,
    sources,
    claims: envelope.sources.flatMap(readClaim),
    rejected,
    floor: { revision: envelope.revision, digest, keyId: key.keyId },
  });
}

interface AuthenticDocument {
  readonly document: Readonly<Record<string, unknown>>;
  readonly formatVersion: number;
  readonly key: SourceCatalogPublicKey;
  readonly digest: string;
}

/** Checks the signature over the whole document, unknown fields included. */
async function authenticate(
  document: unknown,
  keys: readonly SourceCatalogPublicKey[],
  injectedSubtle: SubtleCrypto | null | undefined,
): Promise<AppResult<AuthenticDocument>> {
  const head = signedCatalogHeadSchema.safeParse(document);
  if (!isPlainObject(document) || !head.success) {
    return refuse('invalid', 'The catalogue has no readable format, key id or signature.');
  }
  const { formatVersion, keyId, signature } = head.data;
  const key = keys.find((item) => item.keyId === keyId);
  if (key === undefined) {
    return refuse('key_unknown', 'The catalogue is not signed by a known key for this channel.', {
      keyId,
    });
  }
  const message = new TextEncoder().encode(sourceCatalogSigningText(document));
  const valid = await verifyEd25519Signature({
    publicKey: key.publicKey,
    signature,
    message,
    ...(injectedSubtle !== undefined ? { subtle: injectedSubtle } : {}),
  });
  if (!valid.ok) return valid;
  if (!valid.value) return refuse('signature_invalid', 'The catalogue signature is invalid.');
  const subtle = injectedSubtle ?? globalThis.crypto.subtle;
  const hash = await subtle.digest('SHA-256', toBufferSource(message));
  return ok({ document, formatVersion, key, digest: encodeBase64Url(new Uint8Array(hash)) });
}

/**
 * Reads a floor back from storage, where its type proves nothing. One signed by a key of
 * the other channel is damaged too: ignoring it would allow a rollback.
 */
export function readSourceCatalogFloor(
  stored: unknown,
  channel: SourceCatalogChannel,
  keys: SourceCatalogKeys = SOURCE_CATALOG_PUBLIC_KEYS,
): AppResult<SourceCatalogFloor> {
  const parsed = sourceCatalogFloorSchema.safeParse(stored);
  const other = channel === 'stable' ? 'nightly' : 'stable';
  if (!parsed.success || keys[other].some((item) => item.keyId === parsed.data.keyId)) {
    return refuse('floor_invalid', 'The saved catalogue revision is damaged.');
  }
  return ok(parsed.data);
}

/**
 * Refuses a catalogue older than the accepted one. The backup key replaces any
 * catalogue signed by the active key, whatever its revision, because a leaked
 * active key can sign the highest one. From then on the active key is refused.
 */
function checkFloor(
  stored: SourceCatalogFloor | null,
  incoming: Pick<SourceCatalogFloor, 'revision' | 'digest'> & {
    readonly key: SourceCatalogPublicKey;
  },
  options: Pick<SourceCatalogVerificationOptions, 'channel' | 'keys'>,
): AppResult<void> {
  if (stored === null) return ok(undefined);
  const keys = options.keys ?? SOURCE_CATALOG_PUBLIC_KEYS;
  const read = readSourceCatalogFloor(stored, options.channel, keys);
  if (!read.ok) return read;
  const floor = read.value;
  const floorKey = keys[options.channel].find((item) => item.keyId === floor.keyId);
  // This app version no longer trusts that key, so its revision counts for nothing.
  if (floorKey === undefined) return ok(undefined);
  if (floorKey.role !== incoming.key.role) {
    return incoming.key.role === 'backup'
      ? ok(undefined)
      : refuse('key_retired', 'The backup key has replaced the key that signed this catalogue.', {
          keyId: incoming.key.keyId,
        });
  }
  if (incoming.revision < floor.revision) {
    return refuse('revision_rollback', 'A newer catalogue was already accepted.', {
      incomingRevision: incoming.revision,
    });
  }
  if (incoming.revision === floor.revision && incoming.digest !== floor.digest) {
    return refuse('revision_conflict', 'Another catalogue already uses this revision.');
  }
  return ok(undefined);
}

/** A key id listed twice, or one that redefines a key shipped in the app. */
function findKeyConflict(keys: readonly PublisherKeyRecord[]): string | undefined {
  const seen = new Set<string>();
  for (const key of keys) {
    const shipped = OFFICIAL_CATALOG_TRUST_ROOT.keys.find((item) => item.keyId === key.keyId);
    if (
      seen.has(key.keyId) ||
      (shipped !== undefined &&
        (shipped.publicKey !== key.publicKey || shipped.publisherId !== key.publisherId))
    ) {
      return key.keyId;
    }
    seen.add(key.keyId);
  }
  return undefined;
}

function entryId(entry: unknown): string | undefined {
  return isPlainObject(entry) && typeof entry['id'] === 'string' ? entry['id'] : undefined;
}

function readClaim(entry: unknown): readonly CatalogClaim[] {
  if (!isPlainObject(entry)) return [];
  const descriptor = isPlainObject(entry['descriptor']) ? entry['descriptor'] : {};
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  const ids = [text(entry['id']), text(descriptor['providerId'])].filter((id) => id !== null);
  const releases: readonly unknown[] = Array.isArray(entry['webReleases'])
    ? entry['webReleases']
    : [];
  const reason = pausedReasonSchema.safeParse(entry['pausedReason']);
  return [
    {
      ids,
      publisherId: text(descriptor['publisherId']),
      digest: text(descriptor['digest']),
      webDigests: releases
        .map((release) => (isPlainObject(release) ? text(release['recipeDigest']) : null))
        .filter((digest) => digest !== null),
      pause: entry['status'] === 'paused' ? { reason: reason.data ?? null } : null,
    },
  ];
}

async function verifySources(
  entries: readonly unknown[],
  channel: SourceCatalogChannel,
  trustRoot: CatalogTrustRoot,
  nowMs: number,
  subtle: SubtleCrypto | null | undefined,
): Promise<Pick<VerifiedSourceCatalog, 'sources' | 'rejected'>> {
  const idCounts = new Map<string, number>();
  for (const entry of entries) {
    const id = entryId(entry);
    if (id !== undefined) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  }
  const results = await Promise.all(
    entries.map(async (entry) => {
      // Neither copy can be preferred safely, so a repeated id hides both.
      if ((idCounts.get(entryId(entry) ?? '') ?? 0) > 1) {
        return refuse('source_duplicate', 'More than one source uses this id.');
      }
      return verifySource(entry, channel, trustRoot, nowMs, subtle);
    }),
  );
  const sources: VerifiedCatalogSource[] = [];
  const rejected: RejectedCatalogSource[] = [];
  for (const [index, result] of results.entries()) {
    if (result.ok) {
      sources.push(result.value);
      continue;
    }
    const id = entryId(entries[index]);
    rejected.push({
      index,
      ...(id !== undefined ? { id } : {}),
      code: result.error.code,
      message: result.error.message,
    });
  }
  return { sources, rejected };
}

async function verifySource(
  entry: unknown,
  channel: SourceCatalogChannel,
  trustRoot: CatalogTrustRoot,
  nowMs: number,
  subtle: SubtleCrypto | null | undefined,
): Promise<AppResult<VerifiedCatalogSource>> {
  const parsed = catalogSourceSchema.safeParse(entry);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return refuse(
      'source_invalid',
      `Invalid at ${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'invalid value'}.`,
    );
  }
  const source = parsed.data;
  if (source.id === RESERVED_SOURCE_ID) {
    return refuse('source_reserved', 'This source id belongs to a source bundled with the app.');
  }
  if (source.id !== source.descriptor.providerId) {
    return refuse('source_mismatch', 'The source id does not match its signed descriptor.');
  }
  if (source.status === 'draft' && channel === 'stable') {
    return refuse('source_draft', 'Draft sources are not allowed on the stable channel.');
  }
  const verified = await verifySignedRecipeDescriptor(source.descriptor, {
    trustRoot,
    nowMs,
    ...(subtle !== undefined ? { subtle } : {}),
  });
  if (!verified.ok) return verified;
  const revoked = new Set(trustRoot.revokedDigests);
  return ok({
    ...source,
    webReleases: source.webReleases.filter((release) => !revoked.has(release.recipeDigest)),
    publisherKey: verified.value.key,
  });
}
