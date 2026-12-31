import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ShellProviders } from '../ShellProviders.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { useShortcutsHelpStore } from '@/stores/useShortcutsHelpStore';
import { useQuickLookStore } from '@/stores/useQuickLookStore';
import { HotkeyManager } from '../../lib/hotkeys/index.js';

const installIconPlay = vi.hoisted(() => vi.fn<() => () => void>(() => () => {}));
const installCoverTravel = vi.hoisted(() => vi.fn<() => () => void>(() => () => {}));

const routerMock = vi.hoisted(() => ({
  pathname: '/library',
  navigate: vi.fn<(options: unknown) => void>(),
}));

Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  writable: true,
});

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    useLocation: () => ({ pathname: routerMock.pathname }),
    useMatches: (opts: { select: (matches: { routeId: string; pathname: string }[]) => unknown }) =>
      opts.select([{ routeId: '/library', pathname: routerMock.pathname }]),
    useBlocker: () => {},
    useRouter: () => ({ navigate: routerMock.navigate, subscribe: () => () => {} }),
    useRouterState: (opts?: { select?: (state: { location: { pathname: string } }) => unknown }) =>
      opts?.select
        ? opts.select({ location: { pathname: routerMock.pathname } })
        : { location: { pathname: routerMock.pathname } },
    useNavigate: () => routerMock.navigate,
    Link: ({ children, to, ...props }: { to: string; children: React.ReactNode }) => (
      <a href={to} {...props}>
        {children}
      </a>
    ),
  };
});

vi.mock('../../providers/local-db-provider.js', () => ({
  LocalDbProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLocalDb: () => null,
  useLocalDbStatus: () => 'ready' as const,
  useLocalDbError: () => null,
  useLocalDbRetry: () => vi.fn<() => void>(),
  usePersistenceError: () => null,
  useRetryPersistence: () => vi.fn<() => void>(),
}));

vi.mock('@app/design-system/motion', () => ({
  registerGsapPlugins: vi.fn<() => void>(),
  installIconPlay,
  installCoverTravel,
  consumeUaRouteTransition: () => false,
  useReducedMotion: () => false,
  getReducedMotionPreference: () => false,
  setInAppReducedMotionPreference: vi.fn<(reduced: boolean) => void>(),
  routeEnter: vi.fn<(...args: unknown[]) => unknown>(),
  fadeIn: vi.fn<(...args: unknown[]) => unknown>(),
  commandPaletteEnter: vi.fn<(...args: unknown[]) => unknown>(),
  commandPaletteExit: vi.fn<(...args: unknown[]) => unknown>(),
  pillGlide: vi.fn<(...args: unknown[]) => unknown>(),
  withThemeSwitchGuard: (_root: HTMLElement, apply: () => void) => apply(),
}));

vi.mock('@gsap/react', () => ({
  useGSAP: (callback: () => void) => callback(),
}));

vi.mock('@app/design-system', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Separator: () => null,
    Button: ({ children, ...props }: { children: React.ReactNode }) => (
      <button {...props}>{children}</button>
    ),
    Sheet: ({ children, open }: { children: React.ReactNode; open: boolean }) =>
      open ? <div data-sheet="open">{children}</div> : null,
    SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    cn: (...args: (string | undefined)[]) => args.filter(Boolean).join(' '),
  };
});

