import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import type { NavItem } from './nav-items.js';

/** Display text for the Library nav badge: the count capped at 99+. */
export function releaseBadgeText(count: number): string | undefined {
  if (count <= 0) return undefined;
  return count > 99 ? '99+' : String(count);
}

/** The accessible name of a nav item; the Library item names its unseen release count. */
export function navItemLabel(item: NavItem, releaseCount: number, i18n: I18n): string {
  if (item.to !== '/library' || releaseCount <= 0) return i18n._(item.label);
  return i18n._(
    msg({
      id: 'nav.libraryWithUpdates',
      message: plural(releaseCount, {
        one: 'Library, # new update',
        other: 'Library, # new updates',
      }),
      values: { releaseCount },
    }),
  );
}

/**
 * The Library nav item's unseen release count stamp. It is decorative inside a
 * labelled link (the link's accessible name carries the count), capped at 99+.
 */
export function ReleaseCountBadge({ count }: { readonly count: number }) {
  const text = releaseBadgeText(count);
  if (text === undefined) return null;
  return (
    <span
      data-nav-release-badge=""
      aria-hidden="true"
      className="inline-flex h-5 min-w-5 items-center justify-center rounded-badge border-(length:--edge-width) border-edge bg-primary px-1.5 type-micro font-semibold tabular-nums text-primary-foreground"
    >
      {text}
    </span>
  );
}
