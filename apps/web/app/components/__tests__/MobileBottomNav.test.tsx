import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  writable: true,
});

vi.mock('@tanstack/react-router', () => ({
  useRouterState: (opts?: { select?: (state: { location: { pathname: string } }) => unknown }) =>
    opts?.select
      ? opts.select({ location: { pathname: '/library' } })
      : { location: { pathname: '/library' } },
  useBlocker: () => {},
  useRouter: () => ({ navigate: vi.fn<(options: unknown) => void>(), subscribe: () => () => {} }),
  useNavigate: () => vi.fn<() => void>(),
  Link: ({
    children,
    to,
    activeOptions: _activeOptions,
    ...props
  }: {
    to: string;
    children: React.ReactNode;
    activeOptions?: unknown;
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('../../lib/app-feedback.js', () => ({
  feedback: { onFailure: vi.fn<(error: unknown) => void>() },
}));

vi.mock('@app/design-system', () => ({
  Button: ({ children, ...props }: { children: React.ReactNode }) => (
    <button {...props}>{children}</button>
  ),
  GlassSurface: ({
    children,
    level,
    className,
    ...props
  }: {
    children: React.ReactNode;
    level: string;
    className?: string;
  }) => (
    <div data-glass-tier={level} className={`glass-${level} ${className ?? ''}`} {...props}>
      {children}
    </div>
  ),
  Separator: () => null,
  Sheet: ({ children, open }: { children: React.ReactNode; open: boolean }) =>
    open ? <div data-sheet="open">{children}</div> : null,
  SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SheetHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SheetDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SparkIcon: () => null,
  CubeIcon: () => null,
  CloudIcon: () => null,
  FunnelIcon: () => null,
  sheetRowClass: '',
  cn: (...args: (string | undefined)[]) => args.filter(Boolean).join(' '),
}));

function renderWithProviders(ui: React.ReactElement) {
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('MobileBottomNav', () => {
  beforeEach(() => {
    useLayoutStore.setState({ deviceLayout: 'mobile' });
  });

  it('renders primary tabs', async () => {
    useLayoutStore.setState({ deviceLayout: 'mobile' });
    const { MobileBottomNav } = await import('../shell/MobileBottomNav.js');
    const html = renderWithProviders(<MobileBottomNav />);
    expect(html).toContain('Discover');
    expect(html).toContain('Library');
    expect(html).toContain('Search');
    expect(html).toContain('History');
    expect(html).not.toContain('Store');
  });

  it('keeps the four primary destinations in the bar and Store + secondary tools in More', async () => {
    const { MobileBottomNav } = await import('../shell/MobileBottomNav.js');
    const bar = renderWithProviders(<MobileBottomNav />);
    expect([...bar.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([
      '/discover',
      '/library',
      '/search',
      '/library/history',
    ]);
    expect(bar.match(/flex-1 basis-0/g)).toHaveLength(5);

    const { mobileMoreItems, mobileTabs } = await import('../shell/nav-items.js');
    expect(mobileTabs.map((i) => i.to)).toEqual([
      '/discover',
      '/library',
      '/search',
      '/library/history',
    ]);
    expect(mobileMoreItems.map((i) => i.to)).toEqual([
      '/extensions',
      '/settings',
      '/backup',
      '/advanced',
      '/advanced/theme',
      '/advanced/diagnostics',
      '/advanced/migration',
    ]);
  });

  it('renders hamburger button with aria-label', async () => {
    useLayoutStore.setState({ deviceLayout: 'mobile' });
    const { MobileBottomNav } = await import('../shell/MobileBottomNav.js');
    const html = renderWithProviders(<MobileBottomNav />);
    expect(html).toContain('aria-label');
    expect(html).toContain('Open navigation menu');
  });

  it('renders with fixed bottom positioning', async () => {
    useLayoutStore.setState({ deviceLayout: 'mobile' });
    const { MobileBottomNav } = await import('../shell/MobileBottomNav.js');
    const html = renderWithProviders(<MobileBottomNav />);
    expect(html).toContain('absolute bottom-0');
    expect(html).toContain('min-h-14');
  });

  it('Given a narrow viewport, Then the tabs share the row instead of overflowing it', async () => {
    const { MobileBottomNav } = await import('../shell/MobileBottomNav.js');
    const html = renderWithProviders(<MobileBottomNav />);

    // Five equal-width tracks: a long label truncates inside its own track.
    expect(html.match(/flex-1 basis-0/g)).toHaveLength(5);
    expect(html.match(/max-w-full truncate/g)).toHaveLength(5);
    expect(html).not.toContain('px-3 py-1.5');
  });

  it('Given the bottom bar, Then it uses the thick glass tier, tagged flush', async () => {
    const { MobileBottomNav } = await import('../shell/MobileBottomNav.js');
    const html = renderWithProviders(<MobileBottomNav />);

    expect(html).toContain('data-mobile-bottom-nav');
    expect(html).toContain('data-glass-tier="thick"');
    expect(html).toContain('glass-thick');
    // The theme's unlayered [data-mobile-bottom-nav] rule squares the corners.
    expect(html).toContain('absolute bottom-0 left-0 right-0');
    expect(html).toContain('safe-area-bottom');
    expect(html).toContain('safe-area-x');
  });
});
