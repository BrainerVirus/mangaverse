import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
  useStateReducer,
} from '@app/design-system';
import { Command } from '@/components/LocalizedChrome';
import {
  commandPaletteEnter,
  commandPaletteExit,
  useReducedMotion,
} from '@app/design-system/motion';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore';
import { useIncognitoStore } from '@/stores/useIncognitoStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { useShortcutsHelpStore } from '@/stores/useShortcutsHelpStore';
import {
  commandMatchesQuery,
  groupCommandsBySection,
  registry,
  type Command as PaletteCommand,
} from './CommandRegistry';
import { useTheme } from '@/providers/theme-provider.js';
import { usePlatform } from '@/providers/platform-provider.js';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { appSettingsQueryOptions } from '@/queries/settings-query-options.js';
import { feedback } from '@/lib/app-feedback.js';
import { useLibraryUpdateCheck } from '@/lib/library-update-check.js';
import { useLibraryTargetCommands, useLocalCommands } from './useLocalCommands.js';
import { usePaletteRecentTargets } from './usePaletteRecentTargets.js';
import {
  buildRecentTargetCommands,
  recentTargetSourceId,
  titleTargetMangaIds,
} from './palette-recent-targets.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { sourcesPlaceName } from '@/lib/store-gate.js';

const SECTION_LABELS: Readonly<Record<string, MessageDescriptor>> = {
  Navigation: msg({ id: 'readerSettings.section.navigation', message: 'Navigation' }),
  Recent: msg({ id: 'nav.section.recent', message: 'Recent' }),
  Resume: msg({ id: 'palette.section.resume', message: 'Resume' }),
  Titles: msg({ id: 'palette.section.titles', message: 'Library titles' }),
  Settings: msg({ id: 'settings.hub', message: 'Settings' }),
  Advanced: msg({ id: 'settings.nav.advanced', message: 'Advanced' }),
  Extensions: sourcesPlaceName(),
  App: msg({ id: 'settings.nav.app', message: 'App' }),
};

function sectionLabel(
  section: string,
  i18n: { _: (descriptor: MessageDescriptor) => string },
): string {
  const descriptor = SECTION_LABELS[section];
  return descriptor === undefined ? section : i18n._(descriptor);
}

function FooterHint({ keys, label }: { readonly keys: readonly string[]; readonly label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="flex items-center gap-1">
        {keys.map((key) => (
          <Kbd key={key} keys={key} />
        ))}
      </span>
      <span>{label}</span>
    </span>
  );
}

const COMMAND_LABELS = {
  goDiscover: msg({ id: 'command.goDiscover', message: 'Go to Discover' }),
  goLibrary: msg({ id: 'command.goLibrary', message: 'Go to Library' }),
  goHistory: msg({ id: 'command.goHistory', message: 'Reading history' }),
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
  extensions: sourcesPlaceName(),
  toggleSidebar: msg({ id: 'nav.toggleSidebar', message: 'Toggle Sidebar' }),
  toggleTheme: msg({ id: 'command.toggleTheme', message: 'Toggle Theme' }),
  incognitoEnable: msg({ id: 'command.incognitoEnable', message: 'Turn on Incognito mode' }),
  incognitoDisable: msg({ id: 'command.incognitoDisable', message: 'Turn off Incognito mode' }),
  checkUpdates: msg({ id: 'palette.checkUpdates', message: 'Check for updates' }),
  checkingUpdates: msg({ id: 'palette.updatesRunning', message: 'Checking for updates…' }),
  shortcutsHelp: msg({ id: 'palette.shortcutsHelp', message: 'Keyboard shortcuts' }),
} as const;

interface BuiltInCommandOptions {
  readonly updatesRunning: boolean;
  readonly onCheckUpdates: () => void;
}

