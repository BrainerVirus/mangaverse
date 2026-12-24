import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { MangaIdentity } from '@app/shared';
import type { LocalDataHandle } from '@/data/local-data-handle';
import type { LibraryItem } from '@/features/library/types.js';
import {
  discoverPreviewQueryOptions,
  discoverProvidersQueryOptions,
} from './discover-query-options.js';

const NONE: readonly MangaIdentity[] = [];

export interface SimilarTitles {
  readonly titles: readonly MangaIdentity[];
  /** The Discover section the titles come from, for "See all". */
  readonly section: { readonly provider: string; readonly section: string } | undefined;
}

/**
 * What a library of one title offers next. No source answers "titles like this one" yet, so it is
 * the popular section of the title's own source, from the same saved preview Discover reads. Asked
 * for only while there is a single title; a failure is an absent shelf, never a message.
 */
export function useSimilarTitles(input: {
  readonly db: LocalDataHandle | null;
  readonly only: LibraryItem | undefined;
  /** `undefined` until the setting is read: the source is not asked before that. */
  readonly explicitContent: boolean | undefined;
}): SimilarTitles {
  const { db, only, explicitContent } = input;
  const enabled = db !== null && only !== undefined && explicitContent !== undefined;
  const providers = useQuery({ ...discoverProvidersQueryOptions(db!), enabled });
  const sources = new Set(
    only?.manga.providerMappings.map((mapping) => String(mapping.providerId)),
  );
  const provider = providers.data?.find((candidate) => sources.has(candidate.providerId));
  const section =
    provider?.sections.find((candidate) => candidate.id === 'popular') ?? provider?.sections[0];
  const preview = useQuery({
    ...discoverPreviewQueryOptions(
      db!,
      provider?.providerId ?? '',
      section?.id ?? '',
      explicitContent ?? false,
      provider?.selectionScopeKey,
    ),
    enabled: enabled && section !== undefined,
  });
  const onlyId = only?.manga.id;
  const results = preview.data?.results;
  const titles = useMemo(
    () => results?.filter((title) => title.id !== onlyId) ?? NONE,
    [results, onlyId],
  );
  return {
    titles: enabled ? titles : NONE,
    section:
      provider === undefined || section === undefined
        ? undefined
        : { provider: provider.providerId, section: section.id },
  };
}
