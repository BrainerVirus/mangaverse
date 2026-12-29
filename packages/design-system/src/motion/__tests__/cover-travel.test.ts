import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressCover, withCoverTravel } from '../shell/cover-travel.js';
import { setInAppReducedMotionPreference } from '../utils/reduced-motion-preference.js';

const PAGE = { toReader: false };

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
  element.getBoundingClientRect = () => new DOMRect(box.x, box.y, 100, 150);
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
    }, PAGE);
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
    await withCoverTravel(async () => {
      hero.remove();
      cover('m-1', { x: 0, y: 5_000 });
      cover('m-2', { x: 0, y: 0 });
    }, PAGE);
    await Promise.resolve();
    expect(skipTransition).toHaveBeenCalledOnce();
    expect(flights()).toEqual([]);
  });

  it('starts nothing from chapter to chapter, without a cover, or with reduced motion', async () => {
    const commit = vi.fn<() => Promise<void>>(async () => {});
    await withCoverTravel(commit, PAGE);
    document.body.insertAdjacentHTML('beforeend', '<main data-reader-shell></main>');
    await withCoverTravel(commit, { toReader: true });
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
});
