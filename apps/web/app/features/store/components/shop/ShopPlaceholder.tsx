import { cn } from '@app/design-system';

import { SHOP_VIEW_BOX } from './ShopArt.js';

/**
 * Holds a shop's exact box while the street loads, or, `still`, while the shop is too far away to
 * be drawn. Decorative: the street says it is loading.
 */
export function ShopPlaceholder({ still = false }: { readonly still?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox={SHOP_VIEW_BOX}
      className={cn('block h-auto w-full', !still && 'animate-pulse motion-reduce:animate-none')}
    >
      <path d="M-4 132L26 86H274L304 132zM12 132H288V470H12z" className="fill-muted" />
      <path
        d="M47 152h50v62h-50zM125 152h50v62h-50zM203 152h50v62h-50zM18 232h264v52H18zM26 322h146v116H26zM188 322h86v148h-86z"
        className="fill-background"
      />
    </svg>
  );
}
