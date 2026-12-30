import { describe, expect, it } from 'vitest';

import { scrollToShop, shopAt, shopForKey, shopsToDraw, type StreetLayout } from './street-walk.js';

/** Shops of 256px, 32px apart, after 168px of room. */
function street(count: number, view: number, snaps: boolean): StreetLayout {
  const centers = Array.from({ length: count }, (_, index) => 168 + index * 288 + 128);
  const width = 168 + count * 288 + (snaps ? view / 3 : 16);
  return { centers, shopWidth: 256, view, max: Math.max(0, width - view), snaps };
}

const LAYOUTS = [
  ['a phone', 390, true],
  ['a small phone', 320, true],
  ['a tablet', 786, false],
  ['a desktop', 1376, false],
] as const;

describe.each(LAYOUTS)('on %s', (_name, view, snaps) => {
  it.each([6, 13, 40, 100])('every one of %i shops can be reached and is on screen', (count) => {
    const layout = street(count, view, snaps);
    for (let index = 0; index < count; index += 1) {
      const scroll = scrollToShop(layout, index);
      expect(shopAt(layout, scroll)).toBe(index);
      const left = layout.centers[index]! - layout.shopWidth / 2 - scroll;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + layout.shopWidth).toBeLessThanOrEqual(view);
    }
  });

  it('only the visible shops and three on each side are drawn', () => {
    const layout = street(100, view, snaps);
    const visible = Math.ceil(view / 288) + 1;
    for (let scroll = 0; scroll <= layout.max; scroll += 97) {
      const { from, to } = shopsToDraw(layout, scroll);
      const at = shopAt(layout, scroll);
      expect(from).toBeLessThanOrEqual(at);
      expect(to).toBeGreaterThanOrEqual(at);
      expect(to - from + 1).toBeLessThanOrEqual(visible + 6);
    }
  });
});

describe('a street that fits', () => {
  it('does not scroll and draws all of it', () => {
    const layout = street(3, 1376, false);
    expect(layout.max).toBe(0);
    expect(scrollToShop(layout, 2)).toBe(0);
    expect(shopsToDraw(layout, 0)).toEqual({ from: 0, to: 2 });
  });
});

describe('shopForKey', () => {
  it.each([
    [2, 'ArrowRight', 3],
    [4, 'ArrowRight', 4],
    [2, 'ArrowLeft', 1],
    [0, 'ArrowLeft', 0],
    [2, 'Home', 0],
    [2, 'End', 4],
    [2, 'ArrowDown', null],
    [2, 'Enter', null],
  ])('from %i, %s leads to %s', (from, key, to) => {
    expect(shopForKey(from, key, 5)).toBe(to);
  });
});
