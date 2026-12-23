/**
 * Publisher signature verification for the gateway policy artifact (proposal
 * §S13/§4). Mirrors `@app/extensions` `registry-signatures.ts` so the gateway
 * worker stays a standalone wrangler project with no workspace build:
 *
 * - detached Ed25519 over the `mangaverse.descriptor.v2` domain prefix, a
 *   newline and the S9 canonical document text (sorted keys, arrays in place)
 *   of the descriptor with `signature` removed;
 * - raw public keys (base64url, 32 bytes) and signatures (base64url, 64 bytes);
 * - key rotation signed by the previous trusted key over the
 *   `mangaverse.key-rotation.v1` canonical statement; a revoked key in the
 *   chain fails closed;
 * - revoked keys/digests refuse typed before any plan compiles or fetches.
 *
 * This file is plain TypeScript with erasable syntax only: `node --test` runs
 * it with type stripping and wrangler bundles it without a build step.
 */
import { canonicalDocumentText } from './canonical.ts';

export const DESCRIPTOR_FORMAT_VERSION = 2;
export const CATALOG_TRUST_FORMAT_VERSION = 1;
export const DESCRIPTOR_SIGNING_DOMAIN = 'mangaverse.descriptor.v2';
export const KEY_ROTATION_SIGNING_DOMAIN = 'mangaverse.key-rotation.v1';

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const TRUST_ROOT_FIELDS = new Set(['formatVersion', 'keys', 'revokedKeys', 'revokedDigests']);
const KEY_RECORD_FIELDS = new Set([
  'keyId',
  'publisherId',
  'algorithm',
  'publicKey',
  'status',
  'validFrom',
  'validUntil',
  'rotatedFrom',
]);
const ROTATED_FROM_FIELDS = new Set(['keyId', 'signature']);

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasUnknownFields(record, allowed) {
  return Object.keys(record).some((key) => !allowed.has(key));
}

function field(record, key) {
  return record[key];
}

function base64UrlByteLength(value) {
  if (typeof value !== 'string' || value.length === 0 || !BASE64URL_PATTERN.test(value)) {
    return undefined;
  }
  if (value.length % 4 === 1) return undefined;
  return Math.floor((value.length * 6) / 8);
}

function isValidPublicKey(value) {
  return base64UrlByteLength(value) === 32;
}

function isValidSignature(value) {
  return base64UrlByteLength(value) === 64;
}

function decodeBase64Url(value) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    !BASE64URL_PATTERN.test(value) ||
    value.length % 4 === 1
  ) {
    return null;
  }
  const out = [];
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

function encodeBase64Url(bytes) {
  let out = '';
  let accumulator = 0;
  let bits = 0;
  for (const byte of bytes) {
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out += BASE64URL_ALPHABET[(accumulator >> bits) & 0x3f];
    }
  }
  if (bits > 0) out += BASE64URL_ALPHABET[(accumulator << (6 - bits)) & 0x3f];
  return out;
}

export { encodeBase64Url };

