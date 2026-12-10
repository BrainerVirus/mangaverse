import { createFileRoute } from '@tanstack/react-router';

import { toMangaId } from '@app/shared';
import { getRouteDataDb, waitForRouteData } from '../lib/route-data.js';
import { queryClient as appQueryClient } from '../providers/query-client.js';

export const Route = createFileRoute('/manga/$id')({
  // A hover (intent preload) warms the page's local read; the click also warms the first source
  // refresh of a title with nothing saved, so the page opens complete when it is quick.
  // A hover's match is never reused as is: the click runs the loader again, as a navigation, so
  // the refresh a hover must not start begins at the click rather than once the page mounts.
  preloadStaleTime: 0,
  // A click while a hover's loader is still reading locally reuses that loader, which ran as a
  // hover: promote it, so the source refresh still starts during the navigation.
  beforeLoad: async ({ preload, params, abortController }) => {
    if (preload) return;
    // The detail query graph loads with the navigation, not with the entry chunk.
    const { promoteMangaDetailHover } = await import('../queries/manga-detail-refresh.js');
    promoteMangaDetailHover(toMangaId(params.id), abortController.signal);
  },
  loader: {
    // A return to a title waits too (briefly, see `waitForRouteData`); its cache usually answers.
    staleReloadMode: 'blocking',
    handler: async ({ params, preload, abortController }) => {
      const db = getRouteDataDb();
      if (db === null) return;
      const { warmMangaDetail } = await import('../queries/manga-detail-refresh.js');
      return waitForRouteData(
        warmMangaDetail(appQueryClient, db, toMangaId(params.id), {
          signal: abortController.signal,
          preload,
        }),
      );
    },
  },
});