describe('ShellProviders', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useCommandPaletteStore.setState({ isOpen: false, query: '' });
    useShortcutsHelpStore.setState({ isOpen: false, pending: false });
    useQuickLookStore.setState({ target: null });
    useLayoutStore.setState({ deviceLayout: 'desktop', navSheetOpen: false });
    routerMock.pathname = '/library';
    routerMock.navigate.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    HotkeyManager.resetInstance();
    vi.unstubAllGlobals();
  });

  it('lets the icons of the whole page play their move', async () => {
    await act(async () => {
      root.render(
        <ShellProviders hotkeyPlatform="mac" initialOnboardingCookie="done">
          <main>Shelf</main>
        </ShellProviders>,
      );
    });
    expect(installIconPlay).toHaveBeenCalled();
    expect(installCoverTravel).toHaveBeenCalled();
  });

  it('routes cold and warm desktop handoffs to review without dropping the pin', async () => {
    const recipe = 'https://example.com/recipe.json';
    const fp = 'A'.repeat(43);
    const raw = `mangaverse://install-extension?${new URLSearchParams({ url: recipe, fp })}`;
    const take = vi
      .fn<() => Promise<{ ok: true; value: string | null }>>()
      .mockResolvedValueOnce({ ok: true, value: raw })
      .mockResolvedValue({ ok: true, value: null });
    vi.stubGlobal('mangaversePlatform', {
      getCapabilities: async () => ({ ok: true, value: {} }),
      protocolGetPendingInstallUrl: take,
    });
    await act(async () => {
      root.render(
        <ShellProviders hotkeyPlatform="mac" initialOnboardingCookie="done">
          <div>Hello</div>
        </ShellProviders>,
      );
    });
    expect(routerMock.navigate).toHaveBeenCalledWith({
      to: '/providers/add',
      search: { recipe, fp },
    });
    routerMock.navigate.mockClear();
    take.mockResolvedValueOnce({ ok: true, value: raw });
    await act(async () => {
      window.dispatchEvent(new Event('mangaverse:install-pending'));
    });
    expect(take).toHaveBeenCalledTimes(2);
    expect(routerMock.navigate).toHaveBeenCalledWith({
      to: '/providers/add',
      search: { recipe, fp },
    });
  });

  it('renders children without crashing for a returning browser', () => {
    const html = renderToString(
      <ShellProviders hotkeyPlatform="mac" initialOnboardingCookie="done">
        <div>Hello</div>
      </ShellProviders>,
    );
    expect(html).toContain('Hello');
  });

  it('server-renders the welcome surface for a first visit', () => {
    const html = renderToString(
      <ShellProviders hotkeyPlatform="mac" initialOnboardingCookie={null}>
        <div>Hello</div>
      </ShellProviders>,
    );
    expect(html).toContain('Welcome to MangaVerse');
    expect(html).not.toContain('Hello');
  });

  it('opens the command palette on Cmd+K', async () => {
    await act(async () => {
      root.render(
        <ShellProviders hotkeyPlatform="mac">
          <div>Hello</div>
        </ShellProviders>,
      );
    });

    await act(async () => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }),
      );
    });

    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  const dispatchKey = async (key: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await act(async () => {
      document.body.dispatchEvent(event);
    });
    return event;
  };

  const renderShell = async () => {
    await act(async () => {
      root.render(
        <ShellProviders hotkeyPlatform="mac">
          <div>Hello</div>
        </ShellProviders>,
      );
    });
    routerMock.navigate.mockClear();
  };

  const pressCmdK = async () => {
    const event = new KeyboardEvent('keydown', {
      key: 'k',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      document.body.dispatchEvent(event);
    });
    return event;
  };

  it('closes the open palette on a second Cmd+K and clears its query', async () => {
    await act(async () => {
      root.render(
        <ShellProviders hotkeyPlatform="mac">
          <div>Hello</div>
        </ShellProviders>,
      );
    });
    useLayoutStore.setState({ deviceLayout: 'desktop' });

    expect((await pressCmdK()).defaultPrevented).toBe(true);
    act(() => {
      useCommandPaletteStore.getState().setQuery('theme');
    });
    expect((await pressCmdK()).defaultPrevented).toBe(true);

    expect(useCommandPaletteStore.getState()).toMatchObject({ isOpen: false, query: '' });
  });

  it('leaves Cmd+K alone on a phone layout, where no palette is drawn, so nothing opens later on widening', async () => {
    await act(async () => {
      root.render(
        <ShellProviders hotkeyPlatform="mac">
          <div>Hello</div>
        </ShellProviders>,
      );
    });
    act(() => {
      useLayoutStore.setState({ deviceLayout: 'mobile' });
    });

    const first = await pressCmdK();
    await pressCmdK();
    await pressCmdK();

    expect(first.defaultPrevented).toBe(false);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it('Given ?, When it is pressed, Then the shell shortcuts help dialog opens and Escape closes it', async () => {
    await renderShell();
    const event = await dispatchKey('?');
    expect(event.defaultPrevented).toBe(true);
    expect(useShortcutsHelpStore.getState().isOpen).toBe(true);
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();

    const focused = document.activeElement ?? document.body;
    await act(async () => {
      focused.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);
  });

  it('Given the reader route, Then shell shortcuts leave ? and / to the reader', async () => {
    routerMock.pathname = '/reader/ch-1';
    await renderShell();
    const question = await dispatchKey('?');
    const slash = await dispatchKey('/');
    await dispatchKey('g');
    await dispatchKey('l');
    expect(question.defaultPrevented).toBe(false);
    expect(slash.defaultPrevented).toBe(false);
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);
    expect(routerMock.navigate).not.toHaveBeenCalled();
  });

  it('Given G then L, Then the router navigates to the library; / navigates to search or focuses its field', async () => {
    routerMock.pathname = '/discover';
    await renderShell();
    await dispatchKey('g');
    await dispatchKey('l');
    expect(routerMock.navigate).toHaveBeenCalledWith({ to: '/library' });

    await dispatchKey('/');
    expect(routerMock.navigate).toHaveBeenLastCalledWith({ to: '/search' });

    const input = document.createElement('input');
    input.setAttribute('data-testid', 'search-input');
    document.body.appendChild(input);
    routerMock.pathname = '/search';
    await renderShell();
    await dispatchKey('/');
    expect(input).toHaveFocus();
    input.remove();
  });

  it('Given the palette or a modal dialog is open, Then shell shortcuts do not fire', async () => {
    await renderShell();
    useCommandPaletteStore.setState({ isOpen: true });
    const paletteQuestion = await dispatchKey('?');
    await dispatchKey('g');
    await dispatchKey('l');
    expect(paletteQuestion.defaultPrevented).toBe(false);
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);
    expect(routerMock.navigate).not.toHaveBeenCalled();

    useCommandPaletteStore.setState({ isOpen: false });
    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    await dispatchKey('?');
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);
    modal.remove();
  });

  it('Given a field target or modifiers, Then shell shortcuts are ignored', async () => {
    await renderShell();
    const input = document.createElement('input');
    document.body.appendChild(input);
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }),
      );
    });
    expect(useShortcutsHelpStore.getState().isOpen).toBe(false);
    const modified = await dispatchKey('/', { metaKey: true });
    expect(modified.defaultPrevented).toBe(false);
    expect(routerMock.navigate).not.toHaveBeenCalled();
    input.remove();
  });

  it('Given HotkeysProvider active, When Cmd+K opens the palette, Then Mod+B is ignored while open and palette typing, arrows and Escape still work', async () => {
    await renderShell();
    const dispatchBodyKey = async (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      await act(async () => {
        document.body.dispatchEvent(event);
      });
      return event;
    };

    // The fresh-profile fallback is the chromeless onboarding layout (no sidebar),
    // so Mod+B has nothing to toggle there; the palette still owns the shortcut while open.
    const sidebarBefore = useLayoutStore.getState().sidebarOpen;
    const outside = await dispatchBodyKey('b', { ctrlKey: true });
    expect(outside.defaultPrevented).toBe(false);
    expect(useLayoutStore.getState().sidebarOpen).toBe(sidebarBefore);
    act(() => {
      useLayoutStore.setState({ sidebarOpen: true });
    });

    expect((await pressCmdK()).defaultPrevented).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    await screen.findByRole('dialog', { name: 'Command palette' });
    const field = screen.getByRole('combobox', { name: 'Search commands' });

    const blocked = await dispatchBodyKey('b', { ctrlKey: true });
    expect(blocked.defaultPrevented).toBe(false);
    expect(useLayoutStore.getState().sidebarOpen).toBe(true);

    fireEvent.change(field, { target: { value: 'reader' } });
    expect(await screen.findByRole('option', { name: 'Reader settings' })).toBeVisible();
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field).toHaveValue('reader');
    fireEvent.keyDown(field, { key: 'Escape' });
    await waitFor(() => expect(useCommandPaletteStore.getState().isOpen).toBe(false));
    expect(useLayoutStore.getState().sidebarOpen).toBe(true);
  });

  it('Given Quick Look is open, When the route changes, Then the preview closes so Back never reopens it', async () => {
    await renderShell();
    act(() => {
      useQuickLookStore.getState().open({ mangaId: 'manga-one' as never });
    });
    expect(useQuickLookStore.getState().target).not.toBeNull();

    routerMock.pathname = '/search';
    await act(async () => {
      root.render(
        <ShellProviders hotkeyPlatform="mac">
          <div>Search</div>
        </ShellProviders>,
      );
    });
    expect(useQuickLookStore.getState().target).toBeNull();
    routerMock.pathname = '/library';
  });
});
