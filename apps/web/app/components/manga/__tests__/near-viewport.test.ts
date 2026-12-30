import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isOnScreen, whenNearViewport } from '../near-viewport.js';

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
    const leaveTwo = whenNearViewport(two, () => near('two'));

    expect(FakeObserver.all).toHaveLength(2);
    const [shown, observer] = FakeObserver.all as [FakeObserver, FakeObserver];
    expect(observer.options).toMatchObject({ root: main, rootMargin: '100% 0px' });
    expect(shown.options).toEqual({ root: main });

    observer.show(two, false);
    expect(near).not.toHaveBeenCalled();
    observer.show(two);
    observer.show(two);
    expect(near.mock.calls).toEqual([['two']]);

    leaveOne();
    expect(observer.closed).toBe(false);
    leaveTwo();
    expect([observer.closed, shown.closed]).toEqual([true, true]);
    whenNearViewport(one, () => near('again'));
    expect(FakeObserver.all).toHaveLength(4);
  });

  it('lets the cards on screen go first, and one that left meanwhile not at all', () => {
    vi.useFakeTimers();
    const [seen, below, gone, arriving] = [0, 1, 2, 3].map(() => document.createElement('div'));
    const asked: string[] = [];
    const others = [
      whenNearViewport(seen!, () => asked.push('seen')),
      whenNearViewport(below!, () => asked.push('below')),
      whenNearViewport(arriving!, () => asked.push('arriving')),
    ];
    const leave = whenNearViewport(gone!, () => asked.push('gone'));
    const [shown, near] = FakeObserver.all as [FakeObserver, FakeObserver];
    for (const card of [below!, gone!, arriving!]) {
      shown.show(card, false);
      near.show(card);
    }
    shown.show(seen!);
    near.show(seen!);
    expect(asked).toEqual(['seen']);
    shown.show(arriving!);
    expect(asked).toEqual(['seen', 'arriving']);
    leave();
    // The ones on screen look in the cache first, so the ones around them hold back a moment.
    vi.advanceTimersByTime(50);
    expect(asked).toEqual(['seen', 'arriving']);
    vi.runAllTimers();
    vi.useRealTimers();
    expect(asked).toEqual(['seen', 'arriving', 'below']);
    for (const stop of others) stop();
  });

  it('knows whether a card is on screen until it is let go, also after it came near', () => {
    const card = document.createElement('div');
    const leave = whenNearViewport(card, () => undefined);
    const [shown, near] = FakeObserver.all as [FakeObserver, FakeObserver];
    shown.show(card, false);
    near.show(card);
    expect(isOnScreen(card)).toBe(false);
    shown.show(card);
    expect(isOnScreen(card)).toBe(true);
    shown.show(card, false);
    leave();
    expect(isOnScreen(card)).toBe(true);
    expect(isOnScreen(null)).toBe(true);
  });
});
