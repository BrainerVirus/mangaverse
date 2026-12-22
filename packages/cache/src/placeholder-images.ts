import type { ImageCacheFailure } from './image-codec.js';

/**
 * Pictures an image host serves, as a valid `200` image, in place of the one requested.
 * MangaDex answers a cross-origin page request with one "You can read this at MangaDex"
 * JPEG for covers and chapter pages alike (measured 2026-12-22).
 */
const KNOWN_PLACEHOLDERS: readonly { readonly byteLength: number; readonly sha256: string }[] = [
  {
    byteLength: 59_480,
    sha256: '699b7af33aa5af1ee858b31c2434fabf8bc128b520cda11561b6358096efc1da',
  },
];

export const PLACEHOLDER_IMAGE_FAILURE: ImageCacheFailure = {
  code: 'network',
  message: 'The source sent a placeholder instead of this image.',
};

/** Hashes only bytes whose exact length matches a known placeholder, so real images cost nothing. */
export async function isPlaceholderImage(data: ArrayBuffer): Promise<boolean> {
  const candidates = KNOWN_PLACEHOLDERS.filter((entry) => entry.byteLength === data.byteLength);
  // `crypto.subtle` is absent on an insecure origin; the image is then taken as real.
  const subtle = globalThis.crypto?.subtle as SubtleCrypto | undefined;
  if (candidates.length === 0 || subtle === undefined) return false;
  const digest = new Uint8Array(await subtle.digest('SHA-256', data));
  const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return candidates.some((entry) => entry.sha256 === sha256);
}
