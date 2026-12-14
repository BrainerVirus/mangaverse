import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { ShellProviders } from '../ShellProviders.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore';
import { useLayoutStore } from '@/stores/useLayoutStore';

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
    useRouter: () => ({ navigate: vi.fn<(options: unknown) => void>(), subscribe: () => () => {} }),
    useRouterState: (opts?: { select?: (state: { location: { pathname: string } }) => unknown }) =>
      opts?.select
        ? opts.select({ location: { pathname: '/library' } })
        : { location: { pathname: '/library' } },
    useNavigate: () => vi.fn<() => void>(),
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
  useReducedMotion: () => false,
  getReducedMotionPreference: () => false,
  setInAppReducedMotionPreference: vi.fn<(reduced: boolean) => void>(),
  routeEnter: vi.fn<(...args: unknown[]) => unknown>(),
  fadeIn: vi.fn<(...args: unknown[]) => unknown>(),
  commandPaletteEnter: vi.fn<(...args: unknown[]) => unknown>(),
  commandPaletteExit: vi.fn<(...args: unknown[]) => unknown>(),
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
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('renders children without crashing for a returning browser', () => {
    const html = renderToString(
      <ShellProviders initialOnboardingCookie="done">
        <div>Hello</div>
      </ShellProviders>,
    );
    expect(html).toContain('Hello');
  });

  it('server-renders the welcome surface for a first visit', () => {
    const html = renderToString(
      <ShellProviders initialOnboardingCookie={null}>
        <div>Hello</div>
      </ShellProviders>,
    );
    expect(html).toContain('Welcome to MangaVerse');
    expect(html).not.toContain('Hello');
  });

  it('opens the command palette on Cmd+K', async () => {
    await act(async () => {
      root.render(
        <ShellProviders>
          <div>Hello</div>
        </ShellProviders>,
      );
    });

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }),
      );
    });

    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  const pressCmdK = async () => {
    const event = new KeyboardEvent('keydown', {
      key: 'k',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(event);
    });
    return event;
  };

  it('closes the open palette on a second Cmd+K and clears its query', async () => {
    await act(async () => {
      root.render(
        <ShellProviders>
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
        <ShellProviders>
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
});
