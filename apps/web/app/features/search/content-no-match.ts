import type { SearchContentNoMatchState, SearchLanguageScope } from './types.js';

export interface SearchContentNoMatchInput {
  readonly hasQuery: boolean;
  readonly resultCount: number;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly temporaryFilter: string | undefined;
  readonly scopes: readonly SearchLanguageScope[];
}

/**
 * Typed Search no-match state (proposal §5): either a saved selection has no
 * overlap with a provider's declared languages, or the temporary search filter
 * excludes every source / yields no settled results. The temporary filter is
 * an overlay only; the matching UI action clears the query filter and never
 * writes the saved content selection.
 */
export function deriveSearchContentNoMatch(
  input: SearchContentNoMatchInput,
): SearchContentNoMatchState | undefined {
  if (!input.hasQuery) return undefined;
  if (input.temporaryFilter !== undefined) {
    const excluded = input.scopes.filter((scope) => scope.noMatch && scope.source === 'search');
    const settledEmpty = input.resultCount === 0 && !input.pending && !input.failed;
    if (excluded.length === 0 && !(settledEmpty && input.scopes.length > 0)) return undefined;
    const sources =
      excluded.length > 0
        ? excluded.map((scope) => ({
            providerId: scope.providerId,
            label: scope.label,
            available: scope.available,
          }))
        : input.scopes
            .filter((scope) => scope.available.length > 0)
            .map((scope) => ({
              providerId: scope.providerId,
              label: scope.label,
              available: scope.available,
            }));
    return {
      kind: 'temporary-filter',
      sources,
      temporaryFilter: input.temporaryFilter,
    };
  }
  const noMatch = input.scopes.filter((scope) => scope.noMatch && scope.source !== 'search');
  if (noMatch.length === 0) return undefined;
  return {
    kind: 'selection',
    sources: noMatch.map((scope) => ({
      providerId: scope.providerId,
      label: scope.label,
      available: scope.available,
    })),
  };
}
