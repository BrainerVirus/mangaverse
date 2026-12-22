/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { LocaleScope } from '@/i18n/LocaleScope.js';
import { activateLocale, i18n } from '@/i18n/runtime.js';

Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  writable: true,
});

const mocks = vi.hoisted(() => ({
  count: 0,
  pathname: '/library',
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
    useBlocker: () => {},
    useRouter: () => ({ navigate: vi.fn<(options: unknown) => void>(), subscribe: () => () => {} }),
    useNavigate: () => vi.fn<() => void>(),
    Link: ({
      children,
      to,
      ...props
    }: { to: string; children: ReactNode } & Record<string, unknown>) => (
      <a href={to} {...props}>
        {children}
      </a>
    ),
  };
});

import { DesktopSidebar } from '../DesktopSidebar.js';
import { TabletRail } from '../TabletRail.js';
import { MobileBottomNav } from '../MobileBottomNav.js';
import { SheetNavLinks } from '../SheetNavLinks.js';
import { navItemLabel, releaseBadgeText } from '../release-badge.js';
import { sidebarNavGroups } from '../nav-items.js';

function withProviders(ui: ReactNode) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

function libraryLink() {
  return screen.getByRole('link', { name: /Library/ });
}

beforeEach(() => {
  mocks.count = 0;
  mocks.pathname = '/library';
  useLayoutStore.setState({
    sidebarOpen: true,
    sidebarExpanded: true,
    navSheetOpen: false,
    deviceLayout: 'desktop',
  });
});

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

describe('Library nav release badge', () => {
  it('caps the visible count at 99+ and uses the real count for the plural accessible name', () => {
    expect(releaseBadgeText(0)).toBeUndefined();
    expect(releaseBadgeText(1)).toBe('1');
    expect(releaseBadgeText(99)).toBe('99');
    expect(releaseBadgeText(120)).toBe('99+');
  });

  it('shows the badge and count-aware accessible name on the desktop sidebar in both widths', () => {
    mocks.count = 3;
    const expanded = withProviders(<DesktopSidebar />);
    expect(libraryLink()).toHaveAccessibleName('Library, 3 new updates');
    expect(within(libraryLink()).getByText('Library')).toBeInTheDocument();
    expect(within(libraryLink()).getByText('3')).toBeInTheDocument();
    expect(within(libraryLink()).getByText('3')).toHaveAttribute('data-nav-release-badge');
    expect(within(screen.getByRole('link', { name: 'Search' })).queryByText('3')).toBeNull();
    expanded.unmount();

    useLayoutStore.setState({ sidebarExpanded: false });
    const collapsed = withProviders(<DesktopSidebar />);
    expect(libraryLink()).toHaveAccessibleName('Library, 3 new updates');
    expect(within(libraryLink()).getByText('3')).toBeInTheDocument();
    collapsed.unmount();
  });

  it('shows the badge on the tablet rail and its sheet links', () => {
    mocks.count = 1;
    const rail = withProviders(<TabletRail />);
    expect(libraryLink()).toHaveAccessibleName('Library, 1 new update');
    expect(within(libraryLink()).getByText('1')).toBeInTheDocument();
    rail.unmount();

    mocks.count = 4;
    withProviders(
      <LocaleScope>
        <SheetNavLinks
          items={sidebarNavGroups.flatMap((group) => group.items)}
          currentPath="/library"
          onNavigate={() => {}}
          releaseCount={4}
        />
      </LocaleScope>,
    );
    expect(screen.getByRole('link', { name: 'Library, 4 new updates' })).toHaveTextContent(
      'Library4',
    );
    expect(within(screen.getByRole('link', { name: 'Search' })).queryByText('4')).toBeNull();
  });

  it('shows the badge on the mobile bottom bar and hides it when the count is zero', () => {
    mocks.count = 12;
    const mobile = withProviders(<MobileBottomNav />);
    expect(libraryLink()).toHaveAccessibleName('Library, 12 new updates');
    expect(within(libraryLink()).getByText('12')).toBeInTheDocument();
    mobile.unmount();

    mocks.count = 0;
    withProviders(<MobileBottomNav />);
    expect(libraryLink()).toHaveAccessibleName('Library');
    expect(document.querySelectorAll('[data-nav-release-badge]')).toHaveLength(0);
  });

  it('uses the source label when count is zero and plural forms for one', async () => {
    await activateLocale('en');
    const library = sidebarNavGroups
      .flatMap((group) => group.items)
      .find((item) => item.to === '/library');
    if (library === undefined) throw new Error('missing library item');
    expect(navItemLabel(library, 0, i18n)).toBe('Library');
    expect(navItemLabel(library, 1, i18n)).toBe('Library, 1 new update');
    expect(navItemLabel(library, 2, i18n)).toBe('Library, 2 new updates');
  });
});