function useBuiltInCommands({ updatesRunning, onCheckUpdates }: BuiltInCommandOptions) {
  const navigate = useNavigate();
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar);
  const incognito = useIncognitoStore((s) => s.enabled);
  const toggleIncognito = useIncognitoStore((s) => s.toggle);
  const { theme, setTheme } = useTheme();
  const { i18n } = useLingui();

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-module-registry: `registry` is a module-level mutable registry; registering on mount and unregistering on unmount is subscription bookkeeping. The handlers close over navigate/theme, which have no module-scope home.
  useEffect(() => {
    const label = (descriptor: MessageDescriptor) => i18n._(descriptor);
    const commands: PaletteCommand[] = [
      {
        id: 'nav-discover',
        label: label(COMMAND_LABELS.goDiscover),
        section: 'Navigation',
        keywords: ['discover', 'browse', 'catalog', 'home'],
        shortcut: ['g', 'd'],
        handler: () => navigate({ to: '/discover' } as const),
      },
      {
        id: 'nav-library',
        label: label(COMMAND_LABELS.goLibrary),
        section: 'Navigation',
        keywords: ['library', 'saved'],
        shortcut: ['g', 'l'],
        handler: () => navigate({ to: '/library' } as const),
      },
      {
        id: 'nav-search',
        label: label(COMMAND_LABELS.goSearch),
        section: 'Navigation',
        keywords: ['search', 'find'],
        shortcut: ['/'],
        handler: () => navigate({ to: '/search' } as const),
      },
      {
        id: 'nav-settings',
        label: label(COMMAND_LABELS.settings),
        section: 'Settings',
        keywords: ['settings', 'preferences', 'all'],
        shortcut: ['g', 's'],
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
        keywords: ['storage', 'cache', 'disk', 'space', 'usage', 'downloads'],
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
        keywords: ['extensions', 'plugins', 'providers', 'sources', 'store', 'shop', 'open'],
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
      {
        id: 'nav-history',
        label: label(COMMAND_LABELS.goHistory),
        section: 'App',
        keywords: ['history', 'reading', 'recent', 'chronological', 'incognito'],
        handler: () => navigate({ to: '/library/history' } as const),
      },
      {
        id: 'toggle-incognito',
        label: label(incognito ? COMMAND_LABELS.incognitoDisable : COMMAND_LABELS.incognitoEnable),
        section: 'App',
        keywords: ['incognito', 'private', 'history', 'pause', 'reading'],
        handler: () => toggleIncognito(),
      },
      {
        id: 'check-updates',
        label: label(COMMAND_LABELS.checkUpdates),
        section: 'App',
        keywords: ['updates', 'check', 'chapters', 'library', 'new'],
        disabled: updatesRunning,
        ...(updatesRunning ? { description: label(COMMAND_LABELS.checkingUpdates) } : {}),
        handler: onCheckUpdates,
      },
      {
        id: 'shortcuts-help',
        label: label(COMMAND_LABELS.shortcutsHelp),
        section: 'App',
        keywords: ['shortcuts', 'keyboard', 'help', 'keys', '?'],
        shortcut: ['?'],
        handler: () => useShortcutsHelpStore.getState().requestOpen(),
      },
    ];

    for (const command of commands) registry.register(command);
    return () => {
      for (const command of commands) registry.unregister(command.id);
    };
  }, [
    navigate,
    toggleSidebar,
    incognito,
    toggleIncognito,
    theme,
    setTheme,
    i18n,
    updatesRunning,
    onCheckUpdates,
  ]);
}

function PaletteCommandRow({ command }: { readonly command: PaletteCommand }) {
  return (
    <CommandItem value={command.id} label={command.label} disabled={command.disabled}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{command.label}</span>
        {command.description === undefined ? null : (
          <span className="truncate type-meta text-muted-foreground">{command.description}</span>
        )}
      </span>
      {command.shortcut === undefined ? null : (
        <span aria-hidden="true" className="ml-2 flex shrink-0 items-center gap-1">
          {command.shortcut.map((keys, index) => (
            <Kbd key={`${keys}-${String(index)}`} keys={keys} />
          ))}
        </span>
      )}
    </CommandItem>
  );
}

function PaletteSearchBox({
  commands,
  onHighlight,
  onClose,
}: {
  readonly commands: readonly PaletteCommand[];
  readonly onHighlight: (value: string) => void;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const firstChoice = commands.find((command) => command.disabled !== true);
  const lastChoice = [...commands].reverse().find((command) => command.disabled !== true);
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key !== 'Home' && event.key !== 'End') return;
    const target = event.key === 'Home' ? firstChoice : lastChoice;
    if (target === undefined) return;
    event.preventDefault();
    onHighlight(target.id);
  };
  return (
    <div className="flex items-center border-b border-border px-3">
      <CommandInput
        placeholder={t({ id: 'palette.searchPlaceholder', message: 'Search commands…' })}
        aria-label={t({ id: 'palette.searchAria', message: 'Search commands' })}
        onKeyDown={handleKeyDown}
      />
      {/* Proposal §3.4: a visible close affordance for a pointer. Keyboard users have
          Escape, which the chip names, so it stays out of the tab order. */}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        tabIndex={-1}
        aria-label={t({ id: 'palette.closeAria', message: 'Close command palette' })}
        onClick={onClose}
      >
        <Kbd>Esc</Kbd>
      </Button>
    </div>
  );
}

function usePaletteHighlight(isOpen: boolean) {
  const [activeValue, setActiveValue] = useStateReducer<string | null, string | null>(
    (_current, next) => next,
    null,
  );
  // Reset when the request closes so the next open auto-highlights the first row again.
  if (!isOpen && activeValue !== null) setActiveValue(null);
  return {
    highlightProps: activeValue === null ? {} : { value: activeValue },
    setActiveValue,
  };
}