function parseTimestamp(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function checkWindow(validFrom, validUntil, nowMs) {
  if (validFrom !== undefined) {
    const from = parseTimestamp(validFrom);
    if (from === undefined) return 'invalid';
    if (nowMs < from) return 'not_yet_valid';
  }
  if (validUntil !== undefined) {
    const until = parseTimestamp(validUntil);
    if (until === undefined) return 'invalid';
    if (nowMs >= until) return 'expired';
  }
  return 'ok';
}

function parseKeyRecordRaw(raw) {
  if (!isRecord(raw)) return { ok: false, reason: 'trust_root_invalid' };
  if (hasUnknownFields(raw, KEY_RECORD_FIELDS)) {
    return { ok: false, reason: 'trust_root_invalid' };
  }
  const keyId = field(raw, 'keyId');
  const publisherId = field(raw, 'publisherId');
  const algorithm = field(raw, 'algorithm');
  const publicKey = field(raw, 'publicKey');
  const status = field(raw, 'status');
  if (
    typeof keyId !== 'string' ||
    !IDENTIFIER_PATTERN.test(keyId) ||
    typeof publisherId !== 'string' ||
    !IDENTIFIER_PATTERN.test(publisherId) ||
    algorithm !== 'Ed25519' ||
    !isValidPublicKey(publicKey) ||
    (status !== 'active' && status !== 'revoked')
  ) {
    return { ok: false, reason: 'trust_root_invalid' };
  }
  const validFrom = field(raw, 'validFrom');
  const validUntil = field(raw, 'validUntil');
  if (validFrom !== undefined && parseTimestamp(validFrom) === undefined) {
    return { ok: false, reason: 'trust_root_invalid' };
  }
  if (validUntil !== undefined && parseTimestamp(validUntil) === undefined) {
    return { ok: false, reason: 'trust_root_invalid' };
  }
  const rotatedFromRaw = field(raw, 'rotatedFrom');
  let rotatedFrom;
  if (rotatedFromRaw !== undefined) {
    if (!isRecord(rotatedFromRaw)) return { ok: false, reason: 'trust_root_invalid' };
    if (hasUnknownFields(rotatedFromRaw, ROTATED_FROM_FIELDS)) {
      return { ok: false, reason: 'trust_root_invalid' };
    }
    const previousKeyId = field(rotatedFromRaw, 'keyId');
    const signature = field(rotatedFromRaw, 'signature');
    if (
      typeof previousKeyId !== 'string' ||
      !IDENTIFIER_PATTERN.test(previousKeyId) ||
      !isValidSignature(signature)
    ) {
      return { ok: false, reason: 'trust_root_invalid' };
    }
    rotatedFrom = { keyId: previousKeyId, signature };
  }
  return {
    ok: true,
    value: {
      keyId,
      publisherId,
      algorithm,
      publicKey,
      status,
      ...(validFrom !== undefined ? { validFrom } : {}),
      ...(validUntil !== undefined ? { validUntil } : {}),
      ...(rotatedFrom !== undefined ? { rotatedFrom } : {}),
    },
  };
}

export function parseTrustRoot(input) {
  if (!isRecord(input)) return { ok: false, reason: 'trust_root_invalid' };
  if (hasUnknownFields(input, TRUST_ROOT_FIELDS)) {
    return { ok: false, reason: 'trust_root_invalid' };
  }
  if (field(input, 'formatVersion') !== CATALOG_TRUST_FORMAT_VERSION) {
    return { ok: false, reason: 'trust_root_invalid' };
  }
  const keysRaw = field(input, 'keys');
  if (!Array.isArray(keysRaw) || keysRaw.length > 64) {
    return { ok: false, reason: 'trust_root_invalid' };
  }
  const keys = [];
  for (const raw of keysRaw) {
    const parsed = parseKeyRecordRaw(raw);
    if (!parsed.ok) return parsed;
    keys.push(parsed.value);
  }
  const revokedKeysRaw = field(input, 'revokedKeys');
  const revokedKeys = [];
  if (revokedKeysRaw !== undefined) {
    if (!Array.isArray(revokedKeysRaw) || revokedKeysRaw.length > 128) {
      return { ok: false, reason: 'trust_root_invalid' };
    }
    for (const keyId of revokedKeysRaw) {
      if (typeof keyId !== 'string' || !IDENTIFIER_PATTERN.test(keyId)) {
        return { ok: false, reason: 'trust_root_invalid' };
      }
      revokedKeys.push(keyId);
    }
  }
  const revokedDigestsRaw = field(input, 'revokedDigests');
  const revokedDigests = [];
  if (revokedDigestsRaw !== undefined) {
    if (!Array.isArray(revokedDigestsRaw) || revokedDigestsRaw.length > 128) {
      return { ok: false, reason: 'trust_root_invalid' };
    }
    for (const digest of revokedDigestsRaw) {
      if (typeof digest !== 'string' || !DIGEST_PATTERN.test(digest)) {
        return { ok: false, reason: 'trust_root_invalid' };
      }
      revokedDigests.push(digest);
    }
  }
  return { ok: true, value: { keys, revokedKeys, revokedDigests } };
}

/** Env/artifact override: same-keyId records replace; revoked lists union. */
export function mergeTrustRoots(base, override) {
  const keysById = new Map();
  for (const key of base.keys) keysById.set(key.keyId, key);
  for (const key of override.keys) keysById.set(key.keyId, key);
  return {
    keys: [...keysById.values()],
    revokedKeys: [...new Set([...base.revokedKeys, ...override.revokedKeys])],
    revokedDigests: [...new Set([...base.revokedDigests, ...override.revokedDigests])],
  };
}

export function domainSigningText(domain, payload) {
  return `${domain}\n${canonicalDocumentText(payload)}`;
}

export function descriptorSigningText(descriptor) {
  if (!isRecord(descriptor)) return undefined;
  const { signature: _signature, ...signed } = descriptor;
  return domainSigningText(DESCRIPTOR_SIGNING_DOMAIN, signed);
}

export function descriptorSigningBytes(descriptor) {
  const text = descriptorSigningText(descriptor);
  return text === undefined ? undefined : new TextEncoder().encode(text);
}

export function keyRotationSigningText(statement) {
  return domainSigningText(KEY_ROTATION_SIGNING_DOMAIN, statement);
}

export function keyRotationSigningBytes(statement) {
  return new TextEncoder().encode(keyRotationSigningText(statement));
}

export async function verifyEd25519Bytes(publicKey, signature, message, subtleOption) {
  const publicKeyBytes = decodeBase64Url(publicKey);
  const signatureBytes = decodeBase64Url(signature);
  if (publicKeyBytes === null || publicKeyBytes.length !== 32) return { ok: true, valid: false };
  if (signatureBytes === null || signatureBytes.length !== 64) return { ok: true, valid: false };
  const subtle = subtleOption === undefined ? globalThis.crypto?.subtle : subtleOption;
  if (subtle === undefined || subtle === null || typeof subtle.importKey !== 'function') {
    return { ok: false, reason: 'crypto_unsupported' };
  }
  const algorithm = { name: 'Ed25519' };
  try {
    const key = await subtle.importKey('raw', publicKeyBytes, algorithm, false, ['verify']);
    const valid = await subtle.verify(algorithm, key, signatureBytes, message);
    return { ok: true, valid };
  } catch (error) {
    const name =
      typeof error === 'object' && error !== null && 'name' in error ? error.name : undefined;
    return {
      ok: false,
      reason: name === 'NotSupportedError' ? 'crypto_unsupported' : 'key_invalid',
    };
  }
}

export async function verifyEd25519Signature({ publicKey, signature, message, subtle }) {
  return verifyEd25519Bytes(publicKey, signature, message, subtle);
}

async function resolvePublisherKey(
  keyId,
  keys,
  revokedKeyIds,
  nowMs,
  subtleOption,
  visited,
  depth,
) {
  if (depth > 8 || visited.has(keyId)) return { ok: false, reason: 'key_rotation_invalid' };
  const record = keys.get(keyId);
  if (record === undefined) return { ok: false, reason: 'key_unknown' };
  if (record.status === 'revoked' || revokedKeyIds.has(keyId)) {
    return { ok: false, reason: 'key_revoked' };
  }
  const window = checkWindow(record.validFrom, record.validUntil, nowMs);
  if (window === 'not_yet_valid') return { ok: false, reason: 'key_not_yet_valid' };
  if (window === 'expired') return { ok: false, reason: 'key_expired' };
  if (window === 'invalid') return { ok: false, reason: 'trust_root_invalid' };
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
      return { ok: false, reason: 'key_publisher_mismatch' };
    }
    const statement = {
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
    if (!check.ok) return { ok: false, reason: check.reason };
    if (!check.valid) return { ok: false, reason: 'key_rotation_invalid' };
  }
  return { ok: true, value: record };
}

