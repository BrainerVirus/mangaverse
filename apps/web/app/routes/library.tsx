import { createFileRoute } from '@tanstack/react-router';

import { parseLibraryRouteSearch, type LibraryRouteSearch } from '../lib/library-route-search.js';

export const Route = createFileRoute('/library')({
  validateSearch: (search: Record<string, unknown>): LibraryRouteSearch =>
    parseLibraryRouteSearch(search),
});
