import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumeCoverTravelTransition,
  consumeUaRouteTransition,
  installCoverTravel,
  pressCover,
  withCoverTravel,
} from '../shell/cover-travel.js';
import { setInAppReducedMotionPreference } from '../utils/reduced-motion-preference.js';

const PAGE = { from: '/library', to: '/manga/m-1', title: 'm-1', toReader: false };
const BACK = { from: '/manga/m-1', to: '/library', title: null, toReader: false };
const READER = { from: '/library', to: '/reader/c-1', title: null, toReader: true };

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** The API as the browser runs it: the page changes inside the callback, then it is ready. */
const skipTransition = vi.fn<() => void>();
const startViewTransition = vi.fn<(update: () => Promise<void>) => unknown>((update) => {
  const updateCallbackDone = Promise.resolve().then(update);
  return {
    updateCallbackDone,
    ready: updateCallbackDone,
    finished: updateCallbackDone,
    skipTransition,
  };
});
const cancel = vi.fn<() => void>();
const animate = vi.fn<
  (frames: Keyframe[], options: KeyframeAnimationOptions) => Pick<Animation, 'cancel'>
>(() => ({ cancel }));

function cover(id: string, box: { x: number; y: number }, attributes = ''): HTMLElement {
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div data-flip-id="${id}" ${attributes}><img alt=""></div>`,
  );
  const element = document.body.lastElementChild as HTMLElement;
  const image = element.querySelector('img')!;
  Object.defineProperty(image, 'complete', { value: true });
  Object.defineProperty(image, 'naturalWidth', { value: 100 });
  for (const node of [element, image]) {
    node.getBoundingClientRect = () => new DOMRect(box.x, box.y, 100, 150);
  }
  return element;
}

const flights = () =>
  animate.mock.calls.filter(
    ([frames, options]) =>
      options.pseudoElement?.includes('group') === true && 'transform' in frames[0]!,
  );

beforeEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
  Object.assign(document, { startViewTransition });
  Element.prototype.animate = animate as never;
  vi.stubGlobal(
    'DOMRect',
    class {
      constructor(
        readonly x: number,
        readonly y: number,
        readonly width: number,
        readonly height: number,
      ) {}
      get left() {
        return this.x;
      }
      get top() {
        return this.y;
      }
      get right() {
        return this.x + this.width;
      }
      get bottom() {
        return this.y + this.height;
      }
    },
  );
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m41 = 0;
      m42 = 0;
    },
  );
  vi.stubGlobal('CSS', { escape: (value: string) => value });
});

afterEach(() => {
  setInAppReducedMotionPreference(false);
  Reflect.deleteProperty(document, 'startViewTransition');
  vi.unstubAllGlobals();
});

describe('cover travel', () => {
  it('flies a pressed cover to its title page', async () => {
    const card = cover('m-1', { x: 0, y: 0 });
    pressCover(card);
    const commit = vi.fn<() => Promise<void>>(async () => {
      card.remove();
      cover('m-1', { x: 40, y: 60 }, 'data-detail-cover');
    });
    await withCoverTravel(commit, PAGE);
    await Promise.resolve();
    expect(commit).toHaveBeenCalledOnce();
    expect(flights()[0]?.[0][1]).toMatchObject({ transform: 'translate(40px, 60px)' });
    expect(card.style.getPropertyValue('view-transition-name')).toBe('');
  });

  it('goes back to the copy of the cover nearest to where the title page showed it', async () => {
    const hero = cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
    await withCoverTravel(async () => {
      hero.remove();
      cover('m-1', { x: 300, y: 400 });
      cover('m-1', { x: 20, y: 30 });
      cover('m-2', { x: 0, y: 0 });
    }, BACK);
    await Promise.resolve();
    expect(flights()[0]?.[0][1]).toMatchObject({ transform: 'translate(20px, 30px)' });
  });

  it('lifts every trace of a flight off the browser before the next one starts', async () => {
    const hero = cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
    await withCoverTravel(async () => {}, PAGE);
    await Promise.resolve();
    const lifted = animate.mock.calls.filter(([, options]) => options.pseudoElement).length;
    expect(lifted).toBeGreaterThan(1);
    cancel.mockClear();
    hero.remove();
    cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
    await withCoverTravel(async () => {
      expect(cancel).toHaveBeenCalledTimes(lifted);
    }, PAGE);
  });

  it('only changes the page when the new one does not show that cover', async () => {
    const hero = cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
    await withCoverTravel(
      async () => {
        hero.remove();
        cover('m-1', { x: 0, y: 5_000 });
        cover('m-2', { x: 0, y: 0 });
      },
      { ...BACK, to: '/settings' },
    );
    await Promise.resolve();
    expect(skipTransition).toHaveBeenCalledOnce();
    expect(flights()).toEqual([]);
  });

  it('waits for a long list to draw the card again, then lands on it', async () => {
    const card = cover('m-1', { x: 0, y: 0 });
    pressCover(card);
    await withCoverTravel(async () => {
      card.remove();
      cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
    }, PAGE);
    await Promise.resolve();
    animate.mockClear();

    await withCoverTravel(async () => document.body.replaceChildren(), BACK);
    await Promise.resolve();
    expect(skipTransition).not.toHaveBeenCalled();
    // Held where the title page showed it.
    expect(flights()[0]?.[0][1]).toMatchObject({ transform: 'translate(0px, 0px)' });
    cover('m-1', { x: 70, y: 90 });
    await frame();
    await frame();
    expect(flights().at(-1)?.[0][1]).toMatchObject({ transform: 'translate(70px, 90px)' });
  });

  it('shows the same part of the picture at each end as the page does', async () => {
    const card = cover('m-1', { x: 0, y: 0 });
    card.querySelector('img')!.style.objectPosition = '50% 0%';
    pressCover(card);
    await withCoverTravel(async () => {
      card.remove();
      const hero = cover('m-1', { x: 40, y: 60 }, 'data-detail-cover');
      hero.querySelector('img')!.style.objectPosition = '50% 25%';
    }, PAGE);
    await Promise.resolve();
    const [from, to] = flights()[0]![0];
    expect([from?.['backgroundPosition'], to?.['backgroundPosition']]).toEqual([
      '50% 0%',
      '50% 25%',
    ]);
  });

  it('lifts the card of the title that opens when nothing was pressed, as Forward does', async () => {
    const card = cover('m-1', { x: 10, y: 20 });
    await withCoverTravel(async () => {
      card.remove();
      cover('m-1', { x: 40, y: 60 }, 'data-detail-cover');
    }, PAGE);
    await Promise.resolve();
    // Counted from the lifted card.
    expect(flights()[0]?.[0][1]).toMatchObject({ transform: 'translate(30px, 40px)' });
  });

  it('goes from the reader back to the row that opened it', async () => {
    const row = document.createElement('li');
    row.append(cover('m-1', { x: 5, y: 6 }));
    document.body.append(row);
    pressCover(row);
    await withCoverTravel(async () => {
      document.body.innerHTML = '<main data-reader-shell></main>';
    }, READER);
    await Promise.resolve();
    animate.mockClear();
    await withCoverTravel(
      async () => {
        document.body.replaceChildren();
        cover('m-2', { x: 0, y: 0 });
        cover('m-1', { x: 5, y: 6 });
      },
      { ...BACK, from: '/reader/c-1' },
    );
    await Promise.resolve();
    expect(flights()[0]?.[0][1]).toMatchObject({ transform: 'translate(5px, 6px)' });
  });

  it('starts nothing from chapter to chapter, without a cover, or with reduced motion', async () => {
    const commit = vi.fn<() => Promise<void>>(async () => {});
    await withCoverTravel(commit, PAGE);
    document.body.insertAdjacentHTML('beforeend', '<main data-reader-shell></main>');
    await withCoverTravel(commit, READER);
    document.body.replaceChildren();
    cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
    setInAppReducedMotionPreference(true);
    await withCoverTravel(commit, PAGE);
    expect(commit).toHaveBeenCalledTimes(3);
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it('changes the page where the browser has no view transitions', async () => {
    Reflect.deleteProperty(document, 'startViewTransition');
    pressCover(cover('m-1', { x: 0, y: 0 }));
    const commit = vi.fn<() => Promise<void>>(async () => {});
    await withCoverTravel(commit, PAGE);
    expect(commit).toHaveBeenCalledOnce();
  });

  it('skips view transitions and outlet enter after a browser UA visual transition (swipe-back)', async () => {
    const uninstall = installCoverTravel();
    try {
      const hero = cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
      const pop = new PopStateEvent('popstate');
      Object.defineProperty(pop, 'hasUAVisualTransition', { value: true });
      window.dispatchEvent(pop);

      const commit = vi.fn<() => Promise<void>>(async () => {
        hero.remove();
        cover('m-1', { x: 20, y: 30 });
      });
      await withCoverTravel(commit, BACK);
      expect(commit).toHaveBeenCalledOnce();
      expect(startViewTransition).not.toHaveBeenCalled();
      expect(consumeUaRouteTransition()).toBe(true);
      expect(consumeUaRouteTransition()).toBe(false);

      // A normal navigation afterward animates again.
      const card = document.querySelector<HTMLElement>('[data-flip-id="m-1"]')!;
      pressCover(card);
      await withCoverTravel(async () => {
        card.remove();
        cover('m-1', { x: 40, y: 60 }, 'data-detail-cover');
      }, PAGE);
      expect(startViewTransition).toHaveBeenCalledOnce();
    } finally {
      uninstall();
    }
  });

  it('skips view transitions after an iOS-style edge touchcancel before popstate, but keeps normal Back button taps', async () => {
    const uninstall = installCoverTravel();
    try {
      // 1. Edge swipe: touchstart near left edge -> touchcancel -> popstate (without hasUAVisualTransition).
      const hero1 = cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
      const startSwipe = new Event('touchstart');
      Object.defineProperty(startSwipe, 'touches', { value: [{ clientX: 8, clientY: 200 }] });
      window.dispatchEvent(startSwipe);
      window.dispatchEvent(new Event('touchcancel'));
      window.dispatchEvent(new PopStateEvent('popstate'));

      await withCoverTravel(async () => {
        hero1.remove();
        cover('m-1', { x: 20, y: 30 });
      }, BACK);
      expect(startViewTransition).not.toHaveBeenCalled();
      expect(consumeUaRouteTransition()).toBe(true);

      // 2. Tap on a left-edge Back button: touchstart at x=20 -> touchend (no swipe, no cancel) -> popstate.
      document.body.replaceChildren();
      const hero2 = cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
      const startTap = new Event('touchstart');
      Object.defineProperty(startTap, 'touches', { value: [{ clientX: 20, clientY: 40 }] });
      window.dispatchEvent(startTap);
      window.dispatchEvent(new Event('touchend'));
      window.dispatchEvent(new PopStateEvent('popstate'));

      await withCoverTravel(async () => {
        hero2.remove();
        cover('m-1', { x: 20, y: 30 });
      }, BACK);
      await Promise.resolve();
      expect(startViewTransition).toHaveBeenCalledOnce();
      expect(consumeUaRouteTransition()).toBe(false);
    } finally {
      uninstall();
    }
  });

  it('ignores a stale press when navigating to another title or another route', async () => {
    const card1 = cover('m-1', { x: 0, y: 0 });
    const card2 = cover('m-2', { x: 100, y: 0 });
    pressCover(card1);
    await withCoverTravel(
      async () => {
        card1.remove();
        card2.remove();
        cover('m-2', { x: 40, y: 60 }, 'data-detail-cover');
      },
      { from: '/library', to: '/manga/m-2', title: 'm-2', toReader: false },
    );
    await Promise.resolve();
    // Lifted card2 (at x=100) rather than the stale pressed card1 (at x=0).
    expect(flights()[0]?.[0][1]).toMatchObject({ transform: 'translate(-60px, 60px)' });
  });

  it('detects a loaded picture when a cover holds multiple images and the first is still pending', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div data-flip-id="m-1"><img alt=""><img alt="" src="large.jpg"></div>',
    );
    const card = document.body.lastElementChild as HTMLElement;
    const [small, large] = card.querySelectorAll('img');
    Object.defineProperty(small!, 'complete', { value: false });
    Object.defineProperty(small!, 'naturalWidth', { value: 0 });
    Object.defineProperty(large!, 'complete', { value: true });
    Object.defineProperty(large!, 'naturalWidth', { value: 400 });
    card.getBoundingClientRect = () => new DOMRect(10, 20, 100, 150);

    await withCoverTravel(async () => {
      card.remove();
      cover('m-1', { x: 40, y: 60 }, 'data-detail-cover');
    }, PAGE);
    await Promise.resolve();
    expect(startViewTransition).toHaveBeenCalledOnce();
    expect(flights()[0]?.[0][1]).toMatchObject({ transform: 'translate(30px, 40px)' });
  });

  it('suppresses startViewTransition inside a router popstate listener registered after installCoverTravel, and clears on same-pathname popstate', async () => {
    const uninstall = installCoverTravel();
    let handled: Promise<void> | undefined;
    const hero = cover('m-1', { x: 0, y: 0 }, 'data-detail-cover');
    const routerPopState = () => {
      handled = withCoverTravel(async () => {
        hero.remove();
        cover('m-1', { x: 20, y: 30 });
      }, BACK);
    };
    window.addEventListener('popstate', routerPopState);
    try {
      const pop = new PopStateEvent('popstate');
      Object.defineProperty(pop, 'hasUAVisualTransition', { value: true });
      window.dispatchEvent(pop);
      await handled;
      expect(startViewTransition).not.toHaveBeenCalled();
      expect(consumeUaRouteTransition()).toBe(true);
      expect(consumeUaRouteTransition()).toBe(false);

      // Same-pathname popstate clears UA flags instead of leaving them armed for a later route.
      const samePathPop = new PopStateEvent('popstate');
      Object.defineProperty(samePathPop, 'hasUAVisualTransition', { value: true });
      window.removeEventListener('popstate', routerPopState);
      window.dispatchEvent(samePathPop);
      await withCoverTravel(async () => {}, {
        from: '/library',
        to: '/library',
        title: null,
        toReader: false,
      });
      expect(consumeUaRouteTransition()).toBe(false);
    } finally {
      window.removeEventListener('popstate', routerPopState);
      uninstall();
    }
  });

  it('suppresses view transitions on right-edge swipe-forward gestures', async () => {
    const uninstall = installCoverTravel();
    try {
      const card = cover('m-1', { x: 0, y: 0 });
      const start = new Event('touchstart');
      Object.defineProperty(start, 'touches', {
        value: [{ clientX: window.innerWidth - 10, clientY: 300 }],
      });
      window.dispatchEvent(start);
      const move = new Event('touchmove');
      Object.defineProperty(move, 'touches', {
        value: [{ clientX: window.innerWidth - 60, clientY: 302 }],
      });
      window.dispatchEvent(move);
      window.dispatchEvent(new PopStateEvent('popstate'));

      await withCoverTravel(async () => {
        card.remove();
        cover('m-1', { x: 40, y: 60 }, 'data-detail-cover');
      }, PAGE);
      expect(startViewTransition).not.toHaveBeenCalled();
      expect(consumeUaRouteTransition()).toBe(true);
    } finally {
      uninstall();
    }
  });

  it('skips lifting a cover inside an actively swiped history row', async () => {
    const row = document.createElement('li');
    row.setAttribute('data-swipe-row', '');
    row.setAttribute('data-swipe-start', '');
    row.append(cover('m-1', { x: 5, y: 6 }));
    document.body.append(row);
    pressCover(row);

    const commit = vi.fn<() => Promise<void>>(async () => {
      row.remove();
      cover('m-1', { x: 40, y: 60 }, 'data-detail-cover');
    });
    await withCoverTravel(commit, PAGE);
    expect(commit).toHaveBeenCalledOnce();
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it('recovers cleanly and runs commit when startViewTransition aborts or rejects', async () => {
    const card = cover('m-1', { x: 0, y: 0 });
    pressCover(card);
    startViewTransition.mockImplementationOnce(() => ({
      updateCallbackDone: Promise.reject(new DOMException('Transition aborted', 'AbortError')),
      ready: Promise.reject(new DOMException('Transition aborted', 'AbortError')),
      finished: Promise.reject(new DOMException('Transition aborted', 'AbortError')),
      skipTransition,
    }));

    const commit = vi.fn<() => Promise<void>>(async () => {
      card.remove();
      cover('m-1', { x: 40, y: 60 }, 'data-detail-cover');
    });
    await expect(withCoverTravel(commit, PAGE)).resolves.toBeUndefined();
    expect(commit).toHaveBeenCalledOnce();
    expect(card.style.getPropertyValue('view-transition-name')).toBe('');
  });

  it('marks cover travel active during commit so the route outlet does not double-animate', async () => {
    const card = cover('m-1', { x: 0, y: 0 });
    pressCover(card);
    let activeDuringCommit = false;
    await withCoverTravel(async () => {
      activeDuringCommit = consumeCoverTravelTransition();
      card.remove();
      cover('m-1', { x: 40, y: 60 }, 'data-detail-cover');
    }, PAGE);
    expect(activeDuringCommit).toBe(true);
    expect(consumeCoverTravelTransition()).toBe(false);
  });

  it('propagates real commit rejections instead of swallowing navigation errors', async () => {
    const card = cover('m-1', { x: 0, y: 0 });
    pressCover(card);
    const boom = new Error('navigation failed');
    await expect(
      withCoverTravel(async () => {
        throw boom;
      }, PAGE),
    ).rejects.toThrow('navigation failed');
    expect(card.style.getPropertyValue('view-transition-name')).toBe('');
  });

  it('overlapping transitions never strip view-transition-name from the newer cover', async () => {
    const first = cover('m-1', { x: 0, y: 0 });
    const second = cover('m-2', { x: 100, y: 0 });

    let rejectFirstReady!: (reason?: unknown) => void;
    let resolveSecondUpdate!: () => void;
    const firstReady = new Promise<void>((_, reject) => {
      rejectFirstReady = reject;
    });
    const secondUpdate = new Promise<void>((resolve) => {
      resolveSecondUpdate = resolve;
    });

    startViewTransition.mockImplementationOnce(() => ({
      updateCallbackDone: Promise.resolve(),
      ready: firstReady,
      finished: firstReady.catch(() => undefined),
      skipTransition,
    }));
    startViewTransition.mockImplementationOnce((update: () => Promise<void>) => ({
      updateCallbackDone: secondUpdate.then(update),
      ready: secondUpdate,
      finished: secondUpdate,
      skipTransition,
    }));

    pressCover(first);
    const p1 = withCoverTravel(async () => {}, PAGE);
    pressCover(second);
    const p2 = withCoverTravel(
      async () => {
        second.remove();
        cover('m-2', { x: 40, y: 60 }, 'data-detail-cover');
      },
      { ...PAGE, to: '/manga/m-2', title: 'm-2' },
    );

    // First transition is aborted while second is still capturing its old snapshot.
    rejectFirstReady(new DOMException('Skipped', 'AbortError'));
    await p1;
    await Promise.resolve();
    expect(second.style.getPropertyValue('view-transition-name')).toBe('cover-travel');

    resolveSecondUpdate();
    await p2;
    expect(second.style.getPropertyValue('view-transition-name')).toBe('');
  });
});
