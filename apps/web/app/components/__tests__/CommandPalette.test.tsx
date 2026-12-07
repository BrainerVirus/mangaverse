import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { PlatformProvider } from '@/providers/platform-provider.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import type { Command as PaletteCommand } from '../shell/CommandRegistry.js';
import { CommandPalette } from '../shell/CommandPalette.js';

// The one seam: local commands come from the library and provider queries,
// which need the local database. Everything else here is the shipped code:
// the design-system Command on the UI SDK, the store, GSAP and the router.
const local = vi.hoisted(() => ({ commands: [] as PaletteCommand[] }));
vi.mock('../shell/useLocalCommands.js', () => ({
  useLocalCommands: () => local.commands,
}));

function Opener() {
  const open = useCommandPaletteStore((state) => state.open);
  return (
    <button type="button" onClick={open}>
      Open palette
    </button>
  );
}

async function renderShell() {
  const root = createRootRoute({
    component: () => (
      <ThemeProvider>
        <PlatformProvider>
          <Opener />
          <CommandPalette />
        </PlatformProvider>
      </ThemeProvider>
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
    local.commands = [];
  });

  afterEach(() => {
    setInAppReducedMotionPreference(false);
  });

  it('Given the palette is closed, When the shell renders on the server, Then no palette markup is sent', () => {
    const html = renderToString(
      <ThemeProvider>
        <PlatformProvider>
          <CommandPalette />
        </PlatformProvider>
      </ThemeProvider>,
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

  it('Given the palette opens, Then the search field holds focus and sections come in order, local Recent between Navigation and Settings', async () => {
    local.commands = [
      { id: 'recent-manga:test', label: 'Open Test Manga', section: 'Recent', handler: () => {} },
    ];
    await renderShell();
    const { palette } = await openFromButton();

    const sections = within(palette)
      .getAllByRole('group')
      .map((group) => group.firstElementChild?.textContent);
    expect(sections).toEqual(['Navigation', 'Recent', 'Settings', 'Advanced', 'Extensions', 'App']);
    expect(highlighted(palette)).toBe('Go to Discover');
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
      { id: 'recent-continue', label: 'Continue reading Read Me', section: 'Recent', handler },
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
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Given an empty query, When ArrowDown walks the rows, Then it follows the shown order into Recent and Enter runs that row', async () => {
    const handler = vi.fn<() => void>();
    local.commands = [
      { id: 'recent-continue', label: 'Continue reading Read Me', section: 'Recent', handler },
    ];
    await renderShell();
    const { palette, search } = await openFromButton();

    // Navigation has three rows; the fourth shown row is the local Recent one,
    // while the fourth registered command is the first Settings row.
    for (let step = 0; step < 3; step++) await press(search, 'ArrowDown');
    expect(highlighted(palette)).toBe('Continue reading Read Me');
    await press(search, 'ArrowUp');
    expect(highlighted(palette)).toBe('Go to Search');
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
      { id: 'recent-manga:test', label: 'Open Test Manga', section: 'Recent', handler },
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
    expect(Number(panel.style.opacity)).toBeLessThan(1);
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
});
