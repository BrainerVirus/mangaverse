import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useNavigate } from '@tanstack/react-router';
import { useGSAP } from '@gsap/react';
import {
  Button,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
  Kbd,
} from '@app/design-system';
import { Command } from '@/components/LocalizedChrome';
import {
  commandPaletteEnter,
  commandPaletteExit,
  useReducedMotion,
} from '@app/design-system/motion';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import {
  commandMatchesQuery,
  groupCommandsBySection,
  registry,
  type Command as PaletteCommand,
} from './CommandRegistry';
import { useTheme } from '@/providers/theme-provider.js';
import { usePlatform } from '@/providers/platform-provider.js';
import { useLocalCommands } from './useLocalCommands.js';
import { LocaleScope } from '@/i18n/LocaleScope';

const SECTION_LABELS: Readonly<Record<string, MessageDescriptor>> = {
  Navigation: msg({ id: 'readerSettings.section.navigation', message: 'Navigation' }),
  Recent: msg({ id: 'nav.section.recent', message: 'Recent' }),
  Settings: msg({ id: 'settings.hub', message: 'Settings' }),
  Advanced: msg({ id: 'settings.nav.advanced', message: 'Advanced' }),
  Extensions: msg({ id: 'settings.nav.extensions', message: 'Extensions' }),
  App: msg({ id: 'settings.nav.app', message: 'App' }),
};

function sectionLabel(
  section: string,
  i18n: { _: (descriptor: MessageDescriptor) => string },
): string {
  const descriptor = SECTION_LABELS[section];
  return descriptor === undefined ? section : i18n._(descriptor);
}

const COMMAND_LABELS = {
  goDiscover: msg({ id: 'command.goDiscover', message: 'Go to Discover' }),
  goLibrary: msg({ id: 'command.goLibrary', message: 'Go to Library' }),
  goSearch: msg({ id: 'command.goSearch', message: 'Go to Search' }),
  settings: msg({ id: 'settings.hub', message: 'Settings' }),
  appSettings: msg({ id: 'settings.title', message: 'App settings' }),
  readerSettings: msg({ id: 'readerSettings.title', message: 'Reader settings' }),
  themes: msg({ id: 'command.themes', message: 'Themes' }),
  storage: msg({ id: 'settings.storage', message: 'Storage' }),
  backup: msg({ id: 'nav.backup', message: 'Backup' }),
  advanced: msg({ id: 'settings.nav.advanced', message: 'Advanced' }),
  themeEditor: msg({ id: 'settings.nav.themeEditor', message: 'Theme editor' }),
  diagnostics: msg({ id: 'settings.nav.diagnostics', message: 'Diagnostics' }),
  migration: msg({ id: 'settings.nav.migration', message: 'Migration' }),
  extensions: msg({ id: 'settings.nav.extensions', message: 'Extensions' }),
  toggleSidebar: msg({ id: 'nav.toggleSidebar', message: 'Toggle Sidebar' }),
  toggleTheme: msg({ id: 'command.toggleTheme', message: 'Toggle Theme' }),
} as const;

