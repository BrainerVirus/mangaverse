/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore.js';
import { LocaleScope } from '@/i18n/LocaleScope.js';
import { activateLocale } from '@/i18n/runtime.js';
import { HotkeysProvider } from '../../../lib/hotkeys/index.js';

Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  writable: true,
});

interface BlockerOptions {
  readonly disabled: boolean;
  readonly shouldBlockFn: (args: { action: 'BACK' | 'PUSH' }) => boolean;
}

const mocks = vi.hoisted(() => ({
  blocker: undefined as BlockerOptions | undefined,
  count: 0,
  pathname: '/library',
  navigate: vi.fn<(options: { to: string }) => Promise<void>>(() => Promise.resolve()),
  settings: { themeId: 'hanko-pop', dark: false } as {
    themeId: string;
    dark: boolean;
    appearance?: 'light' | 'dark' | 'system';
    pet?: 'auto' | 'pon' | 'sumi' | string;
  },
  setThemeSettings: vi.fn<(settings: unknown) => void>(),
}));

vi.mock('@/providers/theme-provider.js', () => ({
  useTheme: () => ({
    theme: 'light',
    setTheme: vi.fn<() => void>(),
    settings: mocks.settings,
    setThemeSettings: mocks.setThemeSettings,
    customThemes: [],
    themeDefinition: undefined,
    hydrateThemeSettings: vi.fn<() => void>(),
    registerThemeSettingsPersistence: vi.fn<() => void>(),
    isSaving: false,
    setThemeSaving: vi.fn<() => void>(),
    hydrateThemeDefinitions: vi.fn<() => void>(),
    isLoadingCustomThemes: false,
    isCustomThemesError: false,
    themeNotice: null,
  }),
}));

vi.mock('@/queries/use-unseen-release-count.js', () => ({
  useUnseenReleaseCount: () => mocks.count,
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useRouterState: (opts?: { select?: (state: { location: { pathname: string } }) => unknown }) =>
      opts?.select
        ? opts.select({ location: { pathname: mocks.pathname } })
        : { location: { pathname: mocks.pathname } },
    useBlocker: (options: BlockerOptions) => {
      mocks.blocker = options;
    },
    useRouter: () => ({
      navigate: mocks.navigate,
      state: { location: { pathname: mocks.pathname } },
      subscribe: () => () => {},
    }),
    useNavigate: () => mocks.navigate,
    Link: ({
      children,
      to,
      activeOptions: _activeOptions,
      ...props
    }: { to: string; children: ReactNode; activeOptions?: unknown } & Record<string, unknown>) => (
      <a href={to} {...props}>
        {children}
      </a>
    ),
  };
});

import { DesktopSidebar } from '../DesktopSidebar.js';
import { MobileBottomNav } from '../MobileBottomNav.js';
import { useSidebarToggleHotkey } from '../use-sidebar-toggle-hotkey.js';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <HotkeysProvider platform="mac">
        <LocaleScope>{children}</LocaleScope>
      </HotkeysProvider>
    </QueryClientProvider>
  );
}

function HotkeyProbe() {
  useSidebarToggleHotkey();
  return null;
}

beforeEach(() => {
  mocks.count = 0;
  mocks.pathname = '/library';
  mocks.settings = { themeId: 'hanko-pop', dark: false };
  mocks.setThemeSettings.mockClear();
  mocks.navigate.mockClear();
  useLayoutStore.setState({
    sidebarOpen: true,
    sidebarExpanded: true,
    navSheetOpen: false,
    deviceLayout: 'desktop',
  });
  useCommandPaletteStore.setState({ isOpen: false, query: '' });
});

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

