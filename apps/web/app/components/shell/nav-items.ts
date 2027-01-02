import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import {
  ArrowRightLeft,
  BookOpen,
  Cloud,
  Compass,
  Funnel,
  History,
  Search,
  Settings,
  SparkIcon,
  Store,
  User,
  Zap,
  type IconComponent,
} from '@app/design-system/icons';

import { sourcesPlaceName } from '@/lib/sources-place.js';

export interface NavItem {
  readonly label: MessageDescriptor;
  readonly to: string;
  readonly icon: IconComponent;
  /** Shell shortcut Kbd tokens for this destination, shown in collapsed rail tooltips. */
  readonly shortcut?: readonly string[];
  /** Extra path prefixes that keep this item current, for pages reached through its hub. */
  readonly activeFor?: readonly string[];
  /** Child path prefixes that have their own nav entry and should not keep this item current. */
  readonly excludeFor?: readonly string[];
}

export interface NavGroup {
  readonly label: MessageDescriptor;
  readonly items: readonly NavItem[];
}

const discover = {
  label: msg({ id: 'discover.title', message: 'Discover' }),
  to: '/discover',
  icon: Compass,
  shortcut: ['g', 'd'],
} as const;
const library = {
  label: msg({ id: 'library.title', message: 'Library' }),
  to: '/library',
  icon: BookOpen,
  shortcut: ['g', 'l'],
  excludeFor: ['/library/history'],
} as const;
const search = {
  label: msg({ id: 'nav.search', message: 'Search' }),
  to: '/search',
  icon: Search,
  shortcut: ['/'],
} as const;
const history = {
  label: msg({ id: 'library.history', message: 'History' }),
  to: '/library/history',
  icon: History,
} as const;
const extensions = {
  label: sourcesPlaceName,
  to: '/extensions',
  icon: Store,
} as const;
const settings = {
  label: msg({ id: 'settings.hub', message: 'Settings' }),
  to: '/settings',
  icon: Settings,
  shortcut: ['g', 's'],
  activeFor: ['/profile', '/backup', '/storage', '/theme', '/advanced'],
} as const;

/**
 * Desktop sidebar. Backup and the Advanced tools are not listed: the Settings hub links to
 * each of them, and the mobile "More" sheet below keeps them one tap away. Onboarding has no
 * replay entry (the wizard is first-run only).
 */
export const sidebarNavGroups: readonly NavGroup[] = [
  {
    label: msg({ id: 'nav.group.browse', message: 'Browse' }),
    items: [discover, library, search, history],
  },
  {
    label: msg({ id: 'nav.group.manage', message: 'Manage' }),
    items: [extensions, settings],
  },
];

/** Mobile bottom bar tabs. History takes the fourth slot; Store and Settings open from "More". */
export const mobileTabs: readonly NavItem[] = [discover, library, search, history];

export const themeEditorItem: NavItem = {
  label: msg({ id: 'settings.nav.themeEditor', message: 'Theme editor' }),
  to: '/advanced/theme',
  icon: SparkIcon,
};

/** Mobile "More" sheet: Store and every route the bottom bar does not list. */
export const mobileMoreItems: readonly NavItem[] = [
  extensions,
  { label: msg({ id: 'profile.title', message: 'Profile' }), to: '/profile', icon: User },
  { ...settings, activeFor: ['/storage', '/theme'] },
  { label: msg({ id: 'nav.backup', message: 'Backup' }), to: '/backup', icon: Cloud },
  {
    label: msg({ id: 'settings.nav.advanced', message: 'Advanced' }),
    to: '/advanced',
    icon: Funnel,
  },
  themeEditorItem,
  {
    label: msg({ id: 'settings.nav.diagnostics', message: 'Diagnostics' }),
    to: '/advanced/diagnostics',
    icon: Zap,
  },
  {
    label: msg({ id: 'settings.nav.migration', message: 'Migration' }),
    to: '/advanced/migration',
    icon: ArrowRightLeft,
  },
];

function matchesPrefix(currentPath: string, prefix: string): boolean {
  return currentPath === prefix || currentPath.startsWith(prefix + '/');
}

/** The sidebar order a route transition travels along (proposal m8). */
const NAV_ORDER: readonly NavItem[] = sidebarNavGroups.flatMap((group) => group.items);

export type TabDirection = 'forward' | 'back' | 'none';
export type RouteNavDirection = TabDirection | 'push' | 'pop';

/**
 * Which way a navigation moves through the tab order: deeper into the order is forward, back
 * toward its start is back. Pages outside the tab order (a detail, the reader) and moves within
 * one tab have no direction, so their settle is directionless.
 */
export function navDirection(fromPath: string, toPath: string): TabDirection {
  const fromIndex = NAV_ORDER.findIndex((item) => isNavActive(fromPath, item));
  const toIndex = NAV_ORDER.findIndex((item) => isNavActive(toPath, item));
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return 'none';
  return toIndex > fromIndex ? 'forward' : 'back';
}

const TOP_LEVEL_ROUTES = new Set([
  '/discover',
  '/library',
  '/search',
  '/library/history',
  '/extensions',
  '/settings',
]);

function routeDepth(pathname: string): number {
  if (pathname === '/' || TOP_LEVEL_ROUTES.has(pathname)) return 0;
  if (pathname.startsWith('/reader/')) return -1;
  if (pathname.startsWith('/manga/')) return 1;
  if (pathname === '/advanced') return 1;
  if (pathname.startsWith('/advanced/')) return 2;
  if (
    pathname.startsWith('/settings/') ||
    pathname === '/backup' ||
    pathname === '/profile' ||
    pathname === '/storage' ||
    pathname === '/theme' ||
    pathname.startsWith('/theme/') ||
    pathname.startsWith('/extensions/') ||
    pathname.startsWith('/library/')
  ) {
    return 1;
  }
  return 0;
}

/**
 * Full navigation direction for the shell outlet: cross-tab switches travel along the nav order
 * (`forward`/`back`), while hierarchical drill-ins and returns within a hub or into a title detail
 * travel with a calm `push`/`pop`. Reader transitions stay directionless (`none`).
 */
export function routeTransitionDirection(fromPath: string, toPath: string): RouteNavDirection {
  if (fromPath.startsWith('/reader/') || toPath.startsWith('/reader/')) return 'none';
  const tab = navDirection(fromPath, toPath);
  if (tab !== 'none') return tab;
  const fromDepth = routeDepth(fromPath);
  const toDepth = routeDepth(toPath);
  if (fromDepth < 0 || toDepth < 0 || fromDepth === toDepth) return 'none';
  return toDepth > fromDepth ? 'push' : 'pop';
}

/**
 * The Advanced hub is only current on itself: each tool below it has its own entry. Items with
 * `activeFor` also stay current on the pages their hub links to, and `excludeFor` keeps child
 * routes that have their own primary entry (such as `/library/history`) from also marking a
 * parent entry current.
 */
export function isNavActive(
  currentPath: string,
  item: Pick<NavItem, 'to' | 'activeFor' | 'excludeFor'>,
): boolean {
  const { to, activeFor = [], excludeFor = [] } = item;
  if (excludeFor.some((prefix) => matchesPrefix(currentPath, prefix))) return false;
  return (
    currentPath === to ||
    (to !== '/advanced' && currentPath.startsWith(to + '/')) ||
    activeFor.some((prefix) => matchesPrefix(currentPath, prefix))
  );
}
