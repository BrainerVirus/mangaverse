/**
 * Signed descriptor and publisher authenticity (proposal §S13, §4
 * "Installation and provenance").
 *
 * A descriptor is signed with detached Ed25519 over a versioned canonical
 * signing payload: the `mangaverse.descriptor.v2` domain prefix, a newline and
 * the S9 canonical document text (sorted object keys at every depth, arrays in
 * place) with the `signature` field removed. The same canonicalization is used
 * by `@app/extensions-sdk` recipe digests and the gateway policy verifier, so
 * one document has one digest and one signature everywhere.
 *
 * Ed25519 is checked with WebCrypto (`crypto.subtle` raw key import and
 * verify), available in Node, Electron and modern browsers. When WebCrypto or
 * Ed25519 is unavailable this module refuses typed as
 * `extensions.catalog.crypto_unsupported`; it never skips verification or
 * downgrades a signed entry to an unsigned one.
 *
 * No private key is ever accepted or stored here: trust roots and device trust
 * state contain public keys, signatures and revision records only.
 */
import * as z from 'zod';
import type { AppResult } from '@app/shared';
import { createAppError, err, isPlainObject, isProviderDomainPattern, ok } from '@app/shared';
import {
  canonicalDocumentText,
  RECIPE_OPERATIONS,
  recipeDocumentDigest,
  type Recipe,
  type RecipeOperationName,
} from '@app/extensions-sdk';

export const DESCRIPTOR_FORMAT_VERSION = 2 as const;
export const CATALOG_TRUST_FORMAT_VERSION = 1 as const;
/** Domain separation for a signed descriptor (recipe, gateway or catalog entry). */
export const DESCRIPTOR_SIGNING_DOMAIN = 'mangaverse.descriptor.v2' as const;
/** Domain separation for a publisher key-rotation statement. */
export const KEY_ROTATION_SIGNING_DOMAIN = 'mangaverse.key-rotation.v1' as const;
/** Domain separation for the canonical publisher key fingerprint (TOFU pin). */
export const PUBLISHER_KEY_FINGERPRINT_DOMAIN = 'mangaverse.publisher-key.v1' as const;

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const FINGERPRINT_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const RECIPE_PERMISSIONS = ['network.http', 'storage.local'] as const;

export const identifierSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(IDENTIFIER_PATTERN, { error: 'must be a bounded identifier' });
const providerIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(PROVIDER_ID_PATTERN, { error: 'must be a provider slug' });
export const versionSchema = z
  .string()
  .regex(VERSION_PATTERN, { error: 'must be a three-part numeric version' });
export const digestSchema = z
  .string()
  .regex(DIGEST_PATTERN, { error: 'must be a lowercase SHA-256 hex digest' });
export const timestampSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => Number.isFinite(Date.parse(value)), { error: 'must be an ISO timestamp' });
const base64UrlBytesSchema = (byteLength: number) =>
  z
    .string()
    .min(1)
    .max(512)
    .refine((value) => base64UrlByteLength(value) === byteLength, {
      error: `must be base64url for ${byteLength} bytes`,
    });
const publicKeySchema = base64UrlBytesSchema(32);
export const signatureSchema = base64UrlBytesSchema(64);
const domainSchema = z
  .string()
  .min(1)
  .max(253)
  .refine(isProviderDomainPattern, { error: 'must be a bare hostname or *.wildcard' });
export const httpsLocatorSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine(
    (value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        url.username === '' &&
        url.password === '' &&
        url.hostname.length > 0
      );
    },
    { error: 'must be a public HTTPS locator without credentials' },
  );

const contentFlagsSchema = z.strictObject({
  nsfw: z.boolean(),
  suggestive: z.boolean(),
  violence: z.boolean(),
});

const rotatedFromSchema = z.strictObject({
  keyId: identifierSchema,
  signature: signatureSchema,
});

export const publisherKeyRecordSchema = z.strictObject({
  keyId: identifierSchema,
  publisherId: identifierSchema,
  algorithm: z.literal('Ed25519'),
  publicKey: publicKeySchema,
  status: z.enum(['active', 'revoked']),
  validFrom: timestampSchema.optional(),
  validUntil: timestampSchema.optional(),
  rotatedFrom: rotatedFromSchema.optional(),
});

/**
 * Strict manual-entry shape for a publisher public key: exactly the three
 * identity fields a user can type or paste, with no private or unknown fields
 * (algorithm Ed25519 and active status are fixed when building the record).
 */
export const manualPublisherKeyInputSchema = z.strictObject({
  publisherId: identifierSchema,
  keyId: identifierSchema,
  publicKey: publicKeySchema,
});

const PRIVATE_KEY_TEXT_PATTERN =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\bPRIVATE KEY\b|"?(?:privateKey|private_key|secretKey|secret_key|signingKey)"?\s*[:=]/i;
const PRIVATE_KEY_FIELD_PATTERN = /private|secret|seed|signing|passphrase/i;
const MANUAL_KEY_FIELDS = new Set(['publisherId', 'keyId', 'publicKey']);

function manualKeyError(
  message: string,
  details?: Readonly<Record<string, string | number | boolean | null>>,
) {
  return createAppError({
    code: 'extensions.catalog.publisher_key_invalid',
    message,
    ...(details !== undefined ? { details } : {}),
  });
}

/**
 * Parses manual publisher-key entry before any fingerprint is computed or
 * shown. Surrounding whitespace on the three fields is ignored; base64url case
 * is preserved exactly (it is canonical, not case-insensitive). Private key
 * material in any shape is refused typed and never echoed back.
 */
export function parseManualPublisherKeyInput(input: unknown): AppResult<ManualPublisherKeyInput> {
  if (!isPlainObject(input)) {
    return err(
      manualKeyError(
        'Enter a publisherId, keyId and a 32-byte Ed25519 public key in canonical base64url.',
      ),
    );
  }
  const entries = Object.entries(input);
  const hasPrivateField = entries.some(
    ([key]) => !MANUAL_KEY_FIELDS.has(key) && PRIVATE_KEY_FIELD_PATTERN.test(key),
  );
  const hasPrivateText = entries.some(
    ([, value]) => typeof value === 'string' && PRIVATE_KEY_TEXT_PATTERN.test(value),
  );
  if (hasPrivateField || hasPrivateText) {
    return err(
      manualKeyError(
        'Private key material is never accepted or stored. Enter only a publisher public key.',
        { reason: 'private_key_material' },
      ),
    );
  }
  const unknownKey = entries.find(([key]) => !MANUAL_KEY_FIELDS.has(key))?.[0];
  if (unknownKey !== undefined) {
    return err(
      manualKeyError(
        'Only publisherId, keyId and publicKey are accepted; unknown fields are refused.',
        { reason: 'unknown_field' },
      ),
    );
  }
  const normalized = {
    publisherId:
      typeof input['publisherId'] === 'string' ? input['publisherId'].trim() : input['publisherId'],
    keyId: typeof input['keyId'] === 'string' ? input['keyId'].trim() : input['keyId'],
    publicKey:
      typeof input['publicKey'] === 'string' ? input['publicKey'].trim() : input['publicKey'],
  };
  const parsed = manualPublisherKeyInputSchema.safeParse(normalized);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.join('.') ?? '';
    return err(
      manualKeyError(
        path.length > 0
          ? `Publisher key is invalid at ${path}: ${issue?.message ?? 'invalid value'}. Enter bounded identifiers and canonical base64url for a 32-byte Ed25519 public key; public keys only.`
          : 'Publisher key is invalid. Enter bounded identifiers and canonical base64url for a 32-byte Ed25519 public key; public keys only.',
      ),
    );
  }
  const decoded = decodeBase64Url(parsed.data.publicKey);
  if (
    decoded === null ||
    decoded.length !== 32 ||
    encodeBase64Url(decoded) !== parsed.data.publicKey
  ) {
    return err(
      manualKeyError('Public key must be canonical base64url for exactly 32 bytes (Ed25519).'),
    );
  }
  return ok(parsed.data);
}

