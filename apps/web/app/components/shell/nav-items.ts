import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { CloudIcon, CubeIcon, FunnelIcon, SparkIcon } from '@app/design-system';
import {
  ArrowRightLeft,
  BookOpen,
  Compass,
  Puzzle,
  Search,
  Settings,
  Store,
  Zap,
  type LucideIcon,
} from 'lucide-react';

import { isStoreOn, sourcesPlaceName } from '@/lib/store-gate.js';

export interface NavItem {
  readonly label: MessageDescriptor;
  readonly to: string;
  readonly icon: LucideIcon;
  /** Shell shortcut Kbd tokens for this destination, shown in collapsed rail tooltips. */
  readonly shortcut?: readonly string[];
  /** Extra path prefixes that keep this item current, for pages reached through its hub. */
  readonly activeFor?: readonly string[];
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
} as const;
const search = {
  label: msg({ id: 'nav.search', message: 'Search' }),
  to: '/search',
  icon: Search,
  shortcut: ['/'],
} as const;
const extensions = {
  label: sourcesPlaceName(),
  to: '/extensions',
  icon: isStoreOn() ? Store : Puzzle,
} as const;
const settings = {
  label: msg({ id: 'settings.hub', message: 'Settings' }),
  to: '/settings',
  icon: Settings,
  shortcut: ['g', 's'],
  activeFor: ['/backup', '/storage', '/theme', '/advanced'],
} as const;

/**
 * Desktop sidebar. Backup and the Advanced tools are not listed: the Settings hub links to
 * each of them, and the mobile "More" sheet below keeps them one tap away. Onboarding has no
 * replay entry (the wizard is first-run only).
 */
export const sidebarNavGroups: readonly NavGroup[] = [
  { label: msg({ id: 'nav.group.browse', message: 'Browse' }), items: [discover, library, search] },
  {
    label: msg({ id: 'nav.group.manage', message: 'Manage' }),
    items: [extensions, settings],
  },
];

/** Mobile bottom bar tabs. The store has one, and Settings then opens the "More" sheet's list. */
export const mobileTabs: readonly NavItem[] = [
  discover,
  library,
  search,
  isStoreOn() ? extensions : settings,
];

export const themeEditorItem: NavItem = {
  label: msg({ id: 'settings.nav.themeEditor', message: 'Theme editor' }),
  to: '/advanced/theme',
  icon: SparkIcon,
};

/** Mobile "More" sheet: every route the bottom bar and the sidebar do not list. */
export const mobileMoreItems: readonly NavItem[] = [
  isStoreOn()
    ? { ...settings, activeFor: ['/storage', '/theme'] }
    : { ...extensions, icon: CubeIcon },
  { label: msg({ id: 'nav.backup', message: 'Backup' }), to: '/backup', icon: CloudIcon },
  {
    label: msg({ id: 'settings.nav.advanced', message: 'Advanced' }),
    to: '/advanced',
    icon: FunnelIcon,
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

/**
 * The Advanced hub is only current on itself: each tool below it has its own entry. Items with
 * `activeFor` also stay current on the pages their hub links to.
 */
export function isNavActive(currentPath: string, item: Pick<NavItem, 'to' | 'activeFor'>): boolean {
  const { to, activeFor = [] } = item;
  return (
    currentPath === to ||
    (to !== '/advanced' && currentPath.startsWith(to + '/')) ||
    activeFor.some((prefix) => matchesPrefix(currentPath, prefix))
  );
}
