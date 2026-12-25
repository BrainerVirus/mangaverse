import { getDefaultProviderId } from '@app/cache';
import { getMangaCoverUrl, type MangaIdentity } from '@app/shared';
import { getProviderBinding } from './provider-registry.js';

/** The source's own larger size of a title's cover, when its package knows one. */
export function largeCoverUrl(manga: MangaIdentity): string | undefined {
  const url = getMangaCoverUrl(manga);
  if (url === undefined) return undefined;
  return getProviderBinding(getDefaultProviderId(manga))?.largeCoverUrl?.(url);
}
