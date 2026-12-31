import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { act, cleanup, render } from '@testing-library/react';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore.js';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HotkeyManager, HotkeysProvider, type HotkeyPlatform } from '../../lib/hotkeys/index.js';
import { AppShellLayout } from '../../layouts/AppShellLayout.js';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  writable: true,
});

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    useLocation: () => ({ pathname: '/library' }),
    useMatches: (opts: { select: (matches: { routeId: string; pathname: string }[]) => unknown }) =>
      opts.select([{ routeId: '/library', pathname: '/library' }]),
    useRouterState: (opts?: { select?: (state: { location: { pathname: string } }) => unknown }) =>
      opts?.select
        ? opts.select({ location: { pathname: '/library' } })
        : { location: { pathname: '/library' } },
    useBlocker: () => {},
    useRouter: () => ({ navigate: vi.fn<(options: unknown) => void>(), subscribe: () => () => {} }),
    useNavigate: () => vi.fn<() => void>(),
    Link: ({ children, to, ...props }: { to: string; children: React.ReactNode }) => (
      <a href={to} {...props}>
        {children}
      </a>
    ),
  };
});

vi.mock('@app/design-system/motion', () => ({
  useReducedMotion: () => false,
  consumeUaRouteTransition: () => false,
  routeEnter: vi.fn<(...args: unknown[]) => unknown>(),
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

function renderWithProviders(ui: React.ReactElement, platform: HotkeyPlatform = 'mac') {
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <HotkeysProvider platform={platform}>
        <ThemeProvider>{ui}</ThemeProvider>
      </HotkeysProvider>
    </QueryClientProvider>,
  );
}

function renderShell(platform: HotkeyPlatform = 'mac') {
  return render(
    <QueryClientProvider client={queryClient}>
      <HotkeysProvider platform={platform}>
        <ThemeProvider>
          <AppShellLayout>
            <div>Content</div>
          </AppShellLayout>
        </ThemeProvider>
      </HotkeysProvider>
    </QueryClientProvider>,
  );
}

function dispatchShellKey(
  key: string,
  options: KeyboardEventInit & { readonly target?: EventTarget; readonly keyCode?: number } = {},
) {
  const { target = document.body, keyCode, ...init } = options;
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  if (keyCode !== undefined) Object.defineProperty(event, 'keyCode', { value: keyCode });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function watchSidebarChanges() {
  const changes: boolean[] = [];
  const unsubscribe = useLayoutStore.subscribe((state, previous) => {
    if (state.sidebarOpen !== previous.sidebarOpen) changes.push(state.sidebarOpen);
  });
  return { changes, unsubscribe };
}

describe('AppShellLayout', () => {
  beforeEach(() => {
    useLayoutStore.setState({
      deviceLayout: 'desktop',
      sidebarOpen: true,
      sidebarExpanded: false,
      navSheetOpen: false,
    });
    useCommandPaletteStore.setState({ isOpen: false, query: '' });
  });

  afterEach(() => {
    cleanup();
    HotkeyManager.resetInstance();
  });

  it('renders sidebar and content on desktop', () => {
    useLayoutStore.setState({ deviceLayout: 'desktop', sidebarOpen: true });
    const html = renderWithProviders(
      <AppShellLayout>
        <div>Content</div>
      </AppShellLayout>,
    );
    expect(html).toContain('Content');
  });

  it('owns the only main landmark, so page content must not add one', () => {
    useLayoutStore.setState({ deviceLayout: 'desktop', sidebarOpen: true });
    const html = renderWithProviders(
      <AppShellLayout>
        <section aria-label="Library">Content</section>
      </AppShellLayout>,
    );
    expect(html.match(/<main[\s>]/g) ?? []).toHaveLength(1);
  });

  it('isolates main as a vertical-only scroller so Store and Settings do not lock on iOS', () => {
    useLayoutStore.setState({ deviceLayout: 'mobile', sidebarOpen: false });
    const { container } = renderShell('mac');
    const main = container.querySelector('main#main-content');
    expect(main).not.toBeNull();
    expect(main!.className).toContain('overflow-x-hidden');
    expect(main!.className).toContain('overflow-y-auto');
    expect(main!.className).not.toMatch(/\boverflow-auto\b/);
  });

  it('locks the shell to a fixed 100dvh viewport and isolates inner main overscroll (#947)', () => {
    useLayoutStore.setState({ deviceLayout: 'mobile', sidebarOpen: false });
    const { container } = renderShell('mac');
    const shell = container.querySelector('[data-app-shell]');
    const main = container.querySelector('main#main-content');
    expect(shell).not.toBeNull();
    expect(main).not.toBeNull();

    const shellClasses = shell!.className.split(/\s+/);
    expect(shellClasses).toEqual(
      expect.arrayContaining(['fixed', 'inset-0', 'h-dvh', 'overflow-hidden', 'overscroll-none']),
    );
    expect(shellClasses).not.toContain('relative');

    const mainClasses = main!.className.split(/\s+/);
    expect(mainClasses).toEqual(
      expect.arrayContaining([
        'min-h-0',
        'overflow-x-hidden',
        'overflow-y-auto',
        'overscroll-y-contain',
        'scroll-fade-overlay-y',
      ]),
    );
    expect(main).toHaveAttribute('data-app-nav-offset');
  });

  it('renders mobile layout with bottom nav', () => {
    useLayoutStore.setState({ deviceLayout: 'mobile', sidebarOpen: true });
    const html = renderWithProviders(
      <AppShellLayout>
        <div>Content</div>
      </AppShellLayout>,
    );
    expect(html).toContain('Content');
    expect(html).toContain('href="/library"');
  });

  it('hides sidebar when closed', () => {
    useLayoutStore.setState({ deviceLayout: 'desktop', sidebarOpen: false });
    const html = renderWithProviders(
      <AppShellLayout>
        <div>Content</div>
      </AppShellLayout>,
    );
    expect(html).toContain('Content');
  });

  it('pins mac: Meta+B, CapsLock B, and the #698 Ctrl+B alternate toggle once, preventing default only when handled', () => {
    renderShell('mac');
    const { changes, unsubscribe } = watchSidebarChanges();

    const mac = dispatchShellKey('b', { metaKey: true });
    expect(mac.defaultPrevented).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(false);

    const alternate = dispatchShellKey('b', { ctrlKey: true });
    expect(alternate.defaultPrevented).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(true);

    const capsLock = dispatchShellKey('B', { metaKey: true });
    expect(capsLock.defaultPrevented).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(false);

    const both = dispatchShellKey('b', { metaKey: true, ctrlKey: true });
    expect(both.defaultPrevented).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(true);

    unsubscribe();
    expect(changes).toEqual([false, true, false, true]);
  });

  for (const platform of ['windows', 'linux'] as const) {
    it(`pins ${platform}: Ctrl+B is the Mod chord and Meta+B remains an alternate, one toggle per press`, () => {
      renderShell(platform);
      const { changes, unsubscribe } = watchSidebarChanges();

      const control = dispatchShellKey('b', { ctrlKey: true });
      expect(control.defaultPrevented).toBe(true);
      expect(useLayoutStore.getState().sidebarOpen).toBe(false);

      const meta = dispatchShellKey('b', { metaKey: true });
      expect(meta.defaultPrevented).toBe(true);
      expect(useLayoutStore.getState().sidebarOpen).toBe(true);

      unsubscribe();
      expect(changes).toEqual([false, true]);
    });
  }

  it('ignores Cmd/Ctrl+B with extra modifiers, repeats, composition or a typing target', () => {
    renderShell('mac');
    const input = document.createElement('input');
    document.body.appendChild(input);
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.appendChild(editable);

    const ignored = [
      dispatchShellKey('b'),
      dispatchShellKey('b', { metaKey: true, altKey: true }),
      dispatchShellKey('b', { metaKey: true, shiftKey: true }),
      dispatchShellKey('b', { ctrlKey: true, shiftKey: true }),
      dispatchShellKey('b', { metaKey: true, repeat: true }),
      dispatchShellKey('b', { metaKey: true, isComposing: true }),
      dispatchShellKey('b', { metaKey: true, keyCode: 229 }),
      dispatchShellKey('Process', { metaKey: true }),
      dispatchShellKey('b', { metaKey: true, target: input }),
      dispatchShellKey('b', { metaKey: true, target: editable }),
    ];
    expect(ignored.every((event) => !event.defaultPrevented)).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(true);
    input.remove();
    editable.remove();

    const alreadyPrevented = new KeyboardEvent('keydown', {
      key: 'b',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    alreadyPrevented.preventDefault();
    act(() => {
      document.body.dispatchEvent(alreadyPrevented);
    });
    expect(useLayoutStore.getState().sidebarOpen).toBe(true);
  });

  it('ignores held-key repeats after a handled press without preventing default again', () => {
    renderShell('mac');
    const first = dispatchShellKey('b', { metaKey: true });
    expect(first.defaultPrevented).toBe(true);
    expect(useLayoutStore.getState().sidebarOpen).toBe(false);

    const repeat = dispatchShellKey('b', { metaKey: true, repeat: true });
    expect(repeat.defaultPrevented).toBe(false);
    expect(useLayoutStore.getState().sidebarOpen).toBe(false);
  });

  it('ignores Cmd/Ctrl+B while the palette, nav sheet or a modal dialog or alertdialog is open', () => {
    renderShell('mac');

    act(() => {
      useCommandPaletteStore.setState({ isOpen: true });
    });
    const palette = dispatchShellKey('b', { metaKey: true });
    act(() => {
      useCommandPaletteStore.setState({ isOpen: false });
    });

    act(() => {
      useLayoutStore.setState({ navSheetOpen: true });
    });
    const navSheet = dispatchShellKey('b', { metaKey: true });
    act(() => {
      useLayoutStore.setState({ navSheetOpen: false });
    });

    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    const dialog = dispatchShellKey('b', { metaKey: true });
    modal.setAttribute('role', 'alertdialog');
    const alertdialog = dispatchShellKey('b', { metaKey: true });
    modal.remove();

    expect([palette, navSheet, dialog, alertdialog].every((event) => !event.defaultPrevented)).toBe(
      true,
    );
    expect(useLayoutStore.getState().sidebarOpen).toBe(true);
  });
});
