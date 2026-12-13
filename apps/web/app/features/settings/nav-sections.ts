import {
  Activity,
  Archive,
  ArrowRightLeft,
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
import type { SettingsNavItem } from './components/SettingsIndexPage.js';

export const SETTINGS_NAV_SECTIONS: readonly {
  readonly title: string;
  readonly items: readonly SettingsNavItem[];
}[] = [
  {
    title: 'General',
    items: [
      {
        label: 'App',
        value: 'Content, storage, and language preferences',
        to: '/settings/app',
        icon: Settings2,
      },
      {
        label: 'Reader',
        value: 'Paged, right-to-left',
        to: '/settings/reader',
        icon: BookOpen,
      },
      {
        label: 'Theme',
        value: 'Hanko Pop, light',
        to: '/theme',
        icon: Palette,
      },
      {
        label: 'Updates',
        value: 'Check for updates',
        to: '/settings/updates',
        icon: RefreshCw,
      },
    ],
  },
  {
    title: 'Data',
    items: [
      {
        label: 'Extensions',
        value: 'Installed sources and provider settings',
        to: '/extensions',
        icon: Puzzle,
      },
      {
        label: 'Backup & restore',
        value: 'Local backup and restore',
        to: '/backup',
        icon: Archive,
      },
      {
        label: 'Storage',
        value: 'Usage and cache controls',
        to: '/storage',
        icon: HardDrive,
      },
    ],
  },
  {
    title: 'Support',
    items: [
      {
        label: 'Onboarding',
        value: 'Replay first-run setup',
        to: '/onboarding',
        icon: Play,
      },
    ],
  },
  {
    title: 'Advanced',
    items: [
      {
        label: 'Advanced',
        value: 'Advanced tools and diagnostics',
        to: '/advanced',
        icon: SlidersHorizontal,
      },
      {
        label: 'Theme editor',
        value: 'Create custom themes',
        to: '/advanced/theme',
        icon: Brush,
      },
      {
        label: 'Diagnostics',
        value: 'Health checks and troubleshooting',
        to: '/advanced/diagnostics',
        icon: Activity,
      },
      {
        label: 'Migration',
        value: 'Move titles between providers',
        to: '/advanced/migration',
        icon: ArrowRightLeft,
      },
    ],
  },
] as const;
