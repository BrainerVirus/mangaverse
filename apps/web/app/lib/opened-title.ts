import type { MangaId, MangaIdentity } from '@app/shared';

/**
 * The title whose card was pressed last. Its page shows this cover and name at once, while the
 * rest is still on its way from the device or the shop.
 */
let opened: MangaIdentity | undefined;

export function rememberOpenedTitle(manga: MangaIdentity): void {
  opened = manga;
}

export function openedTitle(mangaId: MangaId): MangaIdentity | undefined {
  return opened?.id === mangaId ? opened : undefined;
}