export function gatewaySignedDescriptor(input) {
  return {
    formatVersion: DESCRIPTOR_FORMAT_VERSION,
    descriptorType: 'gateway',
    publisherId: input.publisherId,
    providerId: input.providerId,
    version: input.version,
    revision: input.revision,
    keyId: input.keyId,
    digest: input.digest,
    signature: input.signature,
  };
}

/**
 * Verifies one gateway signed descriptor against a parsed trust root. Returns
 * a typed reason (never throws) for the caller to drop the entry fail-closed.
 */
export async function verifyGatewayDescriptor(input, trustRoot, nowMs, subtleOption) {
  if (!isRecord(input)) return { ok: false, reason: 'descriptor_invalid' };
  const publisherId = field(input, 'publisherId');
  const providerId = field(input, 'providerId');
  const version = field(input, 'version');
  const revision = field(input, 'revision');
  const keyId = field(input, 'keyId');
  const digest = field(input, 'digest');
  const signature = field(input, 'signature');
  if (field(input, 'formatVersion') !== DESCRIPTOR_FORMAT_VERSION) {
    return { ok: false, reason: 'descriptor_format' };
  }
  if (field(input, 'descriptorType') !== 'gateway') {
    return { ok: false, reason: 'descriptor_type' };
  }
  if (
    typeof publisherId !== 'string' ||
    !IDENTIFIER_PATTERN.test(publisherId) ||
    typeof providerId !== 'string' ||
    !PROVIDER_ID_PATTERN.test(providerId) ||
    typeof version !== 'string' ||
    !VERSION_PATTERN.test(version) ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    typeof keyId !== 'string' ||
    !IDENTIFIER_PATTERN.test(keyId) ||
    typeof digest !== 'string' ||
    !DIGEST_PATTERN.test(digest) ||
    !isValidSignature(signature)
  ) {
    return { ok: false, reason: 'descriptor_invalid' };
  }
  if (!Number.isFinite(nowMs)) return { ok: false, reason: 'verification_time_invalid' };
  if (trustRoot.revokedDigests.includes(digest)) {
    return { ok: false, reason: 'digest_revoked' };
  }
  const bytes = descriptorSigningBytes(gatewaySignedDescriptor(input));
  if (bytes === undefined) return { ok: false, reason: 'descriptor_invalid' };
  const signed = await verifyTrustedSignature(
    { keyId, publisherId, signature, bytes },
    trustRoot,
    nowMs,
    subtleOption,
  );
  if (!signed.ok) return signed;
  return { ok: true, value: { descriptor: gatewaySignedDescriptor(input), key: signed.value } };
}

/** Verifies bytes against one key of the trust root; returns that key's record. */
export async function verifyTrustedSignature(input, trustRoot, nowMs, subtleOption) {
  const { keyId, publisherId, signature, bytes } = input;
  const keysById = new Map();
  for (const key of trustRoot.keys) {
    const existing = keysById.get(key.keyId);
    if (existing !== undefined && canonicalDocumentText(existing) !== canonicalDocumentText(key)) {
      return { ok: false, reason: 'key_conflict' };
    }
    keysById.set(key.keyId, key);
  }
  const revokedKeyIds = new Set(trustRoot.revokedKeys);
  const keyResult = await resolvePublisherKey(
    keyId,
    keysById,
    revokedKeyIds,
    nowMs,
    subtleOption,
    new Set(),
    0,
  );
  if (!keyResult.ok) return keyResult;
  const key = keyResult.value;
  if (publisherId !== undefined && key.publisherId !== publisherId) {
    return { ok: false, reason: 'key_publisher_mismatch' };
  }
  const check = await verifyEd25519Bytes(key.publicKey, signature, bytes, subtleOption);
  if (!check.ok) return { ok: false, reason: check.reason };
  if (!check.valid) return { ok: false, reason: 'signature_invalid' };
  return { ok: true, value: key };
}