export type ManualPublisherKeyInput = z.output<typeof manualPublisherKeyInputSchema>;

const fingerprintSchema = z
  .string()
  .regex(FINGERPRINT_PATTERN, { error: 'must be a base64url SHA-256 key fingerprint' });

export const catalogKeyPinSchema = z
  .strictObject({
    publisherId: identifierSchema,
    keyId: identifierSchema,
    record: publisherKeyRecordSchema,
    fingerprint: fingerprintSchema,
    trusted: z.boolean(),
    firstSeenAt: timestampSchema,
    verifiedAt: timestampSchema.optional(),
    rotatedFromKeyId: identifierSchema.optional(),
  })
  .refine((pin) => pin.record.keyId === pin.keyId && pin.record.publisherId === pin.publisherId, {
    error: 'key pin record must match its publisher and key id',
  });

export const catalogTrustRootSchema = z.strictObject({
  formatVersion: z.literal(CATALOG_TRUST_FORMAT_VERSION),
  keys: z.array(publisherKeyRecordSchema).max(64),
  revokedKeys: z.array(identifierSchema).max(128).optional(),
  revokedDigests: z.array(digestSchema).max(128).optional(),
});

export const signedRecipeDescriptorSchema = z.strictObject({
  formatVersion: z.literal(DESCRIPTOR_FORMAT_VERSION),
  descriptorType: z.literal('recipe'),
  registryId: identifierSchema,
  publisherId: identifierSchema,
  providerId: providerIdSchema,
  version: versionSchema,
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  keyId: identifierSchema,
  digest: digestSchema,
  artifactLocator: httpsLocatorSchema,
  minHostVersion: versionSchema.optional(),
  validFrom: timestampSchema.optional(),
  validUntil: timestampSchema.optional(),
  declaredDomains: z.array(domainSchema).min(1).max(32),
  permissions: z.array(identifierSchema).min(1).max(16),
  operations: z.array(z.enum(RECIPE_OPERATIONS)).min(1).max(RECIPE_OPERATIONS.length),
  languages: z.array(z.string().min(1).max(35)).min(1).max(64),
  contentFlags: contentFlagsSchema,
  signature: signatureSchema,
});

export type PublisherKeyRecord = z.output<typeof publisherKeyRecordSchema>;
export type CatalogTrustRoot = z.output<typeof catalogTrustRootSchema>;
export type SignedRecipeDescriptor = z.output<typeof signedRecipeDescriptorSchema>;
export type CatalogKeyPin = z.output<typeof catalogKeyPinSchema>;

export interface CatalogRevisionRecord {
  readonly publisherId: string;
  readonly providerId: string;
  readonly descriptorType: 'recipe';
  readonly revision: number;
  readonly digest: string;
}

export interface CatalogRegistryTrust {
  /** SHA-256 fingerprint of the canonical registry identity/publisher data. */
  readonly fingerprint: string;
  /** False after first import; true only after explicit out-of-band verification. */
  readonly trusted: boolean;
}

export type PublisherKeyTrustStatus =
  | 'official'
  | 'trusted-custom'
  | 'pinned-unverified'
  | 'first-use';

export interface PublisherKeyTrustInfo {
  readonly publisherId: string;
  readonly keyId: string;
  readonly algorithm: 'Ed25519';
  readonly publicKey: string;
  /** Full base64url(SHA-256(canonical key identity)) fingerprint (43 chars). */
  readonly fingerprint: string;
  /** Truncated 128-bit display fingerprint in 4-character groups for OOB comparison. */
  readonly displayFingerprint: string;
  readonly status: PublisherKeyTrustStatus;
  /** Public key record only; never private key material. */
  readonly record: PublisherKeyRecord;
  readonly trusted: boolean;
  readonly firstSeenAt?: string;
  readonly verifiedAt?: string;
  readonly rotatedFromKeyId?: string;
}

export interface CatalogTrustState {
  readonly formatVersion: 1;
  readonly revisions: Readonly<Record<string, CatalogRevisionRecord>>;
  readonly revokedKeyIds: readonly string[];
  readonly revokedDigests: readonly string[];
  readonly revokedKeyFingerprints: readonly string[];
  /** Explicitly out-of-band trusted custom publisher keys (public keys only). */
  readonly customKeys: readonly PublisherKeyRecord[];
  /** First-import TOFU pins keyed by `publisherId/keyId` (unverified or OOB-trusted). */
  readonly pinnedKeys: Readonly<Record<string, CatalogKeyPin>>;
  /** First-import records for custom registries. */
  readonly registries: Readonly<Record<string, CatalogRegistryTrust>>;
}

const revisionRecordSchema = z.strictObject({
  publisherId: identifierSchema,
  providerId: providerIdSchema,
  descriptorType: z.literal('recipe'),
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  digest: digestSchema,
});
const registryTrustSchema = z.strictObject({
  fingerprint: digestSchema,
  trusted: z.boolean(),
});
export const catalogTrustStateSchema = z.strictObject({
  formatVersion: z.literal(CATALOG_TRUST_FORMAT_VERSION),
  revisions: z.record(z.string().min(1).max(300), revisionRecordSchema),
  revokedKeyIds: z.array(identifierSchema).max(256),
  revokedDigests: z.array(digestSchema).max(256),
  revokedKeyFingerprints: z.array(fingerprintSchema).max(256).default([]),
  customKeys: z.array(publisherKeyRecordSchema).max(64),
  pinnedKeys: z.record(z.string().min(1).max(300), catalogKeyPinSchema).default({}),
  registries: z.record(z.string().max(2048), registryTrustSchema),
});

export interface CatalogVerificationOptions {
  readonly trustRoot: CatalogTrustRoot;
  readonly trustState?: CatalogTrustState;
  readonly nowMs?: number;
  /** Injection seam for tests; defaults to globalThis.crypto.subtle. */
  readonly subtle?: SubtleCrypto | null;
  /**
   * Public key records presented by a registry document or signed install
   * envelope. They never make a key trusted: an unknown key is verified against
   * the presented record only for a first-use pin (custom desktop TOFU).
   */
  readonly presentedKeys?: readonly PublisherKeyRecord[];
}

export interface VerifiedRecipeDescriptor {
  readonly descriptor: SignedRecipeDescriptor;
  readonly key: PublisherKeyRecord;
  readonly trustState: CatalogTrustState;
  readonly keyTrust: PublisherKeyTrustInfo;
  readonly keyFingerprint: string;
  readonly keyFingerprintDisplay: string;
  /** True only on the verification that recorded a fresh first-use pin. */
  readonly requiresKeyTrustPrompt: boolean;
}

