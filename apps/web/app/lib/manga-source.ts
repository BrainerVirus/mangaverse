import type { MangaIdentity } from '@app/shared';

/**
 * Opens the title's source page (the default provider mapping's URL, else the first
 * mapping that carries one) in a new tab. Titles without a source URL do nothing.
 */
export function openMangaSource(manga: MangaIdentity): void {
  const mapping =
    manga.providerMappings.find((candidate) => candidate.id === manga.defaultProviderMappingId) ??
    manga.providerMappings.find((candidate) => candidate.providerUrl !== undefined);
  if (mapping?.providerUrl !== undefined) {
    globalThis.open(mapping.providerUrl, '_blank', 'noopener,noreferrer');
  }
}

/** Runs a card overflow action that needs no database handle; false when unhandled. */
export function runSourceAction(manga: MangaIdentity, action: string): boolean {
  if (action !== 'open-source') return false;
  openMangaSource(manga);
  return true;
}
