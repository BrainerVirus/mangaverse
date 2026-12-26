/** The reading-history filter lives in the URL so Back or reload keeps the query. */
export interface HistoryRouteSearch {
  /** Omitted when blank, so plain `/library/history` stays clean. */
  readonly q?: string | undefined;
}

export function parseHistoryRouteSearch(search: Record<string, unknown>): HistoryRouteSearch {
  const raw = search['q'];
  if (typeof raw !== 'string') return {};
  const trimmed = raw.trim();
  return trimmed.length === 0 ? {} : { q: trimmed };
}

export function historyQueryFromSearch(search: HistoryRouteSearch): string {
  return search.q ?? '';
}

export function historySearchFromQuery(query: string): HistoryRouteSearch {
  const trimmed = query.trim();
  return trimmed.length === 0 ? {} : { q: trimmed };
}
