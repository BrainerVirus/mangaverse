import { createFileRoute } from '@tanstack/react-router';

import { parseHistoryRouteSearch, type HistoryRouteSearch } from '../lib/history-route-search.js';

export const Route = createFileRoute('/library_/history')({
  validateSearch: (search: Record<string, unknown>): HistoryRouteSearch =>
    parseHistoryRouteSearch(search),
});
