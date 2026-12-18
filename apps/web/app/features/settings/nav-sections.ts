import {
  Activity,
  Archive,
  ArrowRightLeft,
  Bookmark,
  BookOpen,
  Brush,
  HardDrive,
  Palette,
  Play,
  Puzzle,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import type { LucideIcon } from 'lucide-react';
import type { SettingsNavItem } from './components/SettingsIndexPage.js';

interface SettingsNavEntry {
  readonly label: MessageDescriptor;
  readonly value: MessageDescriptor;
  readonly to: string;
  readonly icon: LucideIcon;
}

export type SettingsNavSectionKey = 'general' | 'data' | 'support' | 'advanced';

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
        value: msg({
          id: 'settings.nav.appHint',
          message: `Content, storage, and language preferences`,
        }),
        to: '/settings/app',
        icon: Settings2,
      },
      {
        label: msg({ id: 'settings.nav.reader', message: `Reader` }),
        value: msg({ id: 'settings.nav.readerHint', message: `Paged, right-to-left` }),
        to: '/settings/reader',
        icon: BookOpen,
      },
      {
        label: msg({ id: 'settings.nav.theme', message: `Theme` }),
        value: msg({ id: 'settings.nav.themeHint', message: `Hanko Pop, light` }),
        to: '/theme',
        icon: Palette,
      },
      {
        label: msg({ id: 'settings.nav.updates', message: `Updates` }),
        value: msg({ id: 'settings.nav.updatesHint', message: `Check for updates` }),
        to: '/settings/updates',
        icon: RefreshCw,
      },
      {
        label: msg({ id: 'settings.nav.shelves', message: `Smart shelves` }),
        value: msg({
          id: 'settings.nav.shelvesHint',
          message: `Rule-based library shelves`,
        }),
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
        label: msg({ id: 'settings.nav.extensions', message: `Extensions` }),
        value: msg({
          id: 'settings.nav.extensionsHint',
          message: `Installed sources and provider settings`,
        }),
        to: '/extensions',
        icon: Puzzle,
      },
      {
        label: msg({ id: 'settings.nav.backup', message: `Backup & restore` }),
        value: msg({ id: 'settings.nav.backupHint', message: `Local backup and restore` }),
        to: '/backup',
        icon: Archive,
      },
      {
        label: msg({ id: 'settings.nav.storage', message: `Storage` }),
        value: msg({ id: 'settings.nav.storageHint', message: `Usage and cache controls` }),
        to: '/storage',
        icon: HardDrive,
      },
    ],
  },
  {
    key: 'support',
    title: msg({ id: 'settings.nav.support', message: `Support` }),
    items: [
      {
        label: msg({ id: 'settings.nav.onboarding', message: `Onboarding` }),
        value: msg({ id: 'settings.nav.onboardingHint', message: `Replay first-run setup` }),
        to: '/onboarding',
        icon: Play,
      },
    ],
  },
  {
    key: 'advanced',
    title: msg({ id: 'settings.nav.advanced', message: `Advanced` }),
    items: [
      {
        label: msg({ id: 'settings.nav.advanced', message: `Advanced` }),
        value: msg({ id: 'settings.nav.advancedHint', message: `Advanced tools and diagnostics` }),
        to: '/advanced',
        icon: SlidersHorizontal,
      },
      {
        label: msg({ id: 'settings.nav.themeEditor', message: `Theme editor` }),
        value: msg({ id: 'settings.nav.themeEditorHint', message: `Create custom themes` }),
        to: '/advanced/theme',
        icon: Brush,
      },
      {
        label: msg({ id: 'settings.nav.diagnostics', message: `Diagnostics` }),
        value: msg({
          id: 'settings.nav.diagnosticsHint',
          message: `Health checks and troubleshooting`,
        }),
        to: '/advanced/diagnostics',
        icon: Activity,
      },
      {
        label: msg({ id: 'settings.nav.migration', message: `Migration` }),
        value: msg({ id: 'settings.nav.migrationHint', message: `Move titles between providers` }),
        to: '/advanced/migration',
        icon: ArrowRightLeft,
      },
    ],
  },
] as const;

/** Resolves the hub's descriptors in the active catalog. */
export function localizeSettingsNav(
  translate: (descriptor: MessageDescriptor) => string,
  sections = SETTINGS_NAV_SECTIONS,
): {
  readonly key: SettingsNavSectionKey;
  readonly title: string;
  readonly items: SettingsNavItem[];
}[] {
  return sections.map((section) => ({
    key: section.key,
    title: translate(section.title),
    items: section.items.map((item) => ({
      label: translate(item.label),
      value: translate(item.value),
      to: item.to,
      icon: item.icon,
    })),
  }));
}
