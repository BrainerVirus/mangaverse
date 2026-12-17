import { createFileRoute } from '@tanstack/react-router';

import { parseRecapRouteSearch, type RecapRouteSearch } from '../lib/recap-route-search.js';

export const Route = createFileRoute('/library_/activity')({
  validateSearch: (search: Record<string, unknown>): RecapRouteSearch =>
    parseRecapRouteSearch(search),
});