describe('Ink Spine navigation', () => {
  it('Given a zero release count, Then the Library badge is absent and no Extensions attention dot is drawn', () => {
    render(
      <Providers>
        <DesktopSidebar />
      </Providers>,
    );
    const library = screen.getByRole('link', { name: 'Library' });
    expect(library).toHaveAccessibleName('Library');
    expect(document.querySelector('[data-nav-release-badge]')).toBeNull();
    const extensions = screen.getByRole('link', { name: 'Store' });
    expect(extensions).toHaveAccessibleName('Store');
    expect(extensions.querySelector('[data-nav-attention]')).toBeNull();
    expect(screen.queryByRole('img', { name: /attention/i })).toBeNull();
  });

  it('Given unseen chapters, Then the Library count is shown with a count-aware accessible name and never as zero', () => {
    mocks.count = 3;
    render(
      <Providers>
        <DesktopSidebar />
      </Providers>,
    );
    const library = screen.getByRole('link', { name: 'Library, 3 new updates' });
    expect(within(library).getByText('3')).toHaveAttribute('data-nav-release-badge');
    expect(within(screen.getByRole('link', { name: 'Search' })).queryByText('1')).toBeNull();
    expect(within(extensionsLink()).queryByText('0')).toBeNull();
  });

  it('Given a long theme name, Then the theme row stacks name over mode, truncates safely and updates its aria-label', () => {
    mocks.settings = { themeId: 'mecha-draft', dark: false };
    render(
      <Providers>
        <DesktopSidebar />
      </Providers>,
    );
    const row = screen.getByRole('button', { name: 'Theme: Mecha Draft, Light' });
    const name = within(row).getByText('Mecha Draft');
    expect(name).toHaveAttribute('title', 'Mecha Draft');
    expect(name.className).toContain('min-w-0');
    expect(name.className).toContain('overflow-hidden');
    expect(name.className).toContain('text-ellipsis');
    expect(name.className).toContain('whitespace-nowrap');
    const mode = within(row).getByText('Light');
    expect(mode).toHaveAttribute('title', 'Light');
    expect(row.className).toContain('min-h-11');
  });

  it('Given the theme menu, Then it lists the 7 real themes by name alone and a check for the active one, and updates settings preserving pet', async () => {
    mocks.settings = { themeId: 'mecha-draft', dark: true, pet: 'pon' };
    render(
      <Providers>
        <DesktopSidebar />
      </Providers>,
    );
    const trigger = screen.getByRole('button', { name: 'Theme: Mecha Draft, Dark' });
    await act(async () => {
      fireEvent.click(trigger);
    });
    const panel = await screen.findByRole('dialog', { name: 'Theme' });
    const themeGroup = within(panel).getByRole('list', { name: 'Theme' });
    const themeChoices = within(themeGroup).getAllByRole('button');
    expect(themeChoices).toHaveLength(7);
    expect(themeChoices.map((choice) => choice.textContent)).toEqual([
      'Hanko Pop',
      'Sumi & Tone',
      'Sumi Glass',
      'Gekiga',
      'Shōjo Bloom',
      'Neon Yatai',
      'Mecha Draft',
    ]);
    const mecha = within(panel).getByRole('button', { name: /Mecha Draft/ });
    expect(mecha).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel).getByRole('button', { name: /Hanko Pop/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    const summary = within(panel).getByRole('button', { name: 'Sumi & Tone' });
    await act(async () => {
      fireEvent.click(summary);
    });
    expect(mocks.setThemeSettings).toHaveBeenLastCalledWith({
      themeId: 'sumi-tone',
      dark: true,
      pet: 'pon',
    });

    const appearance = within(panel).getByRole('radiogroup', { name: 'Appearance' });
    await act(async () => {
      fireEvent.click(within(appearance).getByRole('radio', { name: 'Light' }));
    });
    expect(mocks.setThemeSettings).toHaveBeenLastCalledWith({
      themeId: 'mecha-draft',
      dark: false,
      appearance: 'light',
      pet: 'pon',
    });
    await act(async () => {
      fireEvent.click(within(appearance).getByRole('radio', { name: 'System' }));
    });
    expect(mocks.setThemeSettings).toHaveBeenLastCalledWith({
      themeId: 'mecha-draft',
      dark: true,
      appearance: 'system',
      pet: 'pon',
    });

    const allThemes = within(panel).getByRole('button', { name: 'All themes…' });
    await act(async () => {
      fireEvent.click(allThemes);
    });
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/theme' });
  });

  it('Given the expanded sidebar, Then collapse toggles the rail and the Mod+\\ hotkey toggles it too while Mod+B still works', async () => {
    render(
      <Providers>
        <HotkeyProbe />
        <DesktopSidebar />
      </Providers>,
    );
    const collapse = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    const keycap = collapse.querySelector('[data-slot="kbd"] [aria-hidden="true"]');
    expect(keycap?.textContent).toMatch(/\\$/);
    expect(keycap?.textContent).not.toMatch(/\\\\/);
    fireEvent.click(collapse);
    expect(useLayoutStore.getState().sidebarExpanded).toBe(false);
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    fireEvent.keyDown(document.body, { key: '\\', metaKey: true });
    expect(useLayoutStore.getState().sidebarExpanded).toBe(true);

    fireEvent.keyDown(document.body, { key: 'b', metaKey: true });
    expect(useLayoutStore.getState().sidebarOpen).toBe(false);
  });

  it('Given the command field, When pressed, Then the existing command palette opens', () => {
    render(
      <Providers>
        <DesktopSidebar />
      </Providers>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Jump to/ }));
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  it('Given the expanded sidebar, Then links keep order, aria-current and a logical tab order', () => {
    render(
      <Providers>
        <DesktopSidebar />
      </Providers>,
    );
    const nav = screen.getByRole('navigation', { name: 'Main' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/discover',
      '/library',
      '/search',
      '/library/history',
      '/extensions',
      '/settings',
    ]);
    expect(within(nav).getByRole('link', { name: 'Library' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const focusables = [...nav.querySelectorAll<HTMLElement>('a, button')].map(
      (element) => element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '',
    );
    expect(focusables.slice(0, 8).map((label) => label.split(/\s/)[0])).toEqual([
      'Jump',
      'Discover',
      'Library',
      'Search',
      'History',
      'Store',
      'Settings',
      'Theme:',
    ]);
  });

  it('Given /library/history, Then History is active in the primary navigation and Library is not', () => {
    mocks.pathname = '/library/history';
    const desktop = render(
      <Providers>
        <DesktopSidebar />
      </Providers>,
    );
    const sidebarNav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(sidebarNav).getByRole('link', { name: 'History' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(sidebarNav).getByRole('link', { name: 'Library' })).not.toHaveAttribute(
      'aria-current',
    );
    desktop.unmount();

    useLayoutStore.setState({ deviceLayout: 'mobile' });
    render(
      <Providers>
        <MobileBottomNav />
      </Providers>,
    );
    const bottomNav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(bottomNav).getByRole('link', { name: 'History' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(bottomNav).getByRole('link', { name: 'Library' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(within(bottomNav).queryByRole('link', { name: 'Store' })).toBeNull();
  });

  it('Given a phone on Store, Then Store is inside the More sheet with active state and navigates when chosen', async () => {
    mocks.pathname = '/extensions';
    useLayoutStore.setState({ deviceLayout: 'mobile' });
    render(
      <Providers>
        <MobileBottomNav />
      </Providers>,
    );
    const bottomNav = screen.getByRole('navigation', { name: 'Primary' });
    expect(bottomNav.querySelectorAll('[aria-current="page"]')).toHaveLength(0);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    });
    const dialog = await screen.findByRole('dialog', { name: 'More' });
    const storeLink = within(dialog).getByRole('link', { name: 'Store' });
    expect(storeLink).toBeVisible();
    expect(storeLink).toHaveAttribute('aria-current', 'page');
    expect(storeLink).toHaveAttribute('href', '/extensions');
    fireEvent.click(storeLink);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/extensions' }));
  });

  it('Given a phone, Then the More sheet carries the theme value with truncation and keeps every destination', async () => {
    mocks.settings = { themeId: 'mecha-draft', dark: false };
    useLayoutStore.setState({ deviceLayout: 'mobile' });
    render(
      <Providers>
        <MobileBottomNav />
      </Providers>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    });
    const dialog = await screen.findByRole('dialog', { name: 'More' });
    const themeRow = within(dialog).getByRole('button', { name: 'Theme: Mecha Draft, Light' });
    const name = within(themeRow).getByText('Mecha Draft');
    expect(name).toHaveAttribute('title', 'Mecha Draft');
    expect(name.className).toContain('min-w-0');
    expect(name.className).toContain('overflow-hidden');
    expect(name.className).toContain('text-ellipsis');
    // The row shows the name alone; its accessible name keeps the mode.
    expect(within(themeRow).queryByText('Light')).toBeNull();
    expect(within(dialog).getByRole('link', { name: 'Store' })).toBeVisible();
    expect(within(dialog).getByRole('link', { name: 'Settings' })).toBeVisible();
    expect(within(dialog).queryByRole('link', { name: 'History' })).toBeNull();
    expect(within(dialog).queryByRole('link', { name: 'Onboarding' })).toBeNull();
    expect(within(dialog).getByRole('link', { name: 'Diagnostics' })).toBeVisible();
  });

  it('Given the theme row in the phone More sheet, Then a theme change persists through the same theme actions preserving pet', async () => {
    useLayoutStore.setState({ deviceLayout: 'mobile' });
    render(
      <Providers>
        <MobileBottomNav />
      </Providers>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    });
    const dialog = await screen.findByRole('dialog', { name: 'More' });
    const trigger = within(dialog).getByRole('button', { name: /^Theme: / });
    await act(async () => {
      fireEvent.click(trigger);
    });
    // The same sheet turns to its Theme page; nothing opens on top of it.
    const themeMenu = await screen.findByRole('dialog', { name: 'Theme' });
    expect(themeMenu).toBe(dialog);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(within(themeMenu).getByRole('button', { name: 'Back' })).toHaveFocus();
    await act(async () => {
      fireEvent.click(within(themeMenu).getByRole('button', { name: /Gekiga/ }));
    });
    expect(mocks.setThemeSettings).toHaveBeenCalledWith({
      themeId: 'gekiga',
      dark: false,
    });
  });

  describe('Given the Theme page of the phone More sheet', () => {
    async function openThemePage() {
      useLayoutStore.setState({ deviceLayout: 'mobile' });
      render(
        <Providers>
          <MobileBottomNav />
        </Providers>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
      const more = await screen.findByRole('dialog', { name: 'More' });
      fireEvent.click(within(more).getByRole('button', { name: /^Theme: / }));
      return screen.findByRole('dialog', { name: 'Theme' });
    }

    async function moreThemeRow() {
      const more = await screen.findByRole('dialog', { name: 'More' });
      return within(more).getByRole('button', { name: /^Theme: / });
    }

    const steps: [string, (page: HTMLElement) => void][] = [
      [
        'its Back button',
        (page) => fireEvent.click(within(page).getByRole('button', { name: 'Back' })),
      ],
      ['Escape', (page) => fireEvent.keyDown(page, { key: 'Escape' })],
      [
        'the browser Back',
        () => {
          expect(mocks.blocker?.disabled).toBe(false);
          act(() => expect(mocks.blocker?.shouldBlockFn({ action: 'BACK' })).toBe(true));
        },
      ],
    ];
    it.each(steps)('When %s is used, Then it returns to More with focus kept', async (_, step) => {
      step(await openThemePage());
      expect(await moreThemeRow()).toHaveFocus();
    });

    it('When the browser goes Back twice, Then the sheet closes and stops holding navigation', async () => {
      await openThemePage();
      act(() => expect(mocks.blocker?.shouldBlockFn({ action: 'PUSH' })).toBe(false));
      act(() => expect(mocks.blocker?.shouldBlockFn({ action: 'BACK' })).toBe(true));
      expect(await moreThemeRow()).toHaveFocus();
      act(() => expect(mocks.blocker?.shouldBlockFn({ action: 'BACK' })).toBe(true));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mocks.blocker?.disabled).toBe(true);
    });

    it('Then the themes are two columns of tiles, the current one outlined, over the Theme editor', async () => {
      mocks.settings = { themeId: 'gekiga', dark: false };
      const page = await openThemePage();
      const list = within(page).getByRole('list', { name: 'Theme' });
      expect(list).toHaveClass('grid', 'grid-cols-2');
      const outlined = within(list)
        .getAllByRole('button')
        .filter((tile) => tile.classList.contains('outline-primary'));
      expect(outlined.map((tile) => tile.textContent)).toEqual(['Gekiga']);
      expect(outlined[0]).toHaveAttribute('aria-pressed', 'true');

      expect(within(page).queryByRole('button', { name: 'All themes…' })).toBeNull();
      fireEvent.click(within(page).getByRole('button', { name: 'Theme editor' }));
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/advanced/theme' }));
    });

    it('When Close is pressed, Then the sheet closes and reopens on More', async () => {
      const page = await openThemePage();
      fireEvent.click(within(page).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
      expect(await screen.findByRole('dialog', { name: 'More' })).toBeVisible();
    });

    describe('on Android, where Back closes the newest live watcher', () => {
      const live: EventTarget[] = [];
      const androidBack = () => {
        const watcher = live.pop();
        expect(watcher, 'a watcher takes Back before the history does').toBeDefined();
        act(() => {
          watcher?.dispatchEvent(new Event('close'));
        });
      };

      beforeEach(() => {
        live.length = 0;
        vi.stubGlobal(
          'CloseWatcher',
          class extends EventTarget {
            constructor() {
              super();
              live.push(this);
            }
            destroy() {
              const index = live.indexOf(this);
              if (index !== -1) live.splice(index, 1);
            }
          },
        );
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
      });
      afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
      });

      it('When Back is pressed twice, Then it returns to More and then closes the sheet', async () => {
        await openThemePage();
        androidBack();
        expect(await moreThemeRow()).toHaveFocus();
        androidBack();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(live).toHaveLength(0);
      });

      it("When the sheet's own Back returned to More, Then one Android Back closes it", async () => {
        const page = await openThemePage();
        fireEvent.click(within(page).getByRole('button', { name: 'Back' }));
        await moreThemeRow();
        expect(live).toHaveLength(1);
        androidBack();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      });

      it('When Close is pressed, Then no watcher is left to hold Back', async () => {
        const page = await openThemePage();
        fireEvent.click(within(page).getByRole('button', { name: 'Close' }));
        expect(live).toHaveLength(0);
      });
    });
  });
});

function extensionsLink() {
  return screen.getByRole('link', { name: 'Store' });
}
