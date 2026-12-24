/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The pill glide (m3) re-measures on resize so the pill tracks its cell. The subscription must
 * be singular for the bar's lifetime: `useGSAP` cleanups run at unmount, so subscribing inside
 * the per-navigation callback stacked one stale handler per navigation and a single resize
 * measured once per navigation. This counts container measurements (one per placement) around
 * one dispatched resize after rapid navigations.
 */
const router = { state: { location: { pathname: '/library' } } };

vi.mock('../../../lib/app-feedback.js', () => ({ feedback: { onFailure: vi.fn<() => void>() } }));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: (opts: { select: (state: typeof router.state) => unknown }) =>
    opts.select(router.state),
  useBlocker: () => {},
  useRouter: () => router,
  useNavigate: () => vi.fn<() => void>(),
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
  Sheet: ({ children, open }: { children: ReactNode; open: boolean }) =>
    open ? <div>{children}</div> : null,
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

const { MobileBottomNav } = await import('../MobileBottomNav.js');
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

describe('usePillGlide resize subscription', () => {
  beforeEach(() => {
    router.state.location.pathname = '/library';
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('Given rapid tab navigations, When a resize fires, Then the pill measures exactly once', () => {
    const { container, rerender } = renderNav();
    const track = container.querySelector<HTMLElement>('div.safe-area-x');
    expect(track).not.toBeNull();
    const measure = vi.spyOn(track!, 'getBoundingClientRect');

    // Rapid A->B->A->B->A tab navigations; each re-runs placement (and, before the fix,
    // stacked another resize handler).
    for (const pathname of ['/search', '/library', '/search', '/library', '/search']) {
      router.state.location.pathname = pathname;
      rerender(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <MobileBottomNav />
          </ThemeProvider>
        </QueryClientProvider>,
      );
    }
    // Placement really did measure per navigation.
    expect(measure.mock.calls.length).toBeGreaterThan(0);

    measure.mockClear();
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    // One live subscription measures the container exactly once for this resize.
    expect(measure.mock.calls).toHaveLength(1);
  });

  it('Given the bar unmounts, When a resize fires, Then nothing measures', () => {
    const { container } = renderNav();
    const track = container.querySelector<HTMLElement>('div.safe-area-x');
    expect(track).not.toBeNull();
    const measure = vi.spyOn(track!, 'getBoundingClientRect');

    cleanup();
    measure.mockClear();
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(measure.mock.calls).toHaveLength(0);
  });
});
