/**
 * The few WebCrypto operations account encryption uses (#764), and nothing else: the same
 * code runs in the browser's database Worker and in the desktop data process.
 */

/** Bytes WebCrypto accepts: never a view over shared memory. */
export type Bytes = Uint8Array<ArrayBuffer>;

/** Format version, the first byte of everything sealed. */
const VERSION = 1;
const NONCE_BYTES = 12;
const GCM_TAG_BYTES = 16;

/** What sealing adds to a plaintext: version, nonce and authentication tag. */
export const SEAL_OVERHEAD_BYTES = 1 + NONCE_BYTES + GCM_TAG_BYTES;

export function randomBytes(length: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(length));
}

export async function sha256(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

export async function hmac(key: CryptoKey, data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
}

/**
 * 32 bytes for one named use. Every input is already random, so there is no salt; the label
 * alone keeps the uses apart. It must never name a web address: the site will move.
 */
export async function hkdf(secret: Bytes, label: string): Promise<Bytes> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const params = {
    name: 'HKDF',
    hash: 'SHA-256',
    salt: new Uint8Array(0),
    info: new TextEncoder().encode(label),
  };
  return new Uint8Array(await crypto.subtle.deriveBits(params, base, 256));
}

/** A key only this page's crypto can use; a script cannot read its bytes. */
export async function aesKey(secret: Bytes, label: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', await hkdf(secret, label), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function hmacKey(secret: Bytes, label: string): Promise<CryptoKey> {
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  return crypto.subtle.importKey('raw', await hkdf(secret, label), algorithm, false, ['sign']);
}

export async function encrypt(
  key: CryptoKey,
  nonce: Bytes,
  context: Bytes,
  plaintext: Bytes,
): Promise<Bytes> {
  const algorithm = { name: 'AES-GCM', iv: nonce, additionalData: context };
  return new Uint8Array(await crypto.subtle.encrypt(algorithm, key, plaintext));
}

/** `undefined` when the key, the context or any byte is not the one it was sealed with. */
export async function decrypt(
  key: CryptoKey,
  nonce: Bytes,
  context: Bytes,
  ciphertext: Bytes,
): Promise<Bytes | undefined> {
  const algorithm = { name: 'AES-GCM', iv: nonce, additionalData: context };
  return crypto.subtle.decrypt(algorithm, key, ciphertext).then(
    (plaintext) => new Uint8Array(plaintext),
    () => undefined,
  );
}

/** Joins texts with each length in front, so two different lists never give the same bytes. */
export function encodeFields(...values: readonly string[]): Bytes {
  const encoded = values.map((value) => new TextEncoder().encode(value));
  const out = new Uint8Array(encoded.reduce((size, bytes) => size + 4 + bytes.length, 0));
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const bytes of encoded) {
    view.setUint32(offset, bytes.length);
    out.set(bytes, offset + 4);
    offset += 4 + bytes.length;
  }
  return out;
}

/** Version, a fresh random nonce, then the ciphertext bound to `context`. */
export async function seal(key: CryptoKey, context: Bytes, plaintext: Bytes): Promise<Bytes> {
  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = await encrypt(key, nonce, context, plaintext);
  const out = new Uint8Array(1 + NONCE_BYTES + ciphertext.length);
  out[0] = VERSION;
  out.set(nonce, 1);
  out.set(ciphertext, 1 + NONCE_BYTES);
  return out;
}

export async function unseal(
  key: CryptoKey,
  context: Bytes,
  sealed: Bytes,
): Promise<Bytes | undefined> {
  if (sealed.length < SEAL_OVERHEAD_BYTES || sealed[0] !== VERSION) return undefined;
  const nonce = sealed.slice(1, 1 + NONCE_BYTES);
  return decrypt(key, nonce, context, sealed.slice(1 + NONCE_BYTES));
}

/** True when a later version of the app wrote this, so it may open after an update. */
export function isNewerVersion(sealed: Bytes): boolean {
  return (sealed[0] ?? 0) > VERSION;
}
