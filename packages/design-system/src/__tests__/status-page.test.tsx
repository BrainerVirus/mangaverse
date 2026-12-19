import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Button, StatusPage, ThemePet } from '../index.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('StatusPage', () => {
  it('Given a status page, Then it has one h1, the eyebrow, the reason, ordered actions and one polite status', () => {
    render(
      <StatusPage
        eyebrow="Error 404"
        title="Page not found"
        description="This address leads nowhere."
        actions={
          <>
            <Button>Back to library</Button>
            <Button variant="outline">Go to Discover</Button>
          </>
        }
        tertiary={<a href="/help">Help</a>}
        details={<details>Technical details</details>}
      />,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText('Error 404')).toBeInTheDocument();
    expect(screen.getByText('This address leads nowhere.')).toBeInTheDocument();
    const actions = document.querySelector('[data-slot="status-page-actions"]');
    expect([...(actions?.children ?? [])].map((node) => node.textContent)).toEqual([
      'Back to library',
      'Go to Discover',
    ]);
    // The copy block is the one polite live region (an <output>), with no second copy of the text.
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toContainElement(screen.getByRole('heading', { level: 1 }));
    expect(screen.getAllByText('Page not found')).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Given focusHeading, Then the h1 takes focus once on render and is programmatically focusable only', () => {
    render(<StatusPage title="Something went wrong" focusHeading />);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(document.activeElement).toBe(heading);
  });

  it('Given no focusHeading, Then render leaves focus where it was', () => {
    render(<StatusPage title="Empty" headingLevel={2} size="compact" />);
    expect(screen.getByRole('heading', { level: 2 })).not.toHaveFocus();
    expect(screen.queryByRole('status')).toBeNull();
    expect(document.querySelector('[data-slot="status-page"]')).toHaveAttribute(
      'data-size',
      'compact',
    );
  });

  it('Given the pet art, Then it sits in the art slot and a decorative pet is hidden from AT', () => {
    render(
      <StatusPage
        title="Your shelf is empty"
        illustration={<ThemePet scene="empty" decorative />}
      />,
    );
    const art = document.querySelector('[data-slot="status-page-art"] svg');
    expect(art).toHaveAttribute('aria-hidden', 'true');
    expect(art).not.toHaveAttribute('role');
  });
});

describe('ThemePet offscreen pause', () => {
  it('Given an IntersectionObserver, When the pet leaves the viewport, Then data-paused flips and the observer is released', () => {
    const observers: {
      callback: IntersectionObserverCallback;
      disconnect: ReturnType<typeof vi.fn<() => void>>;
    }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        disconnect = vi.fn<() => void>();
        constructor(callback: IntersectionObserverCallback) {
          observers.push({ callback, disconnect: this.disconnect });
        }
        observe() {}
      },
    );
    const { unmount } = render(<ThemePet scene="error" />);
    const svg = document.querySelector('[data-slot="theme-pet"]') as SVGSVGElement;
    const fire = (isIntersecting: boolean) =>
      observers[0]?.callback([{ isIntersecting } as IntersectionObserverEntry], {} as never);
    fire(false);
    expect(svg.dataset.paused).toBe('true');
    fire(true);
    expect(svg.dataset.paused).toBe('false');
    unmount();
    expect(observers[0]?.disconnect).toHaveBeenCalled();
  });
});

describe('ThemePet burst-line geometry', () => {
  it('Given every scene, Then every burst line endpoint stays inside the viewBox', () => {
    const scenes = [
      'pet',
      'error',
      'crash',
      'notfound',
      'empty',
      'noresults',
      'invite',
      'welcome',
      'ready',
    ] as const;
    for (const scene of scenes) {
      const { container, unmount } = render(<ThemePet scene={scene} />);
      const svg = container.querySelector('svg');
      expect(svg).not.toBeNull();
      const [, , widthText, heightText] = svg!.getAttribute('viewBox')!.split(' ');
      const width = Number(widthText);
      const height = Number(heightText);
      const lines = Array.from(svg!.querySelectorAll('.il-lines line'));
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        for (const attr of ['x1', 'y1', 'x2', 'y2']) {
          const value = Number(line.getAttribute(attr));
          const limit = attr.startsWith('x') ? width : height;
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(limit);
        }
      }
      unmount();
    }
  });
});