export interface KeyRotationStatement {
  readonly formatVersion: 1;
  readonly descriptorType: 'key-rotation';
  readonly publisherId: string;
  readonly previousKeyId: string;
  readonly nextKeyId: string;
  readonly nextPublicKey: string;
}

export function emptyCatalogTrustState(): CatalogTrustState {
  return {
    formatVersion: CATALOG_TRUST_FORMAT_VERSION,
    revisions: {},
    revokedKeyIds: [],
    revokedDigests: [],
    revokedKeyFingerprints: [],
    customKeys: [],
    pinnedKeys: {},
    registries: {},
  };
}

export function validateCatalogTrustState(input: unknown): AppResult<CatalogTrustState> {
  const parsed = catalogTrustStateSchema.safeParse(input);
  if (!parsed.success) {
    return err(
      createAppError({
        code: 'extensions.catalog.trust_state_invalid',
        message: 'Stored catalog trust state is invalid; signed installs remain refused.',
      }),
    );
  }
  return ok(parsed.data);
}

export function validateCatalogTrustRoot(input: unknown): AppResult<CatalogTrustRoot> {
  const parsed = catalogTrustRootSchema.safeParse(input);
  if (!parsed.success) {
    return err(
      createAppError({
        code: 'extensions.catalog.trust_root_invalid',
        message: 'Publisher trust root is invalid.',
      }),
    );
  }
  return ok(parsed.data);
}

export function parseSignedRecipeDescriptor(input: unknown): AppResult<SignedRecipeDescriptor> {
  if (isPlainObject(input) && (input['signature'] === undefined || input['signature'] === '')) {
    return err(
      createAppError({
        code: 'extensions.catalog.signature_required',
        message: 'A signed descriptor requires a publisher signature.',
      }),
    );
  }
  const parsed = signedRecipeDescriptorSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.join('.') ?? '';
    return err(
      createAppError({
        code: 'extensions.catalog.descriptor_invalid',
        message:
          path.length > 0
            ? `Signed descriptor is invalid at ${path}: ${issue?.message ?? 'invalid value'}.`
            : 'Signed descriptor is invalid.',
        details: { path },
      }),
    );
  }
  return ok(parsed.data);
}

function base64UrlByteLength(value: string): number | undefined {
  if (value.length === 0 || !BASE64URL_PATTERN.test(value)) return undefined;
  const remainder = value.length % 4;
  if (remainder === 1) return undefined;
  return Math.floor((value.length * 6) / 8);
}

function decodeBase64Url(value: string): Uint8Array | null {
  if (value.length === 0 || !BASE64URL_PATTERN.test(value) || value.length % 4 === 1) return null;
  const out: number[] = [];
  let accumulator = 0;
  let bits = 0;
  for (const char of value) {
    const index = BASE64URL_ALPHABET.indexOf(char);
    if (index < 0) return null;
    accumulator = (accumulator << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((accumulator >> bits) & 0xff);
    }
  }
  if (bits > 0) {
    const mask = (1 << bits) - 1;
    if ((accumulator & mask) !== 0) return null;
  }
  return Uint8Array.from(out);
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index] ?? 0;
    const b1 = bytes[index + 1];
    const b2 = bytes[index + 2];
    out += BASE64URL_ALPHABET.charAt(b0 >> 2);
    out += BASE64URL_ALPHABET.charAt(((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4));
    if (b1 === undefined) break;
    out += BASE64URL_ALPHABET.charAt(((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6));
    if (b2 === undefined) break;
    out += BASE64URL_ALPHABET.charAt(b2 & 0x3f);
  }
  return out;
}

function domainPrefix(domain: string, payload: unknown): string {
  return `${domain}\n${canonicalDocumentText(payload)}`;
}

/**
 * Canonical publisher key identity text: domain-separated JCS over the public
 * key identity fields only (`algorithm`, `keyId`, `publicKey`, `publisherId`).
 * Validity windows and rotation statements are not part of the key identity;
 * they change independently and are verified by the rotation chain.
 */
export function publisherKeyFingerprintText(
  record: Pick<PublisherKeyRecord, 'algorithm' | 'keyId' | 'publicKey' | 'publisherId'>,
): string {
  return domainPrefix(PUBLISHER_KEY_FINGERPRINT_DOMAIN, {
    algorithm: record.algorithm,
    keyId: record.keyId,
    publicKey: record.publicKey,
    publisherId: record.publisherId,
  });
}

export function publisherKeyFingerprintBytes(
  record: Pick<PublisherKeyRecord, 'algorithm' | 'keyId' | 'publicKey' | 'publisherId'>,
): Uint8Array {
  return new TextEncoder().encode(publisherKeyFingerprintText(record));
}

/** Full fingerprint: base64url(SHA-256(canonical key identity bytes)). */
export function publisherKeyFingerprint(
  record: Pick<PublisherKeyRecord, 'algorithm' | 'keyId' | 'publicKey' | 'publisherId'>,
  subtleOption?: SubtleCrypto | null,
): Promise<AppResult<string>> {
  const subtle =
    subtleOption === undefined ? globalThis.crypto?.subtle : (subtleOption ?? undefined);
  if (subtle === undefined || typeof subtle.digest !== 'function') {
    return Promise.resolve(
      err(
        catalogError(
          'extensions.catalog.crypto_unsupported',
          'SHA-256 key fingerprinting is not supported by this runtime.',
        ),
      ),
    );
  }
  return subtle.digest('SHA-256', toBufferSource(publisherKeyFingerprintBytes(record))).then(
    (hash): AppResult<string> => ok(encodeBase64Url(new Uint8Array(hash))),
    (): AppResult<string> =>
      err(
        catalogError(
          'extensions.catalog.crypto_unsupported',
          'SHA-256 key fingerprinting is not supported by this runtime.',
        ),
      ),
  );
}

/**
 * Display form for out-of-band comparison: truncated to 128 bits (16 bytes) and
 * grouped in 4-character chunks. The full fingerprint stays persisted.
 */
export function displayPublisherKeyFingerprint(fingerprint: string): string {
  const bytes = decodeBase64Url(fingerprint);
  if (bytes === null) return fingerprint;
  const display = encodeBase64Url(bytes.slice(0, 16));
  const groups = display.match(/.{1,4}/g);
  return groups === null ? display : groups.join(' ');
}

/** Device trust state key for one publisher key (`publisherId/keyId`). */
export function catalogKeyPinId(publisherId: string, keyId: string): string {
  return `${publisherId}/${keyId}`;
}

export function buildPublisherKeyTrustInfo(
  record: PublisherKeyRecord,
  fingerprint: string,
  status: PublisherKeyTrustStatus,
  pin?: CatalogKeyPin,
): PublisherKeyTrustInfo {
  return {
    publisherId: record.publisherId,
    keyId: record.keyId,
    algorithm: record.algorithm,
    publicKey: record.publicKey,
    fingerprint,
    displayFingerprint: displayPublisherKeyFingerprint(fingerprint),
    status,
    record,
    trusted: status === 'official' || status === 'trusted-custom',
    ...(pin !== undefined
      ? {
          firstSeenAt: pin.firstSeenAt,
          ...(pin.verifiedAt !== undefined ? { verifiedAt: pin.verifiedAt } : {}),
          ...(pin.rotatedFromKeyId !== undefined ? { rotatedFromKeyId: pin.rotatedFromKeyId } : {}),
        }
      : {}),
  };
}

