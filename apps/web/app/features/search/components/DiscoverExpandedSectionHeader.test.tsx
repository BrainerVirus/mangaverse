/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type * as MotionModule from '@app/design-system/motion';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { DiscoverExpandedSectionHeader } from './DiscoverExpandedSectionHeader.js';

const motionSpies = vi.hoisted(() => ({
  hide: vi.fn<(bar: HTMLElement, options?: { readonly reducedMotion?: boolean }) => void>(),
  enter: vi.fn<(bar: HTMLElement, options?: { readonly reducedMotion?: boolean }) => void>(),
  exit: vi.fn<(bar: HTMLElement, options?: { readonly reducedMotion?: boolean }) => void>(),
}));

vi.mock('@app/design-system/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof MotionModule>();
  return {
    ...actual,
    stickyHeaderHide: (bar: HTMLElement, options?: { readonly reducedMotion?: boolean }) => {
      motionSpies.hide(bar, options);
      return actual.stickyHeaderHide(bar, options);
    },
    stickyHeaderEnter: (bar: HTMLElement, options?: { readonly reducedMotion?: boolean }) => {
      motionSpies.enter(bar, options);
      return actual.stickyHeaderEnter(bar, options);
    },
    stickyHeaderExit: (bar: HTMLElement, options?: { readonly reducedMotion?: boolean }) => {
      motionSpies.exit(bar, options);
      return actual.stickyHeaderExit(bar, options);
    },
  };
});

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];

  readonly observed: Element[] = [];
  disconnected = false;

  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    MockIntersectionObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.push(target);
  }

  unobserve(): void {}

  disconnect(): void {
    this.disconnected = true;
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  emit(entry: {
    readonly isIntersecting: boolean;
    readonly top: number;
    readonly rootTop?: number;
  }) {
    const target = this.observed[0];
    if (target === undefined) return;
    this.callback(
      [
        {
          target,
          isIntersecting: entry.isIntersecting,
          boundingClientRect: { top: entry.top } as DOMRectReadOnly,
          rootBounds: { top: entry.rootTop ?? 0 } as DOMRectReadOnly,
        } as IntersectionObserverEntry,
      ],
      this as unknown as IntersectionObserver,
    );
  }
}

