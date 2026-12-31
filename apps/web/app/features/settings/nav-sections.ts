import {
  Activity,
  Archive,
  ArrowRightLeft,
  Bookmark,
  BookOpen,
  Brush,
  HardDrive,
  Palette,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Store,
} from '@app/design-system/icons';
import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import type { IconComponent } from '@app/design-system/icons';
import { sourcesPlaceName } from '@/lib/sources-place.js';
import type { SettingsNavItem } from './components/SettingsIndexPage.js';

interface SettingsNavEntry {
  readonly label: MessageDescriptor;
  readonly to: string;
  readonly icon: IconComponent;
  /** Only in a window of the desktop app: a browser always runs the current version. */
  readonly desktopOnly?: true;
}

export type SettingsNavSectionKey = 'general' | 'data' | 'advanced';

/** The hub's sections as catalog descriptors; `key` is the locale-independent identity. */

export const SETTINGS_NAV_SECTIONS: readonly {
  readonly key: SettingsNavSectionKey;
  readonly title: MessageDescriptor;
  readonly items: readonly SettingsNavEntry[];
}[] = [
  {
    key: 'general',
    title: msg({ id: 'settings.nav.general', message: `General` }),
    items: [
      {
        label: msg({ id: 'settings.nav.app', message: `App` }),
        to: '/settings/app',
        icon: Settings2,
      },
      {
        label: msg({ id: 'settings.nav.reader', message: `Reader` }),
        to: '/settings/reader',
        icon: BookOpen,
      },
      {
        label: msg({ id: 'settings.nav.theme', message: `Theme` }),
        to: '/theme',
        icon: Palette,
      },
      {
        label: msg({ id: 'settings.nav.updates', message: `Updates` }),
        to: '/settings/updates',
        icon: RefreshCw,
        desktopOnly: true,
      },
      {
        label: msg({ id: 'settings.nav.shelves', message: `Smart shelves` }),
        to: '/settings/shelves',
        icon: Bookmark,
      },
    ],
  },
  {
    key: 'data',
    title: msg({ id: 'settings.nav.data', message: `Data` }),
    items: [
      {
        label: sourcesPlaceName,
        to: '/extensions',
        icon: Store,
      },
      {
        label: msg({ id: 'settings.nav.backup', message: `Backup & restore` }),
        to: '/backup',
        icon: Archive,
      },
      {
        label: msg({ id: 'settings.nav.storage', message: `Storage` }),
        to: '/storage',
        icon: HardDrive,
      },
    ],
  },
  {
    key: 'advanced',
    title: msg({ id: 'settings.nav.advanced', message: `Advanced` }),
    items: [
      {
        label: msg({ id: 'settings.nav.advanced', message: `Advanced` }),
        to: '/advanced',
        icon: SlidersHorizontal,
      },
      {
        label: msg({ id: 'settings.nav.themeEditor', message: `Theme editor` }),
        to: '/advanced/theme',
        icon: Brush,
      },
      {
        label: msg({ id: 'settings.nav.diagnostics', message: `Diagnostics` }),
        to: '/advanced/diagnostics',
        icon: Activity,
      },
      {
        label: msg({ id: 'settings.nav.migration', message: `Migration` }),
        to: '/advanced/migration',
        icon: ArrowRightLeft,
      },
    ],
  },
] as const;

/** Resolves the hub's descriptors in the active catalog, without what this device has no use for. */
export function localizeSettingsNav(
  translate: (descriptor: MessageDescriptor) => string,
  {
    sections = SETTINGS_NAV_SECTIONS,
    desktop,
  }: {
    readonly sections?: typeof SETTINGS_NAV_SECTIONS;
    readonly desktop: boolean;
  },
): {
  readonly key: SettingsNavSectionKey;
  readonly title: string;
  readonly items: SettingsNavItem[];
}[] {
  return sections.map((section) => ({
    key: section.key,
    title: translate(section.title),
    items: section.items
      .filter((item) => desktop || item.desktopOnly !== true)
      .map((item) => ({
        label: translate(item.label),
        to: item.to,
        icon: item.icon,
      })),
  }));
}