function useBuiltInCommands() {
  const navigate = useNavigate();
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar);
  const { theme, setTheme } = useTheme();
  const { i18n } = useLingui();
  const locale = i18n.locale;

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-module-registry: `registry` is a module-level mutable registry; registering on mount and unregistering on unmount is subscription bookkeeping. The handlers close over navigate/theme, which have no module-scope home.
  useEffect(() => {
    const label = (descriptor: MessageDescriptor) => i18n._(descriptor);
    const commands: PaletteCommand[] = [
      {
        id: 'nav-discover',
        label: label(COMMAND_LABELS.goDiscover),
        section: 'Navigation',
        keywords: ['discover', 'browse', 'catalog', 'home'],
        handler: () => navigate({ to: '/discover' } as const),
      },
      {
        id: 'nav-library',
        label: label(COMMAND_LABELS.goLibrary),
        section: 'Navigation',
        keywords: ['library', 'saved'],
        handler: () => navigate({ to: '/library' } as const),
      },
      {
        id: 'nav-search',
        label: label(COMMAND_LABELS.goSearch),
        section: 'Navigation',
        keywords: ['search', 'find'],
        handler: () => navigate({ to: '/search' } as const),
      },
      {
        id: 'nav-settings',
        label: label(COMMAND_LABELS.settings),
        section: 'Settings',
        keywords: ['settings', 'preferences', 'all'],
        handler: () => navigate({ to: '/settings' } as const),
      },
      {
        id: 'settings-app',
        label: label(COMMAND_LABELS.appSettings),
        section: 'Settings',
        keywords: ['settings', 'preferences', 'general', 'content', 'performance'],
        handler: () => navigate({ to: '/settings/app' } as const),
      },
      {
        id: 'settings-reader',
        label: label(COMMAND_LABELS.readerSettings),
        section: 'Settings',
        keywords: ['settings', 'reader', 'reading', 'layout', 'gestures'],
        handler: () => navigate({ to: '/settings/reader' } as const),
      },
      {
        id: 'settings-themes',
        label: label(COMMAND_LABELS.themes),
        section: 'Settings',
        keywords: ['themes', 'theme', 'appearance', 'colors', 'dark', 'light'],
        handler: () => navigate({ to: '/theme' } as const),
      },
      {
        id: 'settings-storage',
        label: label(COMMAND_LABELS.storage),
        section: 'Settings',
        keywords: ['storage', 'cache', 'disk', 'space', 'usage'],
        handler: () => navigate({ to: '/storage' } as const),
      },
      {
        id: 'settings-backup',
        label: label(COMMAND_LABELS.backup),
        section: 'Settings',
        keywords: ['backup', 'restore', 'export', 'import'],
        handler: () => navigate({ to: '/backup' } as const),
      },
      {
        id: 'nav-advanced',
        label: label(COMMAND_LABELS.advanced),
        section: 'Advanced',
        keywords: ['advanced', 'tools'],
        handler: () => navigate({ to: '/advanced' } as const),
      },
      {
        id: 'advanced-theme-editor',
        label: label(COMMAND_LABELS.themeEditor),
        section: 'Advanced',
        keywords: ['theme', 'editor', 'custom', 'colors'],
        handler: () => navigate({ to: '/advanced/theme' } as const),
      },
      {
        id: 'advanced-diagnostics',
        label: label(COMMAND_LABELS.diagnostics),
        section: 'Advanced',
        keywords: ['diagnostics', 'debug', 'info', 'logs'],
        handler: () => navigate({ to: '/advanced/diagnostics' } as const),
      },
      {
        id: 'advanced-migration',
        label: label(COMMAND_LABELS.migration),
        section: 'Advanced',
        keywords: ['migration', 'migrate', 'provider', 'move'],
        handler: () => navigate({ to: '/advanced/migration', search: {} } as const),
      },
      {
        id: 'nav-extensions',
        label: label(COMMAND_LABELS.extensions),
        section: 'Extensions',
        keywords: ['extensions', 'plugins', 'providers', 'open'],
        handler: () => navigate({ to: '/extensions' } as const),
      },
      {
        id: 'toggle-sidebar',
        label: label(COMMAND_LABELS.toggleSidebar),
        section: 'App',
        keywords: ['sidebar', 'toggle', 'show', 'hide'],
        handler: () => toggleSidebar(),
      },
      {
        id: 'toggle-theme',
        label: label(COMMAND_LABELS.toggleTheme),
        section: 'App',
        keywords: ['theme', 'dark', 'light', 'mode'],
        handler: () => setTheme(theme === 'light' ? 'dark' : 'light'),
      },
    ];

    for (const command of commands) registry.register(command);
    return () => {
      for (const command of commands) registry.unregister(command.id);
    };
  }, [navigate, toggleSidebar, theme, setTheme, i18n, locale]);
}

export function CommandPalette() {
  return (
    <LocaleScope>
      <LocalizedCommandPalette />
    </LocaleScope>
  );
}

