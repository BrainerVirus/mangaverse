import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  writable: true,
});

const route = vi.hoisted(() => ({ pathname: '/library' }));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: (opts?: { select?: (state: { location: { pathname: string } }) => unknown }) =>
    opts?.select
      ? opts.select({ location: { pathname: route.pathname } })
      : { location: { pathname: route.pathname } },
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

/**
 * Client render on purpose: the store's SSR snapshot is its initial state, so an
 * SSR render cannot show the collapsed rail.
 */
async function renderSidebar(expanded: boolean) {
  useLayoutStore.setState({
    sidebarOpen: true,
    sidebarExpanded: expanded,
    deviceLayout: 'desktop',
  });
  const { DesktopSidebar } = await import('../DesktopSidebar.js');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  flushSync(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <DesktopSidebar />
        </ThemeProvider>
      </QueryClientProvider>,
    );
  });
  const classesOf = (label: string) =>
    container.querySelector(`a[aria-label="${label}"]`)?.className ?? '';
  return {
    container,
    classesOf,
    cleanup: () => {
      root.unmount();
      container.remove();
    },
  };
}

describe('DesktopSidebar nav link classes', () => {
  beforeEach(() => {
    route.pathname = '/library';
    useLayoutStore.setState({ sidebarOpen: true, sidebarExpanded: true, deviceLayout: 'desktop' });
  });

  it('lays out the icon and label inline when expanded', async () => {
    const { classesOf, cleanup } = await renderSidebar(true);
    expect(classesOf('Library')).toContain('flex');
    expect(classesOf('Library')).toContain('items-center');
    expect(classesOf('Library')).toContain('min-h-11');
    cleanup();
  });

  it('raises the current route as a paper tab and leaves the rest quiet until hover', async () => {
    const { classesOf, cleanup } = await renderSidebar(true);
    expect(classesOf('Library')).toContain('bg-surface');
    expect(classesOf('Library')).toContain('shadow-md');
    expect(classesOf('Search')).not.toMatch(/(^|\s)bg-surface(\s|$)/);
    expect(classesOf('Search')).toContain('hover:bg-surface/70');
    cleanup();
  });

  it('centres the icon seal and keeps a 44px target on the collapsed rail', async () => {
    const { container, classesOf, cleanup } = await renderSidebar(false);
    expect(classesOf('Library')).toContain('flex-col');
    expect(classesOf('Library')).toContain('min-h-11');
    const icon = container.querySelector('a[aria-label="Library"] [data-nav-icon]');
    expect(icon?.className).toContain('h-11');
    expect(icon?.className).toContain('w-12');
    cleanup();
  });

  it('shows the group labels and local line when expanded', async () => {
    const { container, cleanup } = await renderSidebar(true);
    const labels = [...container.querySelectorAll('nav p[aria-hidden="true"]')].map(
      (node) => node.textContent,
    );
    expect(labels).toEqual(['Browse', 'Manage']);
    expect(container.querySelector('nav')?.textContent).toContain('Local library · works offline');
    cleanup();
  });

  it('hides the group labels on the collapsed rail but keeps every row', async () => {
    const { container, cleanup } = await renderSidebar(false);
    expect(container.querySelectorAll('nav p')).toHaveLength(0);
    expect(container.querySelectorAll('nav a')).toHaveLength(6);
    expect(container.querySelector('ul[aria-label="Browse"]')).not.toBeNull();
    cleanup();
  });

  it.each(['/backup', '/storage', '/theme', '/advanced', '/advanced/diagnostics'])(
    'keeps Settings current on the hub-linked route %s',
    async (pathname) => {
      route.pathname = pathname;
      const { container, cleanup } = await renderSidebar(true);
      expect(container.querySelector('a[aria-label="Settings"]')).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(container.querySelectorAll('a[aria-current="page"]')).toHaveLength(1);
      cleanup();
    },
  );
});
