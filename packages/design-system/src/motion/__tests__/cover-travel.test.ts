import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressCover, withCoverTravel } from '../shell/cover-travel.js';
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
});
