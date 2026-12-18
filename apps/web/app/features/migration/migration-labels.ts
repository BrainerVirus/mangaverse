/** "Title (provider id)" when a match title is known, else the raw target id. */
export function targetMappingLabel(item: {
  readonly targetProviderTitle?: string;
  readonly targetProviderMangaId: string;
}): string {
  return item.targetProviderTitle !== undefined
    ? `${item.targetProviderTitle} (${item.targetProviderMangaId})`
    : item.targetProviderMangaId;
}
