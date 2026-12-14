/**
 * One digest definition for a recipe document, shared by install review, the
 * worker load handshake and any future gateway policy (proposal §4
 * "Installation and provenance"). It hashes stable key order only; it proves
 * integrity, never authenticity.
 */

function sortedValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedValue);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, sortedValue(entry)]),
  );
}

/** Stable text for any JSON document: key order never changes the digest. */
export function canonicalDocumentText(document: unknown): string {
  return JSON.stringify(sortedValue(document));
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (const byte of view) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/** SHA-256 over the canonical document. */
export function recipeDocumentDigest(document: unknown): Promise<string> {
  return sha256Hex(canonicalDocumentText(document));
}

/**
 * A truncated canonical text hash for bounded integrity checks such as the
 * chapter continuation binding. It reuses the same SHA-256 implementation as
 * the document digest; callers choose a bounded hex prefix.
 */
export async function canonicalTextHash(text: string, hexLength = 32): Promise<string> {
  const digest = await sha256Hex(text);
  return digest.slice(0, Math.max(1, Math.min(64, Math.trunc(hexLength))));
}
