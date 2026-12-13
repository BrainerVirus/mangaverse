import { afterEach, describe, expect, it } from 'vitest';
import { observeScrollEdges, SCROLL_EDGE_CUE } from '../components/scroll-edge-cue.js';

/** jsdom has no layout: give a scroller the box a browser would measure. */
function scroller({ scrollWidth, clientWidth }: { scrollWidth: number; clientWidth: number }) {
  const element = document.createElement('div');
  Object.defineProperty(element, 'scrollWidth', { configurable: true, value: scrollWidth });
  Object.defineProperty(element, 'clientWidth', { configurable: true, value: clientWidth });
  document.body.append(element);
  return element;
}

describe('observeScrollEdges', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('marks a row that fits as at both ends, so no fade shows', () => {
    const element = scroller({ scrollWidth: 300, clientWidth: 300 });
    const stop = observeScrollEdges(element);
    expect(element).toHaveAttribute('data-at-x-start');
    expect(element).toHaveAttribute('data-at-x-end');
    expect(element).not.toHaveAttribute('data-overflow-x');
    stop();
  });

  it('fades only the end that has more content, following the scroll', () => {
    const element = scroller({ scrollWidth: 900, clientWidth: 300 });
    const frame = document.createElement('div');
    const stop = observeScrollEdges(element, { target: frame });
    expect(frame).toHaveAttribute('data-at-x-start');
    expect(frame).not.toHaveAttribute('data-at-x-end');
    expect(frame).toHaveAttribute('data-overflow-x');

    element.scrollLeft = 300;
    element.dispatchEvent(new Event('scroll'));
    expect(frame).not.toHaveAttribute('data-at-x-start');
    expect(frame).not.toHaveAttribute('data-at-x-end');

    element.scrollLeft = 600;
    element.dispatchEvent(new Event('scroll'));
    expect(frame).not.toHaveAttribute('data-at-x-start');
    expect(frame).toHaveAttribute('data-at-x-end');

    // After cleanup the scroller no longer drives the frame.
    stop();
    element.scrollLeft = 0;
    element.dispatchEvent(new Event('scroll'));
    expect(frame).toHaveAttribute('data-at-x-end');
  });

  it('is a mask keyed on the edge attributes, never a fill', () => {
    expect(SCROLL_EDGE_CUE).toContain('not-data-at-x-start:mask-l-from-');
    expect(SCROLL_EDGE_CUE).toContain('not-data-at-x-end:mask-r-from-');
    expect(SCROLL_EDGE_CUE).not.toMatch(/\bbg-/);
  });
});
