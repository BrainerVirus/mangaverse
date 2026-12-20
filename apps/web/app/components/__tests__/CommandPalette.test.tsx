import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { toMangaId } from '@app/shared';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { PlatformProvider } from '@/providers/platform-provider.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { useShortcutsHelpStore } from '@/stores/useShortcutsHelpStore';
import { activateLocale } from '@/i18n/runtime';
import type { Command as PaletteCommand } from '../shell/CommandRegistry.js';
import { CommandPalette } from '../shell/CommandPalette.js';

// The local seams: commands come from the local database (mocked here), recent
// targets from device history, the update flow from the shared controller, and
// result feedback from the toast pipeline. Everything else is the shipped code:
// the design-system Command on the UI SDK, the store, GSAP and the router.
const local = vi.hoisted(() => ({
  commands: [] as PaletteCommand[],
  build: null as ((query: string) => PaletteCommand[]) | null,
  targetCommands: null as ((mangaIds: readonly string[]) => PaletteCommand[]) | null,
}));
vi.mock('../shell/useLocalCommands.js', () => ({
  useLocalCommands: (enabled: boolean, query: string) => {
    if (!enabled) return [];
    return local.build === null ? local.commands : local.build(query);
  },
  useLibraryTargetCommands: (enabled: boolean, mangaIds: readonly string[]) =>
    enabled && local.targetCommands !== null ? local.targetCommands(mangaIds) : [],
}));

const recentMock = vi.hoisted(() => ({
  targets: [] as { id: string }[],
  record: vi.fn<(target: { id: string }) => void>(),
}));
vi.mock('../shell/usePaletteRecentTargets.js', () => ({
  usePaletteRecentTargets: () => recentMock,
}));

const updatesMock = vi.hoisted(() => ({
  running: false,
  check: vi.fn<() => Promise<unknown>>(),
  cancel: vi.fn<() => void>(),
  retry: vi.fn<() => Promise<unknown>>(),
  clearReport: vi.fn<() => Promise<void>>(),
}));
vi.mock('../../lib/library-update-check.js', () => ({
  useLibraryUpdateCheck: () => ({
    running: updatesMock.running,
    report: undefined,
    check: updatesMock.check,
    cancel: updatesMock.cancel,
    retry: updatesMock.retry,
    clearReport: updatesMock.clearReport,
  }),
}));

const feedbackMock = vi.hoisted(() => ({ onSuccess: vi.fn<(message: string) => void>() }));
vi.mock('../../lib/app-feedback.js', () => ({ feedback: feedbackMock }));

function Opener() {
  const open = useCommandPaletteStore((state) => state.open);
  return (
    <button type="button" onClick={open}>
      Open palette
    </button>
  );
}

async function renderShell() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <PlatformProvider>
            <Opener />
            <CommandPalette />
          </PlatformProvider>
        </ThemeProvider>
      </QueryClientProvider>
    ),
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/library'] }),
  });
  await act(async () => {
    render(<RouterProvider router={router as never} />);
    await router.load();
  });
  return router;
}

async function openFromButton() {
  const opener = screen.getByRole('button', { name: 'Open palette' });
  opener.focus();
  await act(async () => {
    fireEvent.click(opener);
  });
  const palette = await screen.findByRole('dialog', { name: 'Command palette' });
  const search = within(palette).getByRole('combobox', { name: 'Search commands' });
  await waitFor(() => expect(search).toHaveFocus());
  return { opener, palette, search };
}

const highlighted = (palette: HTMLElement) =>
  palette.querySelector('[data-slot="command-item"][data-highlighted]')?.textContent;

const optionLabels = (palette: HTMLElement) =>
  within(palette)
    .queryAllByRole('option')
    .map((option) => option.textContent);

async function type(search: HTMLElement, text: string) {
  await act(async () => {
    fireEvent.change(search, { target: { value: text } });
  });
}

async function press(search: HTMLElement, key: string) {
  await act(async () => {
    fireEvent.keyDown(search, { key });
  });
}

