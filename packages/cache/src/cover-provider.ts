import type { MangaIdentity } from '@app/shared';

export function getDefaultProviderId(manga: MangaIdentity): string {
  const defaultMapping = manga.providerMappings.find(
    (mapping) => mapping.id === manga.defaultProviderMappingId,
  );
  return String(defaultMapping?.providerId ?? manga.providerMappings[0]?.providerId ?? 'unknown');
}
