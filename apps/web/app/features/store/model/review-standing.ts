/** Whether a review still shows what the store offers. */
import { MANGADEX_MANIFEST } from '@app/extensions/mangadex/manifest';
import type { VerifiedSourceCatalog } from '@app/extensions/core';

import type { StoreSource, StoreSourceState } from './store-source.js';

/**
 * - `current`: the release on screen is the one the store offers.
 * - `changed`: the store offers another release now, so the reader has to look again.
 * - `gone`: the store does not offer the source any more.
 */
export type ReviewStanding = 'current' | 'changed' | 'gone';

const NOT_OFFERED: ReadonlySet<StoreSourceState['kind']> = new Set<StoreSourceState['kind']>([
  'paused',
  'desktop-only',
  'needs-refresh',
  'needs-app-update',
]);

export function selectReviewStanding(
  reviewed: { readonly id: string; readonly digest: string | null },
  sources: readonly StoreSource[],
  catalog: Pick<VerifiedSourceCatalog, 'sources'> | null,
): ReviewStanding {
  // It comes with the app, so no list can change it.
  if (reviewed.id === String(MANGADEX_MANIFEST.id)) return 'current';
  const source = sources.find(({ id }) => id === reviewed.id);
  const listing = catalog?.sources.find(({ id }) => id === reviewed.id);
  if (source === undefined || listing === undefined || NOT_OFFERED.has(source.state.kind)) {
    return 'gone';
  }
  return listing.descriptor.digest === reviewed.digest ? 'current' : 'changed';
}