function PaletteFooter() {
  const { i18n } = useLingui();
  return (
    <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-3 py-2 type-micro text-muted-foreground">
      <FooterHint
        keys={['mod+k']}
        label={i18n._(msg({ id: 'palette.aria', message: 'Command palette' }))}
      />
      <FooterHint keys={['/']} label={i18n._(COMMAND_LABELS.goSearch)} />
      <FooterHint keys={['g', 'l']} label={i18n._(COMMAND_LABELS.goLibrary)} />
      <FooterHint keys={['g', 'd']} label={i18n._(COMMAND_LABELS.goDiscover)} />
      <FooterHint keys={['g', 's']} label={i18n._(COMMAND_LABELS.settings)} />
      <FooterHint keys={['?']} label={i18n._(COMMAND_LABELS.shortcutsHelp)} />
    </footer>
  );
}

function useUpdateCheckCommand() {
  const { i18n } = useLingui();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const isOpen = useCommandPaletteStore((s) => s.isOpen);
  const dbReady = dbStatus === 'ready' && db !== null;
  const appSettings = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: dbReady && isOpen,
  });
  const updateCheck = useLibraryUpdateCheck({
    db: dbReady ? db : null,
    queryClient,
    explicitContent: appSettings.data?.settings.explicitContent ?? false,
  });
  const checkUpdatesFlow = updateCheck.check;
  const onCheckUpdates = useCallback(() => {
    void checkUpdatesFlow().then((report) => {
      if (report === undefined) return;
      feedback.onSuccess(
        i18n._(msg({ id: 'palette.updatesChecked', message: 'Update check complete.' })),
      );
    });
  }, [checkUpdatesFlow, i18n]);
  return { running: updateCheck.running, onCheckUpdates };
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
  const { highlightProps, setActiveValue } = usePaletteHighlight(isOpen);
  // The dialog stays open (focus trapped, page inert) until the exit tween
  // ends; `isOpen` is the request, `rendered` what the dialog shows.
  const [rendered, setRendered] = useState(isOpen);
  const backdropRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The palette has a trigger on the tablet rail and the desktop rail; phones have none.
  const isDesktop = deviceLayout !== 'mobile' || runtime === 'electron';
  const updateCommand = useUpdateCheckCommand();

  useBuiltInCommands({
    updatesRunning: updateCommand.running,
    onCheckUpdates: updateCommand.onCheckUpdates,
  });
  const localCommands = useLocalCommands(isDesktop && isOpen, query);
  const { targets: recentTargets, record: recordRecentTarget } = usePaletteRecentTargets(
    isDesktop && isOpen,
  );
  const targetLibraryCommands = useLibraryTargetCommands(
    isDesktop && isOpen,
    titleTargetMangaIds(recentTargets),
  );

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
        onComplete: () => {
          setRendered(false);
          useShortcutsHelpStore.getState().flushPending();
        },
      });
    },
    { dependencies: [isOpen, rendered, reducedMotion] },
  );

  const recentCommands =
    query.trim().length === 0 && recentTargets.length > 0
      ? buildRecentTargetCommands(recentTargets, [
          ...registry.list(),
          ...targetLibraryCommands,
          ...localCommands,
        ])
      : [];
  const results = [
    ...recentCommands,
    ...registry.search(query),
    ...localCommands.filter((command) => commandMatchesQuery(command, query)),
  ];
  // Grouping moves Recent targets, Resume and matching library titles into their
  // sections; the list renders, and arrows walk, this order.
  const grouped = groupCommandsBySection(results);
  const displayedCommands = grouped.flatMap(([, commands]) => commands);

  // A command runs from Enter, a press or an agent's `run`, by its id.
  const runCommand = (id: string) => {
    const command = results.find((candidate) => candidate.id === id);
    if (command === undefined || command.disabled === true) return;
    recordRecentTarget({ id: recentTargetSourceId(command.id) });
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
        {...highlightProps}
        onValueChange={setActiveValue}
        onAction={runCommand}
      >
        <PaletteSearchBox
          commands={displayedCommands}
          onHighlight={setActiveValue}
          onClose={close}
        />
        <CommandEmpty>{t({ id: 'palette.empty', message: 'No commands found.' })}</CommandEmpty>
        <CommandList aria-label={t({ id: 'nav.commands', message: 'Commands' })}>
          {grouped.map(([section, commands]) => (
            <CommandGroup key={section}>
              <CommandGroupLabel>{sectionLabel(section, i18n)}</CommandGroupLabel>
              {commands.map((command) => (
                <PaletteCommandRow key={command.id} command={command} />
              ))}
            </CommandGroup>
          ))}
        </CommandList>
        <PaletteFooter />
      </Command>
    </CommandDialog>
  );
}