function LocalizedCommandPalette() {
  const { t, i18n } = useLingui();
  const deviceLayout = useLayoutStore((s) => s.deviceLayout);
  const { runtime } = usePlatform();
  const isOpen = useCommandPaletteStore((s) => s.isOpen);
  const query = useCommandPaletteStore((s) => s.query);
  const close = useCommandPaletteStore((s) => s.close);
  const setQuery = useCommandPaletteStore((s) => s.setQuery);
  const reducedMotion = useReducedMotion();
  // The dialog stays open (focus trapped, page inert) until the exit tween
  // ends; `isOpen` is the request, `rendered` what the dialog shows.
  const [rendered, setRendered] = useState(isOpen);
  const backdropRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useBuiltInCommands();
  // The palette has a trigger on the tablet rail and the desktop rail; phones have none.
  const isDesktop = deviceLayout !== 'mobile' || runtime === 'electron';
  const localCommands = useLocalCommands(isDesktop && isOpen);

  // Opening must paint the panel in the same commit as `isOpen` flips true; an
  // effect would paint one frame without it (and would cascade a render).
  if (isOpen && !rendered && isDesktop) {
    setRendered(true);
  }
  // Narrowed to a phone layout, the palette is not drawn: its dialog goes at once, with no exit,
  // so widening again cannot replay it.
  if (!isDesktop && rendered) {
    setRendered(false);
  }

  // The panel leaving once the layout is a phone means the palette went with its
  // trigger. Closing the request then keeps a hidden `isOpen` from popping the palette back
  // when the window widens, and from eating the next Cmd+K on the phone (round-2 retest).
  const attachPanel = useCallback(
    (node: HTMLDivElement | null) => {
      panelRef.current = node;
      return () => {
        panelRef.current = null;
        if (runtime !== 'electron' && useLayoutStore.getState().deviceLayout === 'mobile') {
          useCommandPaletteStore.getState().close();
        }
      };
    },
    [runtime],
  );

  useGSAP(
    () => {
      if (!rendered || !backdropRef.current || !panelRef.current) return;

      if (isOpen) {
        commandPaletteEnter(backdropRef.current, panelRef.current, { reducedMotion });
        return;
      }

      commandPaletteExit(backdropRef.current, panelRef.current, {
        reducedMotion,
        onComplete: () => setRendered(false),
      });
    },
    { dependencies: [isOpen, rendered, reducedMotion] },
  );

  const results = [
    ...registry.search(query),
    ...localCommands.filter((command) => commandMatchesQuery(command, query)),
  ];
  // Grouping moves local-data sections (Recent) ahead of the settings they were
  // registered after; the list renders, and arrows walk, this order.
  const grouped = groupCommandsBySection(results);

  // A command runs from Enter, a press or an agent's `run`, by its id.
  const runCommand = (id: string) => {
    const command = results.find((candidate) => candidate.id === id);
    if (command === undefined) return;
    command.handler();
    close();
  };

  // An agent's `setQuery` with a command's exact label arrives as that
  // command's value (the SDK agent resolves labels to values for every
  // action). Show the label instead, so the field reads, and filters, as if
  // the text had been typed.
  const changeQuery = (next: string) => {
    const named = [...registry.list(), ...localCommands].find((candidate) => candidate.id === next);
    setQuery(named === undefined ? next : named.label);
  };

  if (!isDesktop) return null;

  return (
    <CommandDialog
      open={rendered}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      aria-label={t({ id: 'palette.aria', message: 'Command palette' })}
      backdropRef={backdropRef}
    >
      <Command
        ref={attachPanel}
        aria-label={t({ id: 'nav.commands', message: 'Commands' })}
        query={query}
        onQueryChange={changeQuery}
        // The registry already filtered by label and keywords; the list shows
        // exactly what it rendered, in section order.
        filter={false}
        onAction={runCommand}
      >
        <div className="flex items-center border-b border-border px-3">
          <CommandInput
            placeholder={t({ id: 'palette.searchPlaceholder', message: 'Search commands…' })}
            aria-label={t({ id: 'palette.searchAria', message: 'Search commands' })}
          />
          {/* Proposal §3.4: a visible close affordance for a pointer. Keyboard users have
              Escape, which the chip names, so it stays out of the tab order. */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            tabIndex={-1}
            aria-label={t({ id: 'palette.closeAria', message: 'Close command palette' })}
            onClick={close}
          >
            <Kbd>Esc</Kbd>
          </Button>
        </div>
        <CommandEmpty>{t({ id: 'palette.empty', message: 'No commands found.' })}</CommandEmpty>
        <CommandList aria-label={t({ id: 'nav.commands', message: 'Commands' })}>
          {grouped.map(([section, commands]) => (
            <CommandGroup key={section}>
              <CommandGroupLabel>{sectionLabel(section, i18n)}</CommandGroupLabel>
              {commands.map((command) => (
                <CommandItem key={command.id} value={command.id} label={command.label}>
                  {command.label}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
