import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whenNearViewport } from '../near-viewport.js';

class FakeObserver {
  static all: FakeObserver[] = [];
  readonly watched = new Set<Element>();
  closed = false;
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit,
  ) {
    FakeObserver.all.push(this);
  }
  observe(node: Element) {
    this.watched.add(node);
  }
  unobserve(node: Element) {
    this.watched.delete(node);
  }
  disconnect() {
    this.closed = true;
  }
  show(target: Element, isIntersecting = true) {
    this.callback(
      [{ target, isIntersecting } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

describe('whenNearViewport', () => {
  beforeEach(() => {
    FakeObserver.all = [];
    vi.stubGlobal('IntersectionObserver', FakeObserver);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('watches the cards of a page together, against the scroller the page scrolls in', () => {
    const main = document.createElement('main');
    const [one, two] = [document.createElement('div'), document.createElement('div')];
    main.append(one, two);
    const near = vi.fn<(card: string) => void>();
    const leaveOne = whenNearViewport(one, () => near('one'));
    whenNearViewport(two, () => near('two'));

    expect(FakeObserver.all).toHaveLength(1);
    const observer = FakeObserver.all[0]!;
    expect(observer.options).toMatchObject({ root: main, rootMargin: '100% 0px' });

    observer.show(two, false);
    expect(near).not.toHaveBeenCalled();
    observer.show(two);
    observer.show(two);
    expect(near.mock.calls).toEqual([['two']]);
    expect(observer.closed).toBe(false);

    leaveOne();
    expect(observer.closed).toBe(true);
    whenNearViewport(one, () => near('again'));
    expect(FakeObserver.all).toHaveLength(2);
  });
});