/** Canonical signing text for a descriptor object (the `signature` field removed). */
export function descriptorSigningText(descriptor: Record<string, unknown>): string {
  const { signature: _signature, ...signed } = descriptor;
  return domainPrefix(DESCRIPTOR_SIGNING_DOMAIN, signed);
}

export function keyRotationSigningText(statement: KeyRotationStatement): string {
  return domainPrefix(KEY_ROTATION_SIGNING_DOMAIN, statement);
}

/** Domain separated canonical bytes for a descriptor; exported for goldens/tests. */
export function descriptorSigningBytes(descriptor: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(descriptorSigningText(descriptor));
}

export function keyRotationSigningBytes(statement: KeyRotationStatement): Uint8Array {
  return new TextEncoder().encode(keyRotationSigningText(statement));
}

/** Copy bytes into a fresh ArrayBuffer so WebCrypto's BufferSource types are exact. */
export function toBufferSource(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function catalogError(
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

function parseTimestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function isWithinWindow(
  validFrom: string | undefined,
  validUntil: string | undefined,
  nowMs: number,
): 'ok' | 'not_yet_valid' | 'expired' | 'invalid' {
  if (validFrom !== undefined) {
    const from = parseTimestamp(validFrom);
    if (!Number.isFinite(from)) return 'invalid';
    if (nowMs < from) return 'not_yet_valid';
  }
  if (validUntil !== undefined) {
    const until = parseTimestamp(validUntil);
    if (!Number.isFinite(until)) return 'invalid';
    if (nowMs >= until) return 'expired';
  }
  return 'ok';
}

type Ed25519Check =
  | { readonly ok: true; readonly valid: boolean }
  | { readonly ok: false; readonly unsupported: boolean };

function verifyEd25519Bytes(
  publicKey: string,
  signature: string,
  message: Uint8Array,
  subtleOption?: SubtleCrypto | null,
): Promise<Ed25519Check> {
  const publicKeyBytes = decodeBase64Url(publicKey);
  const signatureBytes = decodeBase64Url(signature);
  if (publicKeyBytes === null || publicKeyBytes.length !== 32) {
    return Promise.resolve({ ok: true, valid: false });
  }
  if (signatureBytes === null || signatureBytes.length !== 64) {
    return Promise.resolve({ ok: true, valid: false });
  }
  const subtle =
    subtleOption === undefined ? globalThis.crypto?.subtle : (subtleOption ?? undefined);
  if (subtle === undefined || typeof subtle.importKey !== 'function') {
    return Promise.resolve({ ok: false, unsupported: true });
  }
  const algorithm = { name: 'Ed25519' } as unknown as AlgorithmIdentifier;
  return subtle
    .importKey('raw', toBufferSource(publicKeyBytes), algorithm, false, ['verify'])
    .then((key) =>
      subtle.verify(algorithm, key, toBufferSource(signatureBytes), toBufferSource(message)).then(
        (valid): Ed25519Check => ({ ok: true, valid }),
        (): Ed25519Check => ({ ok: true, valid: false }),
      ),
    )
    .then(
      (result) => result,
      (error: unknown): Ed25519Check => {
        const name =
          typeof error === 'object' && error !== null && 'name' in error
            ? (error as { readonly name?: unknown }).name
            : undefined;
        return { ok: false, unsupported: name === 'NotSupportedError' };
      },
    );
}

/** Verifies a raw Ed25519 signature over arbitrary message bytes via WebCrypto. */
export function verifyEd25519Signature(input: {
  readonly publicKey: string;
  readonly signature: string;
  readonly message: Uint8Array;
  readonly subtle?: SubtleCrypto | null;
}): Promise<AppResult<boolean>> {
  return verifyEd25519Bytes(input.publicKey, input.signature, input.message, input.subtle).then(
    (check): AppResult<boolean> => {
      if (!check.ok) {
        return err(
          catalogError(
            'extensions.catalog.crypto_unsupported',
            'Ed25519 verification is not supported by this runtime.',
          ),
        );
      }
      return ok(check.valid);
    },
  );
}

function revisionFloorKey(publisherId: string, providerId: string): string {
  return `${publisherId}/${providerId}`;
}

async function resolvePublisherKey(
  keyId: string,
  keys: ReadonlyMap<string, PublisherKeyRecord>,
  revokedKeyIds: ReadonlySet<string>,
  nowMs: number,
  subtleOption: SubtleCrypto | null | undefined,
  visited: ReadonlySet<string>,
  depth: number,
): Promise<AppResult<PublisherKeyRecord>> {
  if (depth > 8 || visited.has(keyId)) {
    return err(
      catalogError(
        'extensions.catalog.key_rotation_invalid',
        'Publisher key rotation chain is invalid or cyclic.',
      ),
    );
  }
  const record = keys.get(keyId);
  if (record === undefined) {
    return err(
      catalogError('extensions.catalog.key_unknown', 'The descriptor key id is not trusted.', {
        keyId,
      }),
    );
  }
  if (record.status === 'revoked' || revokedKeyIds.has(keyId)) {
    return err(
      catalogError('extensions.catalog.key_revoked', 'The publisher key has been revoked.', {
        keyId,
      }),
    );
  }
  const window = isWithinWindow(record.validFrom, record.validUntil, nowMs);
  if (window === 'not_yet_valid') {
    return err(
      catalogError('extensions.catalog.key_not_yet_valid', 'The publisher key is not yet valid.', {
        keyId,
      }),
    );
  }
  if (window === 'expired') {
    return err(
      catalogError('extensions.catalog.key_expired', 'The publisher key has expired.', { keyId }),
    );
  }
  if (window === 'invalid') {
    return err(
      catalogError('extensions.catalog.trust_root_invalid', 'Publisher key validity is malformed.'),
    );
  }
  if (record.rotatedFrom !== undefined) {
    const previous = await resolvePublisherKey(
      record.rotatedFrom.keyId,
      keys,
      revokedKeyIds,
      nowMs,
      subtleOption,
      new Set([...visited, keyId]),
      depth + 1,
    );
    if (!previous.ok) return previous;
    if (previous.value.publisherId !== record.publisherId) {
      return err(
        catalogError(
          'extensions.catalog.key_publisher_mismatch',
          'A rotated key must keep the same publisher.',
        ),
      );
    }
    const statement: KeyRotationStatement = {
      formatVersion: 1,
      descriptorType: 'key-rotation',
      publisherId: record.publisherId,
      previousKeyId: previous.value.keyId,
      nextKeyId: record.keyId,
      nextPublicKey: record.publicKey,
    };
    const check = await verifyEd25519Bytes(
      previous.value.publicKey,
      record.rotatedFrom.signature,
      keyRotationSigningBytes(statement),
      subtleOption,
    );
    if (!check.ok) {
      return err(
        catalogError(
          'extensions.catalog.crypto_unsupported',
          'Ed25519 verification is not supported by this runtime.',
        ),
      );
    }
    if (!check.valid) {
      return err(
        catalogError(
          'extensions.catalog.key_rotation_invalid',
          'Publisher key rotation is not signed by the previous trusted key.',
        ),
      );
    }
  }
  return ok(record);
}

function mergeBaseKeys(
  root: CatalogTrustRoot,
  state: CatalogTrustState,
): AppResult<Map<string, PublisherKeyRecord>> {
  const keys = new Map<string, PublisherKeyRecord>();
  const official = new Set<PublisherKeyRecord>(root.keys);
  const pinnedRecords = Object.values(state.pinnedKeys).map((pin) => pin.record);
  for (const key of [...root.keys, ...state.customKeys, ...pinnedRecords]) {
    const existing = keys.get(key.keyId);
    if (existing !== undefined) {
      // The device pinned this very key before it became official; the official record wins.
      if (
        official.has(existing) &&
        !official.has(key) &&
        key.status === 'active' &&
        existing.publisherId === key.publisherId &&
        existing.algorithm === key.algorithm &&
        existing.publicKey === key.publicKey
      ) {
        continue;
      }
      if (canonicalDocumentText(existing) !== canonicalDocumentText(key)) {
        return err(
          catalogError(
            'extensions.catalog.key_conflict',
            'Conflicting records use one publisher key id.',
            {
              keyId: key.keyId,
            },
          ),
        );
      }
      continue;
    }
    keys.set(key.keyId, key);
  }
  return ok(keys);
}

async function validatePinnedKeyRecords(
  state: CatalogTrustState,
  subtleOption: SubtleCrypto | null | undefined,
): Promise<AppResult<void>> {
  for (const [pinId, pin] of Object.entries(state.pinnedKeys)) {
    if (
      pinId !== catalogKeyPinId(pin.publisherId, pin.keyId) ||
      pin.record.keyId !== pin.keyId ||
      pin.record.publisherId !== pin.publisherId
    ) {
      return err(
        catalogError(
          'extensions.catalog.trust_state_invalid',
          'Stored catalog trust state is invalid; signed installs remain refused.',
        ),
      );
    }
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- pins are bounded (<=64) and each fingerprint is checked before any key trust decision.
    const fingerprint = await publisherKeyFingerprint(pin.record, subtleOption);
    if (!fingerprint.ok) return fingerprint;
    if (fingerprint.value !== pin.fingerprint) {
      return err(
        catalogError(
          'extensions.catalog.trust_state_invalid',
          'Stored catalog trust state is invalid; signed installs remain refused.',
        ),
      );
    }
  }
  return ok(undefined);
}

function validatePresentedKeys(input: unknown): AppResult<PublisherKeyRecord[]> {
  if (input === undefined) return ok([]);
  if (!Array.isArray(input)) {
    return err(
      catalogError(
        'extensions.catalog.publisher_key_invalid',
        'Presented publisher keys must be an array of public key records.',
      ),
    );
  }
  if (input.length > 64) {
    return err(
      catalogError(
        'extensions.catalog.publisher_key_invalid',
        'Presented publisher keys exceed the supported bound.',
      ),
    );
  }
  const keys: PublisherKeyRecord[] = [];
  for (const raw of input) {
    const parsed = publisherKeyRecordSchema.safeParse(raw);
    if (!parsed.success) {
      return err(
        catalogError(
          'extensions.catalog.publisher_key_invalid',
          'A presented publisher key record is invalid.',
        ),
      );
    }
    keys.push(parsed.data);
  }
  return ok(keys);
}

async function rejectPresentedKeySubstitution(
  baseKeys: ReadonlyMap<string, PublisherKeyRecord>,
  presentedKeys: readonly PublisherKeyRecord[],
  subtleOption: SubtleCrypto | null | undefined,
): Promise<AppResult<void>> {
  for (const presented of presentedKeys) {
    const existing = baseKeys.get(presented.keyId);
    if (existing === undefined) continue;
    if (existing.publisherId !== presented.publisherId) {
      return err(
        catalogError(
          'extensions.catalog.key_conflict',
          'Conflicting records use one publisher key id.',
          { keyId: presented.keyId },
        ),
      );
    }
    if (existing.algorithm === presented.algorithm && existing.publicKey === presented.publicKey) {
      continue;
    }
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- bounded presented key list; refuse on the first mismatch with both fingerprints.
    const pinnedFingerprint = await publisherKeyFingerprint(existing, subtleOption);
    if (!pinnedFingerprint.ok) return pinnedFingerprint;
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- bounded presented key list; refuse on the first mismatch with both fingerprints.
    const presentedFingerprint = await publisherKeyFingerprint(presented, subtleOption);
    if (!presentedFingerprint.ok) return presentedFingerprint;
    return err(
      catalogError(
        'extensions.catalog.key_substitution',
        'The presented publisher key does not match the pinned fingerprint. Possible key substitution (man-in-the-middle); the key was refused.',
        {
          keyId: presented.keyId,
          publisherId: presented.publisherId,
          pinnedFingerprint: pinnedFingerprint.value,
          presentedFingerprint: presentedFingerprint.value,
        },
      ),
    );
  }
  return ok(undefined);
}

function mergeKeysWithPresented(
  baseKeys: ReadonlyMap<string, PublisherKeyRecord>,
  presentedKeys: readonly PublisherKeyRecord[],
): AppResult<{
  readonly keys: Map<string, PublisherKeyRecord>;
  readonly presentedById: Map<string, PublisherKeyRecord>;
}> {
  const keys = new Map(baseKeys);
  const presentedById = new Map<string, PublisherKeyRecord>();
  for (const presented of presentedKeys) {
    const existing = keys.get(presented.keyId);
    if (existing !== undefined) {
      if (existing.publisherId !== presented.publisherId) {
        return err(
          catalogError(
            'extensions.catalog.key_conflict',
            'Conflicting records use one publisher key id.',
            { keyId: presented.keyId },
          ),
        );
      }
      if (
        existing.algorithm === presented.algorithm &&
        existing.publicKey === presented.publicKey
      ) {
        // Same key identity as a trusted/pinned record: the stored record is authoritative.
        continue;
      }
      return err(
        catalogError(
          'extensions.catalog.key_conflict',
          'Conflicting records use one publisher key id.',
          { keyId: presented.keyId },
        ),
      );
    }
    const earlier = presentedById.get(presented.keyId);
    if (earlier !== undefined) {
      if (canonicalDocumentText(earlier) !== canonicalDocumentText(presented)) {
        return err(
          catalogError(
            'extensions.catalog.key_conflict',
            'Conflicting records use one publisher key id.',
            { keyId: presented.keyId },
          ),
        );
      }
      continue;
    }
    presentedById.set(presented.keyId, presented);
    keys.set(presented.keyId, presented);
  }
  return ok({ keys, presentedById });
}

function keyTrustFromBase(
  trustRoot: CatalogTrustRoot,
  trustState: CatalogTrustState,
  key: PublisherKeyRecord,
): { readonly status: PublisherKeyTrustStatus; readonly trusted: boolean } {
  const official = trustRoot.keys.some(
    (candidate) =>
      candidate.keyId === key.keyId &&
      canonicalDocumentText(candidate) === canonicalDocumentText(key),
  );
  if (official) return { status: 'official', trusted: true };
  const custom = trustState.customKeys.some(
    (candidate) =>
      candidate.keyId === key.keyId &&
      candidate.publisherId === key.publisherId &&
      candidate.publicKey === key.publicKey,
  );
  const pin = trustState.pinnedKeys[catalogKeyPinId(key.publisherId, key.keyId)];
  if (pin !== undefined && pin.trusted) return { status: 'trusted-custom', trusted: true };
  if (custom) return { status: 'trusted-custom', trusted: true };
  if (pin !== undefined) return { status: 'pinned-unverified', trusted: false };
  return { status: 'pinned-unverified', trusted: false };
}

async function assertChainFingerprintsNotRevoked(
  record: PublisherKeyRecord,
  keys: ReadonlyMap<string, PublisherKeyRecord>,
  revokedFingerprints: readonly string[],
  subtleOption: SubtleCrypto | null | undefined,
): Promise<AppResult<void>> {
  if (revokedFingerprints.length === 0) return ok(undefined);
  const revoked = new Set(revokedFingerprints);
  let current: PublisherKeyRecord | undefined = record;
  const visited = new Set<string>();
  for (let depth = 0; depth < 9 && current !== undefined; depth += 1) {
    if (visited.has(current.keyId)) break;
    visited.add(current.keyId);
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- bounded rotation chain (<=9); refuse on the first revoked fingerprint.
    const fingerprint = await publisherKeyFingerprint(current, subtleOption);
    if (!fingerprint.ok) return fingerprint;
    if (revoked.has(fingerprint.value)) {
      return err(
        catalogError('extensions.catalog.key_revoked', 'The publisher key has been revoked.', {
          keyId: current.keyId,
        }),
      );
    }
    const rotationKeyId: string | undefined = current.rotatedFrom?.keyId;
    current = rotationKeyId === undefined ? undefined : keys.get(rotationKeyId);
  }
  return ok(undefined);
}

function rotationChainAnchor(
  record: PublisherKeyRecord,
  keys: ReadonlyMap<string, PublisherKeyRecord>,
): AppResult<PublisherKeyRecord> {
  let current = record;
  const visited = new Set<string>();
  for (let depth = 0; depth < 9; depth += 1) {
    if (visited.has(current.keyId)) {
      return err(
        catalogError(
          'extensions.catalog.key_rotation_invalid',
          'Publisher key rotation chain is invalid or cyclic.',
        ),
      );
    }
    visited.add(current.keyId);
    if (current.rotatedFrom === undefined) return ok(current);
    const previous = keys.get(current.rotatedFrom.keyId);
    if (previous === undefined) {
      return err(
        catalogError('extensions.catalog.key_unknown', 'The descriptor key id is not trusted.', {
          keyId: current.rotatedFrom.keyId,
        }),
      );
    }
    current = previous;
  }
  return err(
    catalogError(
      'extensions.catalog.key_rotation_invalid',
      'Publisher key rotation chain is invalid or cyclic.',
    ),
  );
}

async function verifyRecipeDescriptorWithOptions(
  descriptor: SignedRecipeDescriptor,
  options: CatalogVerificationOptions,
): Promise<AppResult<VerifiedRecipeDescriptor>> {
  const rootResult = validateCatalogTrustRoot(options.trustRoot);
  if (!rootResult.ok) return rootResult;
  const trustRoot = rootResult.value;
  let trustState: CatalogTrustState;
  if (options.trustState === undefined) {
    trustState = emptyCatalogTrustState();
  } else {
    const stateResult = validateCatalogTrustState(options.trustState);
    if (!stateResult.ok) return stateResult;
    trustState = stateResult.value;
  }
  const nowMs = options.nowMs ?? Date.now();
  if (!Number.isFinite(nowMs)) {
    return err(
      catalogError(
        'extensions.catalog.descriptor_invalid',
        'Descriptor verification time is invalid.',
      ),
    );
  }
  const presentedResult = validatePresentedKeys(options.presentedKeys);
  if (!presentedResult.ok) return presentedResult;
  const presentedKeys = presentedResult.value;
  const pinCheck = await validatePinnedKeyRecords(trustState, options.subtle);
  if (!pinCheck.ok) return pinCheck;

  const revokedDigests = new Set([
    ...(trustRoot.revokedDigests ?? []),
    ...trustState.revokedDigests,
  ]);
  if (revokedDigests.has(descriptor.digest)) {
    return err(
      catalogError(
        'extensions.catalog.digest_revoked',
        'This descriptor digest has been revoked.',
        {
          digest: descriptor.digest,
        },
      ),
    );
  }
  const window = isWithinWindow(descriptor.validFrom, descriptor.validUntil, nowMs);
  if (window === 'not_yet_valid') {
    return err(
      catalogError(
        'extensions.catalog.descriptor_not_yet_valid',
        'The descriptor is not yet valid.',
      ),
    );
  }
  if (window === 'expired') {
    return err(
      catalogError('extensions.catalog.descriptor_expired', 'The descriptor has expired.'),
    );
  }
  if (window === 'invalid') {
    return err(
      catalogError('extensions.catalog.descriptor_invalid', 'Descriptor validity is malformed.'),
    );
  }
  const baseKeysResult = mergeBaseKeys(trustRoot, trustState);
  if (!baseKeysResult.ok) return baseKeysResult;
  const baseKeys = baseKeysResult.value;
  const substitutionCheck = await rejectPresentedKeySubstitution(
    baseKeys,
    presentedKeys,
    options.subtle,
  );
  if (!substitutionCheck.ok) return substitutionCheck;
  const mergedKeys = mergeKeysWithPresented(baseKeys, presentedKeys);
  if (!mergedKeys.ok) return mergedKeys;
  const revokedKeyIds = new Set([...(trustRoot.revokedKeys ?? []), ...trustState.revokedKeyIds]);
  const keyResult = await resolvePublisherKey(
    descriptor.keyId,
    mergedKeys.value.keys,
    revokedKeyIds,
    nowMs,
    options.subtle,
    new Set<string>(),
    0,
  );
  if (!keyResult.ok) return keyResult;
  const key = keyResult.value;
  if (key.publisherId !== descriptor.publisherId) {
    return err(
      catalogError(
        'extensions.catalog.key_publisher_mismatch',
        'The signing key does not belong to the descriptor publisher.',
      ),
    );
  }
  const keyInBase = baseKeys.has(key.keyId);
  const presentedCandidate = keyInBase ? undefined : mergedKeys.value.presentedById.get(key.keyId);
  let firstUse = false;
  let rotatedKey = false;
  let inheritedTrust = false;
  let rotationAnchorKeyId: string | undefined;
  if (presentedCandidate !== undefined) {
    const existingPublisherKeys = [...baseKeys.values()].filter(
      (candidate) => candidate.publisherId === key.publisherId,
    );
    if (existingPublisherKeys.length === 0) {
      if (presentedCandidate.rotatedFrom !== undefined) {
        return err(
          catalogError(
            'extensions.catalog.key_substitution',
            'A presented publisher key rotation chain is not rooted in a trusted or pinned key. Possible key substitution (man-in-the-middle); the key was refused.',
            { keyId: key.keyId, publisherId: key.publisherId },
          ),
        );
      }
      firstUse = true;
    } else {
      if (presentedCandidate.rotatedFrom === undefined) {
        return err(
          catalogError(
            'extensions.catalog.key_substitution',
            'A new publisher key was presented without a signed rotation chain from the existing pinned or trusted key. Possible key substitution (man-in-the-middle); the key was refused.',
            { keyId: key.keyId, publisherId: key.publisherId },
          ),
        );
      }
      const anchor = rotationChainAnchor(presentedCandidate, mergedKeys.value.keys);
      if (!anchor.ok) return anchor;
      const anchorBase = baseKeys.get(anchor.value.keyId);
      if (
        anchorBase === undefined ||
        anchorBase.publisherId !== anchor.value.publisherId ||
        anchorBase.publicKey !== anchor.value.publicKey
      ) {
        return err(
          catalogError(
            'extensions.catalog.key_substitution',
            'A presented publisher key rotation chain is not rooted in a trusted or pinned key. Possible key substitution (man-in-the-middle); the key was refused.',
            { keyId: key.keyId, publisherId: key.publisherId },
          ),
        );
      }
      rotatedKey = true;
      const anchorTrust = keyTrustFromBase(trustRoot, trustState, anchorBase);
      inheritedTrust = anchorTrust.trusted;
      rotationAnchorKeyId = anchorBase.keyId;
    }
  }
  const chainRevoked = await assertChainFingerprintsNotRevoked(
    key,
    mergedKeys.value.keys,
    trustState.revokedKeyFingerprints,
    options.subtle,
  );
  if (!chainRevoked.ok) return chainRevoked;
  const fingerprintResult = await publisherKeyFingerprint(key, options.subtle);
  if (!fingerprintResult.ok) return fingerprintResult;
  const fingerprint = fingerprintResult.value;
  if (trustState.revokedKeyFingerprints.includes(fingerprint)) {
    return err(
      catalogError('extensions.catalog.key_revoked', 'The publisher key has been revoked.', {
        keyId: key.keyId,
      }),
    );
  }
  const signatureCheck = await verifyEd25519Bytes(
    key.publicKey,
    descriptor.signature,
    descriptorSigningBytes(descriptor as unknown as Record<string, unknown>),
    options.subtle,
  );
  if (!signatureCheck.ok) {
    return err(
      catalogError(
        'extensions.catalog.crypto_unsupported',
        'Ed25519 verification is not supported by this runtime.',
      ),
    );
  }
  if (!signatureCheck.valid) {
    return err(
      catalogError(
        'extensions.catalog.signature_invalid',
        'The descriptor signature is invalid for this publisher key.',
      ),
    );
  }
  const floorKey = revisionFloorKey(descriptor.publisherId, descriptor.providerId);
  const previous = trustState.revisions[floorKey];
  if (previous !== undefined) {
    if (descriptor.revision < previous.revision) {
      return err(
        catalogError(
          'extensions.catalog.revision_rollback',
          'A newer descriptor revision is already accepted for this publisher and provider.',
          { acceptedRevision: previous.revision, incomingRevision: descriptor.revision },
        ),
      );
    }
    if (descriptor.revision === previous.revision && descriptor.digest !== previous.digest) {
      return err(
        catalogError(
          'extensions.catalog.revision_conflict',
          'A different descriptor digest already uses this revision.',
        ),
      );
    }
  }
  let nextTrustState: CatalogTrustState = trustState;
  let status: PublisherKeyTrustStatus;
  let requiresKeyTrustPrompt = false;
  if (firstUse) {
    const nowIso = new Date(nowMs).toISOString();
    const pin: CatalogKeyPin = {
      publisherId: key.publisherId,
      keyId: key.keyId,
      record: key,
      fingerprint,
      trusted: false,
      firstSeenAt: nowIso,
    };
    nextTrustState = {
      ...nextTrustState,
      pinnedKeys: {
        ...nextTrustState.pinnedKeys,
        [catalogKeyPinId(key.publisherId, key.keyId)]: pin,
      },
    };
    status = 'first-use';
    requiresKeyTrustPrompt = true;
  } else if (rotatedKey) {
    const nowIso = new Date(nowMs).toISOString();
    const pin: CatalogKeyPin = {
      publisherId: key.publisherId,
      keyId: key.keyId,
      record: key,
      fingerprint,
      trusted: inheritedTrust,
      firstSeenAt: nowIso,
      ...(rotationAnchorKeyId !== undefined ? { rotatedFromKeyId: rotationAnchorKeyId } : {}),
    };
    const customKeys = inheritedTrust
      ? [...nextTrustState.customKeys, key]
      : nextTrustState.customKeys;
    nextTrustState = {
      ...nextTrustState,
      customKeys,
      pinnedKeys: {
        ...nextTrustState.pinnedKeys,
        [catalogKeyPinId(key.publisherId, key.keyId)]: pin,
      },
    };
    status = inheritedTrust ? 'trusted-custom' : 'pinned-unverified';
  } else {
    status = keyTrustFromBase(trustRoot, trustState, key).status;
  }
  const nextRecord: CatalogRevisionRecord = {
    publisherId: descriptor.publisherId,
    providerId: descriptor.providerId,
    descriptorType: 'recipe',
    revision: descriptor.revision,
    digest: descriptor.digest,
  };
  if (
    previous === undefined ||
    previous.revision !== nextRecord.revision ||
    previous.digest !== nextRecord.digest
  ) {
    nextTrustState = {
      ...nextTrustState,
      revisions: { ...nextTrustState.revisions, [floorKey]: nextRecord },
    };
  }
  const pin = nextTrustState.pinnedKeys[catalogKeyPinId(key.publisherId, key.keyId)];
  const keyTrust = buildPublisherKeyTrustInfo(key, fingerprint, status, pin);
  return ok({
    descriptor,
    key,
    trustState: nextTrustState,
    keyTrust,
    keyFingerprint: fingerprint,
    keyFingerprintDisplay: keyTrust.displayFingerprint,
    requiresKeyTrustPrompt,
  });
}

export interface PresentedPublisherKeyCheck {
  readonly firstUse: boolean;
  readonly inheritedTrust: boolean;
  readonly rotatedFromKeyId?: string;
}

/**
 * Validates a presented custom publisher key record against the current trust
 * anchor: either a first-use pin (no existing key for that publisher) or a
 * signed rotation chain rooted in an existing trusted/pinned key. Never
 * trusts the key by itself; it only says whether the presented record may be
 * pinned, and whether a rotation inherits the anchor's trust.
 */
export async function verifyPresentedPublisherKey(input: {
  readonly record: PublisherKeyRecord;
  readonly trustRoot: CatalogTrustRoot;
  readonly trustState: CatalogTrustState;
  readonly nowMs: number;
  readonly subtle?: SubtleCrypto | null;
}): Promise<AppResult<PresentedPublisherKeyCheck>> {
  const parsedRecord = publisherKeyRecordSchema.safeParse(input.record);
  if (!parsedRecord.success) {
    return err(
      catalogError(
        'extensions.catalog.publisher_key_invalid',
        'A presented publisher key record is invalid.',
      ),
    );
  }
  const record = parsedRecord.data;
  if (record.status === 'revoked') {
    return err(
      catalogError('extensions.catalog.key_revoked', 'The publisher key has been revoked.', {
        keyId: record.keyId,
      }),
    );
  }
  const rootResult = validateCatalogTrustRoot(input.trustRoot);
  if (!rootResult.ok) return rootResult;
  const trustRoot = rootResult.value;
  const stateResult = validateCatalogTrustState(input.trustState);
  if (!stateResult.ok) return stateResult;
  const trustState = stateResult.value;
  if (!Number.isFinite(input.nowMs)) {
    return err(
      catalogError('extensions.catalog.descriptor_invalid', 'Key verification time is invalid.'),
    );
  }
  const baseKeysResult = mergeBaseKeys(trustRoot, trustState);
  if (!baseKeysResult.ok) return baseKeysResult;
  const baseKeys = baseKeysResult.value;
  const existingPublisherKeys = [...baseKeys.values()].filter(
    (candidate) => candidate.publisherId === record.publisherId,
  );
  if (existingPublisherKeys.length === 0) {
    if (record.rotatedFrom !== undefined) {
      return err(
        catalogError(
          'extensions.catalog.key_substitution',
          'A presented publisher key rotation chain is not rooted in a trusted or pinned key. Possible key substitution (man-in-the-middle); the key was refused.',
          { keyId: record.keyId, publisherId: record.publisherId },
        ),
      );
    }
    return ok({ firstUse: true, inheritedTrust: false });
  }
  if (record.rotatedFrom === undefined) {
    return err(
      catalogError(
        'extensions.catalog.key_substitution',
        'A new publisher key was presented without a signed rotation chain from the existing pinned or trusted key. Possible key substitution (man-in-the-middle); the key was refused.',
        { keyId: record.keyId, publisherId: record.publisherId },
      ),
    );
  }
  const substitutionCheck = await rejectPresentedKeySubstitution(baseKeys, [record], input.subtle);
  if (!substitutionCheck.ok) return substitutionCheck;
  const mergedKeys = mergeKeysWithPresented(baseKeys, [record]);
  if (!mergedKeys.ok) return mergedKeys;
  const revokedKeyIds = new Set([...(trustRoot.revokedKeys ?? []), ...trustState.revokedKeyIds]);
  const resolved = await resolvePublisherKey(
    record.keyId,
    mergedKeys.value.keys,
    revokedKeyIds,
    input.nowMs,
    input.subtle,
    new Set<string>(),
    0,
  );
  if (!resolved.ok) return resolved;
  const chainRevoked = await assertChainFingerprintsNotRevoked(
    record,
    mergedKeys.value.keys,
    trustState.revokedKeyFingerprints,
    input.subtle,
  );
  if (!chainRevoked.ok) return chainRevoked;
  const anchor = rotationChainAnchor(record, mergedKeys.value.keys);
  if (!anchor.ok) return anchor;
  const anchorBase = baseKeys.get(anchor.value.keyId);
  if (
    anchorBase === undefined ||
    anchorBase.publisherId !== anchor.value.publisherId ||
    anchorBase.publicKey !== anchor.value.publicKey
  ) {
    return err(
      catalogError(
        'extensions.catalog.key_substitution',
        'A presented publisher key rotation chain is not rooted in a trusted or pinned key. Possible key substitution (man-in-the-middle); the key was refused.',
        { keyId: record.keyId, publisherId: record.publisherId },
      ),
    );
  }
  const anchorTrust = keyTrustFromBase(trustRoot, trustState, anchorBase);
  return ok({
    firstUse: false,
    inheritedTrust: anchorTrust.trusted,
    rotatedFromKeyId: anchorBase.keyId,
  });
}

/**
 * Verifies a signed recipe descriptor against the owner/custom trust root and
 * the device-local revision floor. Every ambiguity returns a typed refusal
 * before any artifact fetch or database write beyond reading the trust state.
 */
export function verifySignedRecipeDescriptor(
  input: unknown,
  options: CatalogVerificationOptions,
): Promise<AppResult<VerifiedRecipeDescriptor>> {
  const parsed = parseSignedRecipeDescriptor(input);
  if (!parsed.ok) return Promise.resolve(parsed);
  return verifyRecipeDescriptorWithOptions(parsed.value, options);
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Verifies the descriptor and recipe artifact agree exactly before review:
 * digest, provider/version identity, declared domains, permission set,
 * operations/capabilities, languages and content flags. A descriptor can never
 * claim more than the reviewed recipe nor widen it silently.
 */
export function verifyDescriptorAgainstRecipe(
  descriptor: SignedRecipeDescriptor,
  recipe: Recipe,
): Promise<AppResult<void>> {
  return recipeDocumentDigest(recipe).then((digest) => {
    if (descriptor.digest !== digest) {
      return err(
        catalogError(
          'extensions.catalog.artifact_digest_mismatch',
          'The recipe artifact does not match the signed descriptor digest.',
        ),
      );
    }
    if (descriptor.providerId !== recipe.id || descriptor.version !== recipe.version) {
      return err(
        catalogError(
          'extensions.catalog.artifact_mismatch',
          'The recipe identity does not match the signed descriptor.',
        ),
      );
    }
    if (!sameStringSet(descriptor.declaredDomains, recipe.domains)) {
      return err(
        catalogError(
          'extensions.catalog.artifact_mismatch',
          'The recipe domains do not match the signed descriptor.',
        ),
      );
    }
    if (!sameStringSet(descriptor.languages, recipe.languages)) {
      return err(
        catalogError(
          'extensions.catalog.artifact_mismatch',
          'The recipe languages do not match the signed descriptor.',
        ),
      );
    }
    if (
      !sameStringSet(descriptor.operations, recipe.capabilities as readonly RecipeOperationName[])
    ) {
      return err(
        catalogError(
          'extensions.catalog.artifact_mismatch',
          'The recipe capabilities do not match the signed descriptor.',
        ),
      );
    }
    if (!sameStringSet(descriptor.permissions, RECIPE_PERMISSIONS)) {
      return err(
        catalogError(
          'extensions.catalog.artifact_mismatch',
          'The signed descriptor permissions are not the recipe permission set.',
        ),
      );
    }
    const flags = recipe.contentFlags;
    if (
      descriptor.contentFlags.nsfw !== flags.nsfw ||
      descriptor.contentFlags.suggestive !== flags.suggestive ||
      descriptor.contentFlags.violence !== flags.violence
    ) {
      return err(
        catalogError(
          'extensions.catalog.artifact_mismatch',
          'The recipe content flags do not match the signed descriptor.',
        ),
      );
    }
    return ok(undefined);
  });
}

/** True when the value looks like a signed descriptor or envelope, even if malformed. */
export function looksLikeSignedDescriptorDocument(input: unknown): boolean {
  if (!isPlainObject(input)) return false;
  if (
    input['descriptorType'] === 'recipe' ||
    input['formatVersion'] === DESCRIPTOR_FORMAT_VERSION
  ) {
    return true;
  }
  if ('signature' in input && !('schemaVersion' in input)) return true;
  return false;
}
