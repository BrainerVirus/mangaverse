/**
 * The one digest definition for a reviewed recipe/descriptor document
 * (proposal §4 "Installation and provenance", §S9 plan compilation).
 *
 * This is deliberately the same canonicalization as
 * `@app/extensions-sdk` `recipe/canonical.ts`: sorted object keys at every
 * depth, arrays in place, then UTF-8 SHA-256. A gateway policy document and the
 * S9 review screen therefore see the same digest for the same bytes.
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

/** Lowercase SHA-256 hex over the canonical document. */
export async function documentDigest(document: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalDocumentText(document));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (const byte of view) hex += byte.toString(16).padStart(2, '0');
  return hex;
}
