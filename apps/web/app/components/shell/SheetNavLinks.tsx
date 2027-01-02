import type { MouseEvent, ReactNode } from 'react';
import { useLingui } from '@lingui/react/macro';
import { Link, useRouter } from '@tanstack/react-router';
import { cn, sheetRowClass } from '@app/design-system';
import { isNavActive, type NavItem } from './nav-items.js';
import { ReleaseCountBadge } from './ReleaseCountBadge.js';
import { navItemLabel } from './release-badge.js';

/** A plain primary click: modified clicks keep the browser's own link behavior. */
function isPlainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/** The link rows of a nav sheet (the phone "More" sheet, the tablet rail's full navigation). */
export function SheetNavLinks({
  items,
  currentPath,
  onNavigate,
  releaseCount = 0,
  rows = false,
  leading,
}: {
  items: readonly NavItem[];
  currentPath: string;
  onNavigate: (item: NavItem) => void;
  releaseCount?: number;
  /** The bottom sheet's plain 52px rows between hairlines, as the phone More sheet shows them. */
  rows?: boolean;
  /** An extra row rendered above the links in the same inset and divider rhythm. */
  leading?: ReactNode;
}) {
  const { i18n } = useLingui();
  const router = useRouter();
  const preloadTo = (to: string) => {
    void router.preloadRoute({ to }).catch(() => undefined);
  };
  return (
    // `-mx-3` pulls the rows' own 12px inset back out, so each icon lines up with the
    // sheet title while the hover and active fills still reach past the text.
    // A sheet row sits in a square wrapper that carries the hairline: on the rounded row itself
    // the line would bend around its corners.
    <div className={cn('flex flex-col', rows ? 'divide-y divide-border' : '-mx-3 gap-0.5')}>
      {rows && leading !== undefined ? <div>{leading}</div> : leading}
      {items.map((item) => {
        const { to, icon: Icon } = item;
        const label = i18n._(item.label);
        const itemCount = to === '/library' ? releaseCount : 0;
        const isActive = isNavActive(currentPath, item);
        const link = (
          <Link
            key={to}
            to={to}
            activeOptions={{ exact: true }}
            aria-label={navItemLabel(item, itemCount, i18n)}
            aria-current={isActive ? 'page' : undefined}
            onPointerDown={() => preloadTo(to)}
            onClick={(event) => {
              if (!isPlainClick(event)) return;
              // The router Link skips a prevented click; the sheet routes once it has closed.
              event.preventDefault();
              onNavigate(item);
            }}
            className={
              rows
                ? cn(sheetRowClass, isActive && 'bg-muted font-semibold')
                : cn(
                    'flex min-h-11 items-center gap-3 rounded-control px-3 py-2 type-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                    isActive
                      ? 'bg-surface font-semibold text-foreground shadow-sm'
                      : 'text-foreground hover:bg-surface/70',
                  )
            }
          >
            {rows ? (
              <Icon aria-hidden="true" />
            ) : (
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-8 shrink-0 place-items-center rounded-control',
                  isActive ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                )}
              >
                <Icon className="size-5" />
              </span>
            )}
            {label}
            {itemCount > 0 ? (
              <span className="ms-auto">
                <ReleaseCountBadge count={itemCount} />
              </span>
            ) : null}
          </Link>
        );
        return rows ? <div key={to}>{link}</div> : link;
      })}
    </div>
  );
}