describe('CommandPalette', () => {
  beforeEach(() => {
    setInAppReducedMotionPreference(true);
    useLayoutStore.setState({ deviceLayout: 'desktop' });
    useCommandPaletteStore.setState({ isOpen: false, query: '' });
    useShortcutsHelpStore.setState({ isOpen: false, pending: false });
    local.commands = [];
    local.build = null;
    local.targetCommands = null;
    recentMock.targets = [];
    recentMock.record.mockReset();
    updatesMock.running = false;
    updatesMock.check.mockReset().mockResolvedValue(undefined);
    updatesMock.cancel.mockReset();
    updatesMock.retry.mockReset().mockResolvedValue(undefined);
    updatesMock.clearReport.mockReset().mockResolvedValue(undefined);
    feedbackMock.onSuccess.mockReset();
  });

  afterEach(async () => {
    setInAppReducedMotionPreference(false);
    await activateLocale('en');
  });

  it('Given the palette is closed, When the shell renders on the server, Then no palette markup is sent', () => {
    const html = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <PlatformProvider>
            <CommandPalette />
          </PlatformProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    );
    expect(html).not.toContain('Search commands');
  });

  it('Given a mobile layout, When the palette is asked to open, Then nothing renders', async () => {
    useLayoutStore.setState({ deviceLayout: 'mobile' });
    await renderShell();
    await act(async () => {
      useCommandPaletteStore.getState().open();
    });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
  });

  it('Given the palette opens, Then the search field holds focus and sections come in order, local Resume after Navigation', async () => {
    local.commands = [
      { id: 'recent-manga:test', label: 'Open Test Manga', section: 'Resume', handler: () => {} },
    ];
    await renderShell();
    const { palette } = await openFromButton();

    const sections = within(palette)
      .getAllByRole('group')
      .map((group) => group.firstElementChild?.textContent);
    expect(sections).toEqual(['Navigation', 'Resume', 'Settings', 'Advanced', 'Extensions', 'App']);
    expect(highlighted(palette)).toContain('Go to Discover');
  });

  it('Given typed text, Then the registry filter decides by label and keyword, and the first shown row is highlighted', async () => {
    await renderShell();
    const { palette, search } = await openFromButton();

    await type(search, 'cache');
    expect(optionLabels(palette)).toEqual(['Storage']);
    await waitFor(() => expect(highlighted(palette)).toBe('Storage'));

    await type(search, 'zzzz');
    expect(optionLabels(palette)).toEqual([]);
    expect(within(palette).getByText('No commands found.')).toBeVisible();
  });

  it('Given the query matches a local command first, When Enter is pressed, Then that command runs, not a registry one, and the palette closes', async () => {
    const handler = vi.fn<() => void>();
    local.commands = [
      { id: 'recent-continue', label: 'Continue reading Read Me', section: 'Resume', handler },
    ];
    const router = await renderShell();
    const { palette, search } = await openFromButton();

    await type(search, 'read');
    expect(optionLabels(palette)[0]).toBe('Continue reading Read Me');
    await waitFor(() => expect(highlighted(palette)).toBe('Continue reading Read Me'));
    await press(search, 'Enter');

    expect(handler).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/library');
    expect(useCommandPaletteStore.getState()).toMatchObject({ isOpen: false, query: '' });
    expect(recentMock.record).toHaveBeenCalledWith({ id: 'recent-continue' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Given an empty query, When ArrowDown walks the rows, Then it follows the shown order into Resume and Enter runs that row', async () => {
    const handler = vi.fn<() => void>();
    local.commands = [
      { id: 'recent-continue', label: 'Continue reading Read Me', section: 'Resume', handler },
    ];
    await renderShell();
    const { palette, search } = await openFromButton();

    // Navigation has three rows; the fourth shown row is the local Resume one,
    // while the fourth registered command is the first Settings row.
    for (let step = 0; step < 3; step++) await press(search, 'ArrowDown');
    expect(highlighted(palette)).toBe('Continue reading Read Me');
    await press(search, 'ArrowUp');
    expect(highlighted(palette)).toContain('Go to Search');
    await press(search, 'ArrowDown');
    await press(search, 'Enter');

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('Given a settings shortcut, When Enter runs it, Then the router navigates there', async () => {
    const router = await renderShell();
    const { search } = await openFromButton();

    await type(search, 'reader settings');
    await press(search, 'Enter');

    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/reader'));
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it('Given a shown command, When it is pressed, Then it runs once and the palette closes', async () => {
    const handler = vi.fn<() => void>();
    local.commands = [
      { id: 'recent-manga:test', label: 'Open Test Manga', section: 'Resume', handler },
    ];
    await renderShell();
    const { palette } = await openFromButton();

    await act(async () => {
      fireEvent.click(within(palette).getByRole('option', { name: 'Open Test Manga' }));
    });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it('Given typed text, When Escape is pressed, Then the palette closes at once and focus returns to the opener', async () => {
    await renderShell();
    const { opener, search } = await openFromButton();
    await type(search, 'theme');

    await press(search, 'Escape');

    expect(useCommandPaletteStore.getState()).toMatchObject({ isOpen: false, query: '' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('Given motion is allowed, When the palette opens, Then the panel starts hidden and fades in; Given reduced motion, Then it is shown at once', async () => {
    setInAppReducedMotionPreference(false);
    await renderShell();
    const { palette } = await openFromButton();
    const panel = palette.querySelector<HTMLElement>('[data-glass-tier]')!;
    // GSAP owns the inline opacity (start 0, end 1). Under a slow runner the short
    // fade can finish before this assertion, so assert the style was applied and it
    // settles at 1 instead of relying on sampling mid-tween; the enter timeline's
    // starting opacity is covered deterministically in shell-motion.test.ts.
    expect(panel.style.opacity).not.toBe('');
    expect(Number(panel.style.opacity)).toBeLessThanOrEqual(1);
    await waitFor(() => expect(panel.style.opacity).toBe('1'), { timeout: 2_000 });

    await act(async () => {
      useCommandPaletteStore.getState().close();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 2_000 });

    setInAppReducedMotionPreference(true);
    const reopened = await openFromButton();
    expect(reopened.palette.querySelector<HTMLElement>('[data-glass-tier]')!.style.opacity).toBe(
      '1',
    );
  });

  it('Given recent target ids, Then they show under Recent before Navigation with live labels, open titles and record only ids', async () => {
    let router: Awaited<ReturnType<typeof renderShell>> | undefined;
    recentMock.targets = [{ id: 'nav-settings' }, { id: 'library-title:m1' }];
    local.targetCommands = (mangaIds) =>
      mangaIds.includes('m1')
        ? [
            {
              id: 'library-title:m1',
              label: 'Open Library Title',
              section: 'Titles',
              handler: () => {
                void router?.navigate({ to: '/manga/$id', params: { id: toMangaId('m1') } });
              },
            },
          ]
        : [];
    router = await renderShell();
    const { palette } = await openFromButton();

    const groups = within(palette).getAllByRole('group');
    expect(groups.map((group) => group.firstElementChild?.textContent)).toEqual([
      'Recent',
      'Navigation',
      'Settings',
      'Advanced',
      'Extensions',
      'App',
    ]);
    const recent = groups[0]!;
    expect(within(recent).getByRole('option', { name: 'Settings' })).toBeVisible();
    const titleOption = within(recent).getByRole('option', { name: 'Open Library Title' });
    expect(titleOption).toBeVisible();

    await act(async () => {
      fireEvent.click(titleOption);
    });
    await waitFor(() => expect(router?.state.location.pathname).toBe('/manga/m1'));
    expect(recentMock.record).toHaveBeenCalledWith({ id: 'library-title:m1' });
  });

  it('Given recent targets duplicate built-in and Resume commands, When walking by keyboard, Then option values are unique and the recent copy runs its mapped handler once', async () => {
    const continueHandler = vi.fn<() => void>();
    local.commands = [
      {
        id: 'recent-continue',
        label: 'Continue reading Read Me',
        section: 'Resume',
        handler: continueHandler,
      },
    ];
    recentMock.targets = [{ id: 'recent-continue' }, { id: 'nav-library' }, { id: 'nav-settings' }];
    const router = await renderShell();
    const { palette, search } = await openFromButton();

    const allOptions = within(palette).getAllByRole('option');
    const ids = allOptions.map((option) => option.id);
    expect(new Set(ids).size).toBe(ids.length);
    const values = ids.map((id) => /-option-(.+)$/.exec(id)?.[1] ?? id);
    expect(new Set(values).size).toBe(values.length);

    const activeId = () => search.getAttribute('aria-activedescendant');
    const highlighted = () =>
      palette.querySelector<HTMLElement>('[data-slot="command-item"][data-highlighted]');
    const recentGroup = within(palette).getAllByRole('group')[0]!;
    const recentOptions = within(recentGroup).getAllByRole('option');
    expect(recentOptions.map((option) => option.textContent)).toEqual([
      expect.stringContaining('Continue reading Read Me'),
      expect.stringContaining('Go to Library'),
      expect.stringContaining('Settings'),
    ]);

    // Opening highlights the first Recent row, not the first Navigation row.
    await waitFor(() => expect(activeId()).toBe(recentOptions[0]!.id));
    expect(highlighted()).toHaveTextContent('Continue reading Read Me');

    // ArrowDown lands on the second Recent copy, not its duplicate below.
    await press(search, 'ArrowDown');
    await waitFor(() => expect(activeId()).toBe(recentOptions[1]!.id));
    expect(highlighted()?.closest('[role="group"]')).toBe(recentGroup);
    expect(highlighted()).toHaveTextContent('Go to Library');

    await press(search, 'ArrowUp');
    await waitFor(() => expect(activeId()).toBe(recentOptions[0]!.id));

    // Home/End walk the whole list and return to the Recent copy.
    await press(search, 'End');
    await waitFor(() => {
      const last = within(palette).getAllByRole('option').at(-1)!;
      expect(activeId()).toBe(last.id);
    });
    await press(search, 'Home');
    await waitFor(() => expect(activeId()).toBe(recentOptions[0]!.id));

    await press(search, 'Enter');
    expect(continueHandler).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/library');
    expect(recentMock.record).toHaveBeenCalledTimes(1);
    expect(recentMock.record).toHaveBeenCalledWith({ id: 'recent-continue' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Given a recent built-in target, Then opening highlights its Recent copy and Enter runs the mapped source command once', async () => {
    recentMock.targets = [{ id: 'nav-settings' }];
    const router = await renderShell();
    const { palette, search } = await openFromButton();
    const recent = within(palette).getAllByRole('group')[0]!;
    const recentOption = within(recent).getByRole('option', { name: 'Settings' });
    await waitFor(() => expect(search).toHaveAttribute('aria-activedescendant', recentOption.id));

    await press(search, 'Enter');
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings'));
    expect(recentMock.record).toHaveBeenCalledTimes(1);
    expect(recentMock.record).toHaveBeenCalledWith({ id: 'nav-settings' });
  });

  it('Given a stale recent target, Then it is skipped and no Recent section renders', async () => {
    recentMock.targets = [{ id: 'library-title:removed' }, { id: 'gone' }];
    await renderShell();
    const { palette } = await openFromButton();

    expect(within(palette).queryByRole('option', { name: /Open Removed Title/ })).toBeNull();
    expect(
      within(palette)
        .getAllByRole('group')
        .map((group) => group.firstElementChild?.textContent),
    ).not.toContain('Recent');
  });

  it('Given a recent target recorded in English, When the locale switches to Spanish, Then its Recent label uses Spanish catalog copy', async () => {
    await activateLocale('en');
    await renderShell();
    const first = await openFromButton();
    await act(async () => {
      fireEvent.click(within(first.palette).getByRole('option', { name: 'Go to Library' }));
    });
    await waitFor(() => expect(recentMock.record).toHaveBeenCalledWith({ id: 'nav-library' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Only the id is persisted; the next render resolves the live Spanish label.
    recentMock.targets = [{ id: 'nav-library' }];
    await act(async () => {
      await activateLocale('es');
    });
    const opener = screen.getByRole('button', { name: 'Open palette' });
    await act(async () => {
      fireEvent.click(opener);
    });
    const palette = await screen.findByRole('dialog', { name: 'Paleta de comandos' });
    const recent = within(palette).getAllByRole('group')[0]!;
    expect(recent).toHaveTextContent('Recientes');
    expect(within(recent).getByRole('option', { name: 'Ir a Biblioteca' })).toBeVisible();
    expect(within(recent).queryByRole('option', { name: 'Go to Library' })).toBeNull();
    await act(async () => {
      useCommandPaletteStore.getState().close();
    });
  });

  it('Given a typed query, Then matching local library titles render under Titles and open the detail route', async () => {
    let router: Awaited<ReturnType<typeof renderShell>> | undefined;
    local.build = (query) =>
      query === 'doro'
        ? [
            {
              id: 'library-title:m1',
              label: 'Open Dorohedoro',
              section: 'Titles',
              handler: () => {
                void router?.navigate({ to: '/manga/$id', params: { id: toMangaId('m1') } });
              },
            },
          ]
        : [];
    router = await renderShell();
    const { palette, search } = await openFromButton();

    await type(search, 'doro');
    await waitFor(() =>
      expect(within(palette).getByRole('option', { name: 'Open Dorohedoro' })).toBeVisible(),
    );
    expect(within(palette).getByRole('group')).toHaveTextContent('Library titles');

    await act(async () => {
      fireEvent.click(within(palette).getByRole('option', { name: 'Open Dorohedoro' }));
    });
    await waitFor(() => expect(router?.state.location.pathname).toBe('/manga/m1'));
    expect(recentMock.record).toHaveBeenCalledWith({ id: 'library-title:m1' });
  });

  it('Given Check for updates runs, Then it invokes the explicit check flow and toasts completion; while running it is disabled and pending', async () => {
    updatesMock.check.mockResolvedValue({ status: 'done', startedAt: '', items: [] });
    await renderShell();
    const first = await openFromButton();
    await type(first.search, 'updates');
    const option = within(first.palette).getByRole('option', { name: 'Check for updates' });
    expect(option).toBeVisible();
    await act(async () => {
      fireEvent.click(option);
    });
    expect(updatesMock.check).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(feedbackMock.onSuccess).toHaveBeenCalledWith('Update check complete.'),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    updatesMock.running = true;
    updatesMock.check.mockClear();
    const second = await openFromButton();
    await type(second.search, 'updates');
    const pending = within(second.palette).getByRole('option', { name: /Check for updates/ });
    expect(pending).toHaveTextContent('Checking for updates…');
    expect(pending).toHaveAttribute('data-disabled');
    await press(second.search, 'Enter');
    expect(updatesMock.check).not.toHaveBeenCalled();
  });

  it('Given Storage is chosen, Then it navigates to the storage route; Toggle Theme still switches the theme', async () => {
    const router = await renderShell();
    const { search } = await openFromButton();
    await type(search, 'storage');
    await press(search, 'Enter');
    await waitFor(() => expect(router.state.location.pathname).toBe('/storage'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const before = document.documentElement.classList.value;
    const reopened = await openFromButton();
    await type(reopened.search, 'toggle theme');
    await press(reopened.search, 'Enter');
    await waitFor(() => expect(document.documentElement.classList.value).not.toBe(before));
  });

  it('Given Shortcuts help runs, Then the shell shortcuts dialog is requested after the palette closes', async () => {
    await renderShell();
    const { search } = await openFromButton();
    await type(search, 'keyboard shortcuts');
    expect(
      within(screen.getByRole('dialog')).getByRole('option', { name: 'Keyboard shortcuts' }),
    ).toBeVisible();
    await press(search, 'Enter');

    await waitFor(() => expect(useShortcutsHelpStore.getState().isOpen).toBe(true));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull(),
    );
  });

  it('Given the palette open, Then shell shortcut Kbd hints render next to commands and in the footer', async () => {
    await renderShell();
    const { palette } = await openFromButton();

    const library = within(palette).getByRole('option', { name: 'Go to Library' });
    const libraryKeys = [...library.querySelectorAll('[data-slot="kbd"]')].map(
      (kbd) => kbd.querySelector('[aria-hidden="true"]')?.textContent,
    );
    expect(libraryKeys).toEqual(['G', 'L']);
    const searchHint = [
      ...within(palette)
        .getByRole('option', { name: 'Go to Search' })
        .querySelectorAll('[data-slot="kbd"]'),
    ].map((kbd) => kbd.querySelector('[aria-hidden="true"]')?.textContent);
    expect(searchHint).toEqual(['/']);
    const helpKeys = [
      ...within(palette)
        .getByRole('option', { name: 'Keyboard shortcuts' })
        .querySelectorAll('[data-slot="kbd"]'),
    ].map((kbd) => kbd.querySelector('[aria-hidden="true"]')?.textContent);
    expect(helpKeys).toEqual(['?']);

    const footer = palette.querySelector('footer')!;
    expect(footer).toHaveTextContent('Go to Library');
    expect(footer).toHaveTextContent('Go to Discover');
    expect(footer).toHaveTextContent('Go to Search');
    expect(footer).toHaveTextContent('Settings');
    expect(footer).toHaveTextContent('Keyboard shortcuts');
    const footerKeys = [...footer.querySelectorAll('[data-slot="kbd"]')].map(
      (kbd) => kbd.querySelector('[aria-hidden="true"]')?.textContent,
    );
    expect(footerKeys).toEqual(expect.arrayContaining(['/', 'G', 'L', 'D', 'S', '?']));
    expect(footerKeys.some((key) => key === '⌘K' || key === 'Ctrl+K')).toBe(true);
  });
});
