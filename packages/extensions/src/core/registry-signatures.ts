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

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const RECIPE_PERMISSIONS = ['network.http', 'storage.local'] as const;
const RECIPE_OPERATIONS = ['search', 'detail', 'chapters', 'pages'] as const;

const identifierSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(IDENTIFIER_PATTERN, { error: 'must be a bounded identifier' });
const providerIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(PROVIDER_ID_PATTERN, { error: 'must be a provider slug' });
const versionSchema = z
  .string()
  .regex(VERSION_PATTERN, { error: 'must be a three-part numeric version' });
const digestSchema = z
  .string()
  .regex(DIGEST_PATTERN, { error: 'must be a lowercase SHA-256 hex digest' });
const timestampSchema = z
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
const signatureSchema = base64UrlBytesSchema(64);
const domainSchema = z
  .string()
  .min(1)
  .max(253)
  .refine(isProviderDomainPattern, { error: 'must be a bare hostname or *.wildcard' });
const httpsLocatorSchema = z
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

export interface CatalogTrustState {
  readonly formatVersion: 1;
  readonly revisions: Readonly<Record<string, CatalogRevisionRecord>>;
  readonly revokedKeyIds: readonly string[];
  readonly revokedDigests: readonly string[];
  /** Explicitly out-of-band trusted custom publisher keys (public keys only). */
  readonly customKeys: readonly PublisherKeyRecord[];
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
  customKeys: z.array(publisherKeyRecordSchema).max(64),
  registries: z.record(z.string().max(2048), registryTrustSchema),
});

export interface CatalogVerificationOptions {
  readonly trustRoot: CatalogTrustRoot;
  readonly trustState?: CatalogTrustState;
  readonly nowMs?: number;
  /** Injection seam for tests; defaults to globalThis.crypto.subtle. */
  readonly subtle?: SubtleCrypto | null;
}

export interface VerifiedRecipeDescriptor {
  readonly descriptor: SignedRecipeDescriptor;
  readonly key: PublisherKeyRecord;
  readonly trustState: CatalogTrustState;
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
    customKeys: [],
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

function domainPrefix(domain: string, payload: unknown): string {
  return `${domain}\n${canonicalDocumentText(payload)}`;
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
function toBufferSource(bytes: Uint8Array): ArrayBuffer {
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

function mergeKeys(
  root: CatalogTrustRoot,
  state: CatalogTrustState,
): AppResult<Map<string, PublisherKeyRecord>> {
  const keys = new Map<string, PublisherKeyRecord>();
  for (const key of [...root.keys, ...state.customKeys]) {
    const existing = keys.get(key.keyId);
    if (existing !== undefined) {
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
  const keysResult = mergeKeys(trustRoot, trustState);
  if (!keysResult.ok) return keysResult;
  const revokedKeyIds = new Set([...(trustRoot.revokedKeys ?? []), ...trustState.revokedKeyIds]);
  const keyResult = await resolvePublisherKey(
    descriptor.keyId,
    keysResult.value,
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
  const nextRecord: CatalogRevisionRecord = {
    publisherId: descriptor.publisherId,
    providerId: descriptor.providerId,
    descriptorType: 'recipe',
    revision: descriptor.revision,
    digest: descriptor.digest,
  };
  const nextTrustState: CatalogTrustState =
    previous !== undefined &&
    previous.revision === nextRecord.revision &&
    previous.digest === nextRecord.digest
      ? trustState
      : {
          ...trustState,
          revisions: { ...trustState.revisions, [floorKey]: nextRecord },
        };
  return ok({ descriptor, key, trustState: nextTrustState });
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
