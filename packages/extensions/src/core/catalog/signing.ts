/**
 * Signing side of the source catalogue. Private keys never enter this module:
 * the publisher passes a callback that signs bytes.
 */
import { canonicalDocumentText } from '@app/extensions-sdk';

import { encodeBase64Url } from '../registry-signatures.js';

/**
 * Domain separation for a source catalogue. It stays the same when
 * `formatVersion` goes up, so an older app can still authenticate a newer
 * catalogue and tell the reader to update.
 */
export const SOURCE_CATALOG_SIGNING_DOMAIN = 'mangaverse.catalog.v1' as const;

/** Canonical signing text: the domain, a newline and the document without `signature`. */
export function sourceCatalogSigningText(document: Readonly<Record<string, unknown>>): string {
  const { signature: _signature, ...signed } = document;
  return `${SOURCE_CATALOG_SIGNING_DOMAIN}\n${canonicalDocumentText(signed)}`;
}

/**
 * Signs a catalogue document and returns the envelope text to publish. It does
 * not validate the content: run `verifySourceCatalog` on the result and refuse
 * to publish when it fails or reports rejected sources.
 */
export async function sealSourceCatalog(
  document: Readonly<Record<string, unknown>>,
  sign: (bytes: Uint8Array) => Promise<Uint8Array>,
): Promise<string> {
  const signature = await sign(new TextEncoder().encode(sourceCatalogSigningText(document)));
  return JSON.stringify({ ...document, signature: encodeBase64Url(signature) });
}
