import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HotkeysProvider } from '../../lib/hotkeys/index.js';
import { DesktopSidebar } from '../shell/DesktopSidebar.js';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

const mocks = vi.hoisted(() => ({
  accountGateRequired: false,
}));

vi.mock('@/lib/account-gate.js', () => ({
  accountGateRequired: () => mocks.accountGateRequired,
}));

let currentPath = '/library';

Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  writable: true,
});

vi.mock('@tanstack/react-router', () => ({
  useRouterState: (opts?: { select?: (state: { location: { pathname: string } }) => unknown }) =>
    opts?.select
      ? opts.select({ location: { pathname: currentPath } })
      : { location: { pathname: currentPath } },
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

function renderWithProviders(ui: React.ReactElement) {
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <HotkeysProvider platform="mac">
        <ThemeProvider>{ui}</ThemeProvider>
      </HotkeysProvider>
    </QueryClientProvider>,
  );
}

describe('DesktopSidebar', () => {
  beforeEach(() => {
    currentPath = '/library';
    mocks.accountGateRequired = false;
    useLayoutStore.setState({
      sidebarOpen: true,
      sidebarExpanded: true,
      deviceLayout: 'desktop',
    });
  });

  it('renders the Ink Spine shell: brand, Jump to command field and nav items', async () => {
    const html = renderWithProviders(<DesktopSidebar />);
    expect(html).toContain('MangaVerse');
    expect(html).toContain('Jump to…');
    expect(html).toContain('data-ink-spine="sidebar"');
    expect(html).toContain('Local library · works offline');
    expect(html).toContain('Discover');
    expect(html).toContain('Library');
    expect(html).toContain('Search');
    expect(html).toContain('History');
    expect(html).toContain('Settings');
  });

  it('opens the command palette from the command field', async () => {
    const { fireEvent, render } = await import('@testing-library/react');
    const { useCommandPaletteStore } = await import('@/stores/useCommandPaletteStore.js');
    useCommandPaletteStore.setState({ isOpen: false, query: '' });
    const { getByRole } = render(
      <QueryClientProvider client={queryClient}>
        <HotkeysProvider platform="mac">
          <ThemeProvider>
            <DesktopSidebar />
          </ThemeProvider>
        </HotkeysProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(getByRole('button', { name: /Jump to/ }));
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  it('shows the theme row with name over mode and an updated aria-label during SSR', async () => {
    const html = renderWithProviders(<DesktopSidebar />);
    expect(html).toContain('aria-label="Theme: Hanko Pop, Light"');
    expect(html).toContain('Hanko Pop');
    expect(html).toContain('Light');
  });

  it('groups the destinations under Browse and Manage with hairline labels', async () => {
    const html = renderWithProviders(<DesktopSidebar />);
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);

    expect(html).toContain('aria-label="Browse"');
    expect(html).toContain('aria-label="Manage"');
    expect(html).toContain('data-nav-group');
    expect(hrefs).toEqual([
      '/discover',
      '/library',
      '/search',
      '/library/history',
      '/extensions',
      '/settings',
    ]);
    expect(html.indexOf('aria-label="Browse"')).toBeLessThan(html.indexOf('href="/discover"'));
    expect(html.indexOf('href="/library/history"')).toBeLessThan(
      html.indexOf('aria-label="Manage"'),
    );
    expect(html.indexOf('aria-label="Manage"')).toBeLessThan(html.indexOf('href="/extensions"'));
  });

  it('leaves the tools the Settings hub links to out of the sidebar', async () => {
    const html = renderWithProviders(<DesktopSidebar />);

    for (const label of [
      'Backup',
      'Onboarding',
      'Advanced',
      'Theme editor',
      'Diagnostics',
      'Migration',
    ]) {
      expect(html).not.toContain(`aria-label="${label}"`);
    }
    expect(html).not.toContain('href="/backup"');
    expect(html).not.toContain('href="/advanced');
  });

  it('renders the expanded 256px sidebar by default on desktop', async () => {
    const html = renderWithProviders(<DesktopSidebar />);
    expect(html).toContain('w-64');
  });

  it('renders the 76px collapsed rail when not expanded', async () => {
    useLayoutStore.setState({ sidebarOpen: true, sidebarExpanded: false });
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    flushSync(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <HotkeysProvider platform="mac">
            <ThemeProvider>
              <DesktopSidebar />
            </ThemeProvider>
          </HotkeysProvider>
        </QueryClientProvider>,
      );
    });
    const html = container.innerHTML;
    expect(html).toContain('w-19');
    expect(html).toContain('data-ink-spine-expanded="false"');
    expect(html).not.toContain('Jump to…');
    expect(html).toContain('aria-label="Expand sidebar"');
    expect(html).toContain('aria-expanded="false"');
    root.unmount();
    container.remove();
  });

  it('has aria-labels on nav links', async () => {
    const html = renderWithProviders(<DesktopSidebar />);
    expect(html).toContain('aria-label="Library"');
  });

  it('marks the active route as the current page with the raised Ink Spine tab', async () => {
    currentPath = '/extensions';
    const html = renderWithProviders(<DesktopSidebar />);
    const current = html.match(/<a [^>]*aria-current="page"[^>]*>/g) ?? [];

    expect(current).toHaveLength(1);
    expect(current[0]).toContain('aria-label="Store"');
    expect(current[0]).toContain('bg-surface');
    expect(current[0]).toContain('shadow-md');
  });

  it('renders the expanded collapse control with aria-expanded', async () => {
    const html = renderWithProviders(<DesktopSidebar />);
    expect(html).toContain('aria-label="Collapse sidebar"');
    expect(html).toContain('aria-expanded="true"');
  });

  it('hides the Local library · works offline footer on hosted online web', async () => {
    mocks.accountGateRequired = true;
    const html = renderWithProviders(<DesktopSidebar />);
    expect(html).not.toContain('Local library · works offline');
  });
});
