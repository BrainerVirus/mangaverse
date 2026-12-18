import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  extensionsQueryKeys,
  fetchProviderUiInfo,
  type ProviderAffectedTitlesState,
} from '@app/extensions';
import { affectedTitlesForProvider, fetchProviderAffectedTitles } from '@/features/extensions';
import { providerHasAlternateSource } from '@/features/library';
import { useQuery } from '@tanstack/react-query';
import { actionFailureMessage } from '../lib/app-feedback.js';
import { libraryUpdateReportQueryOptions } from './library-query-options.js';

export interface ProviderAffectedTitlesQueryInput {
  readonly db: LocalDataHandle | null;
  readonly providerId: string;
  readonly enabled: boolean;
  readonly errorFallback: string;
  readonly onChooseAnotherSource: (input: {
    readonly mangaId: string;
    readonly providerId: string;
  }) => void;
  readonly onManageProviders: () => void;
}

/** Joins a provider's affected library titles with its last update report for the detail section. */
export function useProviderAffectedTitlesState(
  input: ProviderAffectedTitlesQueryInput,
): ProviderAffectedTitlesState {
  const { db, providerId, enabled, errorFallback, onChooseAnotherSource, onManageProviders } =
    input;
  const ready = enabled && db !== null;
  const reportQuery = useQuery({
    ...libraryUpdateReportQueryOptions(db!),
    enabled: ready,
  });
  const providerInfoQuery = useQuery({
    queryKey: extensionsQueryKeys.ui(),
    queryFn: () => fetchProviderUiInfo(db!),
    enabled: ready,
  });
  const affectedQuery = useQuery({
    queryKey: [...extensionsQueryKeys.all, 'affected-titles', providerId] as const,
    queryFn: () => fetchProviderAffectedTitles(db!, providerId),
    enabled: ready,
  });
  const summary = affectedTitlesForProvider(affectedQuery.data ?? [], reportQuery.data, providerId);
  return {
    titles: summary.titles,
    isLoading: affectedQuery.isLoading,
    error: affectedQuery.isError ? actionFailureMessage(affectedQuery.error, errorFallback) : null,
    hasRecentFailures: summary.hasRecentFailures,
    canChooseAnotherSource: providerHasAlternateSource(providerInfoQuery.data ?? [], providerId),
    onChooseAnotherSource: (title) => onChooseAnotherSource({ mangaId: title.mangaId, providerId }),
    onManageProviders,
    onRetry: () => {
      void affectedQuery.refetch();
    },
  };
}
