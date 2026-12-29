import type { ProviderSeriesFacts } from '@app/extensions-sdk';
import type { MangaIdentity } from '@app/shared';

/** What a source said about the series, in the app's shape. */
export function seriesFactsOf(
  facts: ProviderSeriesFacts,
): Pick<MangaIdentity, 'tags' | 'status' | 'releaseYear' | 'demographic'> {
  return {
    tags: (facts.tags ?? []).map(({ id, label }) => ({ id, label })),
    status: facts.status ?? 'unknown',
    ...(facts.releaseYear !== undefined ? { releaseYear: facts.releaseYear } : {}),
    ...(facts.demographic !== undefined ? { demographic: facts.demographic } : {}),
  };
}