describe('DiscoverExpandedSectionHeader', () => {
  const originalIntersectionObserver = globalThis.IntersectionObserver;
  const originalMatchMedia = globalThis.matchMedia;
  let prefersReducedMotion = false;

  beforeEach(() => {
    prefersReducedMotion = false;
    setInAppReducedMotionPreference(false);
    motionSpies.hide.mockClear();
    motionSpies.enter.mockClear();
    motionSpies.exit.mockClear();
    MockIntersectionObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? prefersReducedMotion : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
  });

  afterEach(() => {
    setInAppReducedMotionPreference(false);
    vi.stubGlobal('IntersectionObserver', originalIntersectionObserver);
    vi.stubGlobal('matchMedia', originalMatchMedia);
  });

  it('shows the full editorial header at rest and hides the compact sticky bar while keeping Back clickable', () => {
    const onBack = vi.fn<() => void>();
    render(
      <main id="main-content">
        <DiscoverExpandedSectionHeader
          title="Recientes"
          backLabel="Back to discover"
          onBack={onBack}
        />
      </main>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Recientes' });
    expect(heading).toBeInTheDocument();

    // Only one accessible Back button exists at rest (the full PageHeader button).
    const back = screen.getByRole('button', { name: 'Back to discover' });
    expect(back).toHaveAttribute('data-page-back');
    expect(back).not.toHaveClass('invisible');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);

    const sticky = document.querySelector<HTMLElement>('[data-discover-sticky-header]');
    expect(sticky).not.toBeNull();
    expect(sticky).toHaveAttribute('data-state', 'closed');
    expect(sticky).toHaveClass('sticky', 'top-0');

    const animatedBar = sticky?.firstElementChild as HTMLElement | null;
    expect(animatedBar).not.toBeNull();
    expect(animatedBar).toHaveAttribute('aria-hidden', 'true');
    expect(animatedBar).toHaveAttribute('inert');
    expect(motionSpies.hide).toHaveBeenCalledWith(animatedBar, { reducedMotion: false });
    expect(motionSpies.enter).not.toHaveBeenCalled();

    // Observes inside <main id="main-content">.
    const observer = MockIntersectionObserver.instances[0];
    expect(observer?.options.root).toBe(document.getElementById('main-content'));
  });

  it('reveals the compact glass sticky bar when scrolled past the full header and keeps Back clickable', () => {
    const onBack = vi.fn<() => void>();
    render(
      <main id="main-content">
        <DiscoverExpandedSectionHeader
          title="Finished: read in one go"
          backLabel="Back to discover"
          onBack={onBack}
        />
      </main>,
    );

    const observer = MockIntersectionObserver.instances[0]!;
    act(() => {
      observer.emit({ isIntersecting: false, top: -64, rootTop: 0 });
    });

    const sticky = document.querySelector<HTMLElement>('[data-discover-sticky-header]')!;
    expect(sticky).toHaveAttribute('data-state', 'open');

    const animatedBar = sticky.firstElementChild as HTMLElement;
    expect(animatedBar).not.toHaveAttribute('aria-hidden');
    expect(animatedBar).not.toHaveAttribute('inert');
    expect(motionSpies.enter).toHaveBeenCalledWith(animatedBar, { reducedMotion: false });

    // Uses regular GlassSurface with a legibility plate and truncated title.
    const surface = sticky.querySelector<HTMLElement>('[data-discover-sticky-surface]')!;
    expect(surface).toHaveAttribute('data-glass-tier', 'regular');
    expect(surface.querySelector('[data-glass-plate]')).not.toBeNull();

    const compactTitle = sticky.querySelector<HTMLElement>('[data-discover-sticky-title]')!;
    expect(compactTitle).toHaveTextContent('Finished: read in one go');
    expect(compactTitle).toHaveAttribute('aria-hidden', 'true');
    expect(compactTitle).toHaveClass('truncate');

    // Only one H1 landmark stays in the document.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);

    // Compact sticky Back button is reachable and clickable; off-screen full header back hides without shifting layout.
    const stickyBack = within(sticky).getByRole('button', { name: 'Back to discover' });
    expect(stickyBack).toHaveAttribute('data-discover-sticky-back');
    fireEvent.click(stickyBack);
    expect(onBack).toHaveBeenCalledTimes(1);

    const fullBack = document.querySelector<HTMLElement>('[data-page-back]')!;
    expect(fullBack).toHaveClass('invisible', 'pointer-events-none');

    // Returning to the top closes the compact bar and restores the full header Back button.
    act(() => {
      observer.emit({ isIntersecting: true, top: 16, rootTop: 0 });
    });
    expect(sticky).toHaveAttribute('data-state', 'closed');
    expect(animatedBar).toHaveAttribute('aria-hidden', 'true');
    expect(animatedBar).toHaveAttribute('inert');
    expect(motionSpies.exit).toHaveBeenCalledWith(animatedBar, { reducedMotion: false });
    expect(fullBack).not.toHaveClass('invisible');
  });

  it('ignores non-intersecting entries below the scroller top edge', () => {
    render(
      <main id="main-content">
        <DiscoverExpandedSectionHeader
          title="Popular"
          backLabel="Back to discover"
          onBack={() => {}}
        />
      </main>,
    );

    const observer = MockIntersectionObserver.instances[0]!;
    act(() => {
      observer.emit({ isIntersecting: false, top: 200, rootTop: 0 });
    });

    const sticky = document.querySelector<HTMLElement>('[data-discover-sticky-header]')!;
    expect(sticky).toHaveAttribute('data-state', 'closed');
    expect(motionSpies.enter).not.toHaveBeenCalled();
  });

  it('switches state immediately with zero motion when prefers-reduced-motion is enabled', () => {
    prefersReducedMotion = true;
    const onBack = vi.fn<() => void>();
    render(
      <main id="main-content">
        <DiscoverExpandedSectionHeader
          title="Trending"
          backLabel="Back to discover"
          onBack={onBack}
        />
      </main>,
    );

    const sticky = document.querySelector<HTMLElement>('[data-discover-sticky-header]')!;
    const animatedBar = sticky.firstElementChild as HTMLElement;
    expect(motionSpies.hide).toHaveBeenCalledWith(animatedBar, { reducedMotion: true });

    const observer = MockIntersectionObserver.instances[0]!;
    act(() => {
      observer.emit({ isIntersecting: false, top: -48, rootTop: 0 });
    });

    expect(sticky).toHaveAttribute('data-state', 'open');
    expect(sticky).toHaveAttribute('data-no-top-fade');
    expect(motionSpies.enter).toHaveBeenCalledWith(animatedBar, { reducedMotion: true });
    expect(animatedBar.style.opacity).toBe('1');
    expect(animatedBar.style.transform).not.toContain('-8px');

    fireEvent.click(within(sticky).getByRole('button', { name: 'Back to discover' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    act(() => {
      observer.emit({ isIntersecting: true, top: 0, rootTop: 0 });
    });

    expect(sticky).toHaveAttribute('data-state', 'closed');
    expect(sticky).not.toHaveAttribute('data-no-top-fade');
    expect(motionSpies.exit).toHaveBeenCalledWith(animatedBar, { reducedMotion: true });
    expect(animatedBar.style.opacity).toBe('0');
    expect(animatedBar.style.visibility).toBe('hidden');
  });

  it('disconnects its IntersectionObserver on unmount', () => {
    const { unmount } = render(
      <main id="main-content">
        <DiscoverExpandedSectionHeader
          title="Popular"
          backLabel="Back to discover"
          onBack={() => {}}
        />
      </main>,
    );

    const observer = MockIntersectionObserver.instances[0]!;
    expect(observer.disconnected).toBe(false);

    unmount();
    expect(observer.disconnected).toBe(true);
  });

  it('gates pill pointer-events on compact so the full Back button stays clickable while exiting', () => {
    render(
      <main id="main-content">
        <DiscoverExpandedSectionHeader
          title="Recent"
          backLabel="Back to discover"
          onBack={() => {}}
        />
      </main>,
    );

    const sticky = document.querySelector<HTMLElement>('[data-discover-sticky-header]')!;
    const pillWrapper = sticky.firstElementChild?.firstElementChild as HTMLElement | null;
    expect(pillWrapper).not.toBeNull();
    expect(pillWrapper).toHaveClass('pointer-events-none');
    expect(pillWrapper).not.toHaveClass('pointer-events-auto');

    const observer = MockIntersectionObserver.instances[0]!;
    act(() => {
      observer.emit({ isIntersecting: false, top: -64, rootTop: 0 });
    });
    expect(pillWrapper).toHaveClass('pointer-events-auto');
    expect(pillWrapper).not.toHaveClass('pointer-events-none');

    act(() => {
      observer.emit({ isIntersecting: true, top: 8, rootTop: 0 });
    });
    expect(pillWrapper).toHaveClass('pointer-events-none');
    expect(pillWrapper).not.toHaveClass('pointer-events-auto');
  });
});
