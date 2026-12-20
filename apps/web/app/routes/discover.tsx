import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { queryClient as appQueryClient } from '../providers/query-client.js';
import { getRouteDataDb, waitForRouteData } from '../lib/route-data.js';

const discoverSearchSchema = z.object({
  provider: z.string().optional().catch(undefined),
  section: z.string().optional().catch(undefined),
});

type DiscoverSearch = z.infer<typeof discoverSearchSchema>;

export const Route = createFileRoute('/discover')({
  validateSearch: (search: Record<string, unknown>): DiscoverSearch =>
    discoverSearchSchema.parse(search),
  // Hover (intent preload) and the click warm the feed, so a quick source opens the page complete
  // rather than as a skeleton. The search is read from the location, not declared as loader deps:
  // a provider tab is the same match, so switching tabs never reloads it and never waits.
  loader: {
    // A return to Discover waits too (briefly, see `waitForRouteData`), instead of showing the
    // cached match at once and warming its feed behind the skeleton.
    staleReloadMode: 'blocking',
    handler: async ({ location, abortController, preload }) => {
      const db = getRouteDataDb();
      if (db === null) return;
      // The feed query graph (provider fan-out included) loads with the navigation,
      // not with the entry chunk that gates the first paint. A hover/intent preload
      // reads only the local settings/providers; the preview fan-out waits for the click.
      const { warmDiscover } = await import('../queries/discover-query-options.js');
      return waitForRouteData(
        warmDiscover(
          appQueryClient,
          db,
          location.search as DiscoverSearch,
          abortController.signal,
          { preload },
        ),
      );
    },
  },
});
