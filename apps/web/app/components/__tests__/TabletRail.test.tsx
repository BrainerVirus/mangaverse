import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore.js';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * DESIGN.md §6 tablet class: the 84px compact Ink Spine rail and its full-navigation overlay
 * sheet. The screen-class gating is CSS (`tablet:flex desktop:hidden`), proven at real widths by
 * the production E2E (`shell-layout.spec.ts`); this pins the rail's content and the sheet's flow.
 */
const router = { state: { location: { pathname: '/library' } } };
const navigate = vi.fn<(options: { to: string }) => Promise<void>>(() => Promise.resolve());
const sheet: { onOpenChangeComplete?: (open: boolean) => void } = {};

vi.mock('../../lib/app-feedback.js', () => ({
  feedback: { onFailure: vi.fn<(error: unknown) => void>() },
}));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: (opts: { select: (state: typeof router.state) => unknown }) =>
    opts.select(router.state),
  useRouter: () => router,
  useNavigate: () => navigate,
  Link: ({
    children,
    to,
    activeOptions: _activeOptions,
    ...props
  }: {
    to: string;
    children: ReactNode;
    activeOptions?: unknown;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@app/design-system', () => ({
  SparkIcon: () => null,
  CubeIcon: () => null,
  CloudIcon: () => null,
  FunnelIcon: () => null,
  Button: ({ children, ...props }: { children: ReactNode }) => (
    <button {...props}>{children}</button>
  ),
  Kbd: ({ children, keys }: { children?: ReactNode; keys?: string }) => (
    <kbd>{keys ?? children}</kbd>
  ),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  Popover: ({ children }: { children: ReactNode }) => (
    <>{Array.isArray(children) ? children[0] : children}</>
  ),
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: () => null,
  BrandMark: () => null,
  Separator: () => null,
  PopoverClose: ({ children }: { children: ReactNode }) => <>{children}</>,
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
    return open ? (
      <dialog open aria-label="Navigation">
        {children}
      </dialog>
    ) : null;
  },
  SheetContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetDescription: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
}));

const { TabletRail } = await import('../shell/TabletRail.js');
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function renderRail() {
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TabletRail />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('TabletRail', () => {
  beforeEach(() => {
    useLayoutStore.setState({ sidebarOpen: true, navSheetOpen: false, deviceLayout: 'tablet' });
    useCommandPaletteStore.setState({ isOpen: false });
    router.state.location.pathname = '/library';
    navigate.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it('Given the tablet class, Then the 84px Ink Spine rail shows only between 600px and 1099px', () => {
    const { container } = renderRail();
    const rail = container.querySelector('[data-tablet-rail]');
    expect(rail).toHaveClass('hidden', 'tablet:flex', 'desktop:hidden', 'w-21');
    expect(rail).toHaveAttribute('data-ink-spine', 'rail');
  });

  it('Given the rail, Then every sidebar destination is a labelled link in order and the current one is marked', () => {
    renderRail();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Discover',
      'Library',
      'Search',
      'History',
      'Store',
      'Settings',
    ]);
    expect(within(nav).getByRole('link', { name: 'Library' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'History' })).not.toHaveAttribute('aria-current');
    expect(within(nav).getByRole('link', { name: 'Search' })).not.toHaveAttribute('aria-current');
  });

  it('Given /library/history, Then the rail marks only History current and leaves Library inactive', () => {
    router.state.location.pathname = '/library/history';
    renderRail();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'History' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Library' })).not.toHaveAttribute('aria-current');
  });

  it('Given the command palette button, When pressed, Then the palette opens', () => {
    renderRail();
    fireEvent.click(screen.getByRole('button', { name: 'Open command palette' }));
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  it('Given the theme button, Then it shows the active theme in its accessible name', () => {
    renderRail();
    expect(screen.getByRole('button', { name: 'Theme: Hanko Pop, Light' })).toBeVisible();
  });

  it('Given Expand, When pressed, Then the full navigation opens as an overlay and a pick routes once it has closed', () => {
    vi.useFakeTimers();
    renderRail();
    const expand = screen.getByRole('button', { name: 'Expand navigation' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(expand);
    expect(useLayoutStore.getState().navSheetOpen).toBe(true);
    const dialog = screen.getByRole('dialog', { name: 'Navigation' });
    expect(expand).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(within(dialog).getByRole('link', { name: 'Store' }));
    // The sheet closes first; the route waits for its exit.
    expect(useLayoutStore.getState().navSheetOpen).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    act(() => {
      sheet.onOpenChangeComplete?.(false);
    });
    expect(navigate).toHaveBeenCalledWith({ to: '/extensions' });
    vi.useRealTimers();
  });

  it('Given the sidebar toggled off (Cmd/Ctrl+B), Then the rail hides like the desktop rail', () => {
    useLayoutStore.setState({ sidebarOpen: false });
    const { container } = renderRail();
    expect(container.querySelector('[data-tablet-rail]')).toBeNull();
  });
});
