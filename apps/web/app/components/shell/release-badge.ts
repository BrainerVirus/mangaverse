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
    }),
  );
}
