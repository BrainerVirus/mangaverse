import { err, ok, type AppResult } from '@app/shared';
import { platformInvalidUrl } from './errors.js';

export function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isExtensionInstallProtocolUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'mangaverse:' &&
      parsed.hostname === 'install-extension' &&
      parsed.searchParams.has('url')
    );
  } catch {
    return false;
  }
}

/** Full SHA-256 base64url fingerprint, or its grouped 128-bit display form. */
export function isPublisherFingerprint(value: string): boolean {
  return /^(?:[A-Za-z0-9_-]{43}|(?:[A-Za-z0-9_-]{4} ){5}[A-Za-z0-9_-]{2})$/.test(value);
}

export interface RecipeInstallLink {
  readonly recipe: string;
  readonly fp?: string;
}

export function parseMangaverseInstallLink(raw: string): AppResult<RecipeInstallLink> {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return err(platformInvalidUrl('Invalid mangaverse install URL.'));
  }

  if (parsed.protocol !== 'mangaverse:' || parsed.hostname !== 'install-extension') {
    return err(platformInvalidUrl('URL is not a mangaverse install-extension link.'));
  }

  const encoded = parsed.searchParams.get('url');
  if (!encoded || parsed.searchParams.getAll('url').length !== 1) {
    return err(platformInvalidUrl('Missing url query parameter.'));
  }

  let providerUrl: string;
  try {
    // URLSearchParams already decoded the URL. Keep legacy double-encoded links
    // working without decoding escaped query delimiters inside a normal URL.
    providerUrl = isSafeExternalUrl(encoded) ? encoded : decodeURIComponent(encoded);
  } catch {
    return err(platformInvalidUrl('Could not decode provider URL.'));
  }

  if (!isSafeExternalUrl(providerUrl) || new URL(providerUrl).protocol !== 'https:') {
    return err(platformInvalidUrl('Provider URL must use https.'));
  }
  const fp = parsed.searchParams.get('fp');
  if (
    fp !== null &&
    (!isPublisherFingerprint(fp) || parsed.searchParams.getAll('fp').length !== 1)
  ) {
    return err(platformInvalidUrl('Invalid publisher key fingerprint.'));
  }
  return ok({ recipe: providerUrl, ...(fp === null ? {} : { fp }) });
}

export function parseMangaverseInstallExtensionProviderUrl(raw: string): AppResult<string> {
  const link = parseMangaverseInstallLink(raw);
  return link.ok ? ok(link.value.recipe) : link;
}
