import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * #497: a More-sheet link holds its pick until the sheet's exit completes (or a
 * 400 ms fallback), then routes. These cases pin what may cancel or replace that
 * pick. The production E2E (`sheet-link-navigation.spec.ts`) drives the same paths
 * through real taps; unmounting the bar mid-exit has no reachable E2E path (it is
 * mounted for the whole app shell), so it is covered here.
 */
const beforeNavigateListeners = new Set<() => void>();
const router = {
  state: { location: { pathname: '/library' } },
  subscribe: (event: string, listener: () => void) => {
    if (event === 'onBeforeNavigate') beforeNavigateListeners.add(listener);
    return () => {
      beforeNavigateListeners.delete(listener);
    };
  },
};
function emitBeforeNavigate() {
  for (const listener of [...beforeNavigateListeners]) listener();
}
const navigate = vi.fn<(options: { to: string }) => void>();
// What a navigation returns. Kept out of the `vi.fn` above: a mock attaches its own
// `then` to a returned promise to track it, which would hide a missing handler.
const navigation: { result: () => Promise<void> } = { result: () => Promise.resolve() };
const sheet: { onOpenChangeComplete?: (open: boolean) => void } = {};
const onFailure =
  vi.fn<
    (error: unknown, input: { source: string; feedback?: unknown; onRetry?: () => void }) => void
  >();

Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  writable: true,
});

vi.mock('../../lib/app-feedback.js', () => ({ feedback: { onFailure } }));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: (opts: { select: (state: typeof router.state) => unknown }) =>
    opts.select(router.state),
  useBlocker: () => {},
  useRouter: () => router,
  useNavigate: () => (options: { to: string }) => {
    navigate(options);
    return navigation.result();
  },
  Link: ({
    children,
    to,
    ...props
  }: { to: string; children: ReactNode } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@app/design-system', () => ({
  GlassSurface: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  // Always rendered, so a second pick can land while the sheet is "closing".
  Sheet: ({
    children,
    open,
    onOpenChangeComplete,
  }: {
    children: ReactNode;
    open: boolean;
    onOpenChangeComplete?: (open: boolean) => void;
  }) => {
    sheet.onOpenChangeComplete = onOpenChangeComplete;
    return <div data-open={String(open)}>{children}</div>;
  },
  SheetContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetDescription: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SparkIcon: () => null,
  CubeIcon: () => null,
  CloudIcon: () => null,
  FunnelIcon: () => null,
  sheetRowClass: '',
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
}));

const { MobileBottomNav } = await import('../shell/MobileBottomNav.js');
const { ThemeProvider } = await import('@/providers/theme-provider.js');
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const renderNav = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MobileBottomNav />
      </ThemeProvider>
    </QueryClientProvider>,
  );

function pick(label: string) {
  fireEvent.click(screen.getByRole('link', { name: label }));
}

function exitCompletes() {
  act(() => {
    sheet.onOpenChangeComplete?.(false);
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function sheetState() {
  return screen
    .getByRole('link', { name: 'Diagnostics' })
    .closest('[data-open]')
    ?.getAttribute('data-open');
}

describe('MobileBottomNav pending sheet pick', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    router.state.location.pathname = '/library';
    beforeNavigateListeners.clear();
    navigate.mockReset();
    onFailure.mockReset();
    navigation.result = () => Promise.resolve();
    renderNav();
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('Given a pick, Then it routes once when the exit completes and the fallback stays silent', () => {
    pick('Diagnostics');
    expect(sheetState()).toBe('false');
    expect(navigate).not.toHaveBeenCalled();

    exitCompletes();
    advance(1_000);

    expect(navigate.mock.calls).toEqual([[{ to: '/advanced/diagnostics' }]]);
  });

  it('Given a pick whose exit never completes, Then the 400 ms fallback routes it once', () => {
    pick('Backup');
    advance(399);
    expect(navigate).not.toHaveBeenCalled();

    advance(1);
    exitCompletes();
    advance(1_000);

    expect(navigate.mock.calls).toEqual([[{ to: '/backup' }]]);
  });

  it('Given a pick, When More reopens before the exit completes, Then nothing routes', () => {
    pick('Backup');
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    advance(1_000);
    exitCompletes();

    expect(sheetState()).toBe('true');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('Given two picks in a row on the same page, Then only the last one routes, once', () => {
    pick('Diagnostics');
    pick('Backup');
    advance(1_000);
    exitCompletes();
    advance(1_000);

    expect(navigate.mock.calls).toEqual([[{ to: '/backup' }]]);
  });

  it('Given a pick, When the bar unmounts before the exit completes, Then nothing routes', () => {
    pick('Diagnostics');
    cleanup();
    advance(1_000);

    expect(navigate).not.toHaveBeenCalled();
  });

  it('Given a pick, When the page moves on during the exit, Then the later choice wins', () => {
    pick('Diagnostics');
    router.state.location.pathname = '/search';
    exitCompletes();
    advance(1_000);

    expect(navigate).not.toHaveBeenCalled();
  });

  it('Given a pick, When another navigation starts during the exit before pathname updates, Then the pick is cancelled (#909)', () => {
    pick('Diagnostics');
    // A lazy route navigation starts (onBeforeNavigate) while pathname is still '/library'.
    emitBeforeNavigate();
    exitCompletes();
    advance(1_000);

    expect(navigate).not.toHaveBeenCalled();
    expect(beforeNavigateListeners.size).toBe(0);
  });

  it('Given a pick, When a primary bottom-nav tab is clicked during the exit, Then the pick is cancelled immediately (#909)', () => {
    pick('Diagnostics');
    fireEvent.click(screen.getByRole('link', { name: 'Library' }));
    exitCompletes();
    advance(1_000);

    expect(navigate).not.toHaveBeenCalled();
  });

  for (const [path, settle] of [
    ['the exit completes', () => exitCompletes()],
    ['the 400 ms fallback fires', () => advance(400)],
  ] as const) {
    it(`Given a pick whose navigation rejects when ${path}, Then the user is told with a Retry that routes again`, async () => {
      const error = new Error('navigation failed');
      navigation.result = () => Promise.reject(error);
      pick('Diagnostics');
      settle();
      await vi.advanceTimersByTimeAsync(1_000);

      // Exactly one report, through the app's feedback pipeline: logged and toasted.
      expect(navigate.mock.calls).toEqual([[{ to: '/advanced/diagnostics' }]]);
      expect(onFailure).toHaveBeenCalledTimes(1);
      const [reported, input] = onFailure.mock.calls[0] ?? [];
      expect(reported).toBe(error);
      expect(input).toMatchObject({
        source: 'mobile-nav.more-sheet',
        feedback: { surface: 'toast', message: 'Could not open Diagnostics.' },
      });

      // Nothing routes again on its own: no loop, no second toast.
      await vi.advanceTimersByTimeAsync(2_000);
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(onFailure).toHaveBeenCalledTimes(1);

      // Retry routes to the same pick.
      navigation.result = () => Promise.resolve();
      input?.onRetry?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(navigate.mock.calls).toEqual([
        [{ to: '/advanced/diagnostics' }],
        [{ to: '/advanced/diagnostics' }],
      ]);
      expect(onFailure).toHaveBeenCalledTimes(1);
    });
  }
});
