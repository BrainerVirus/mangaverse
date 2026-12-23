import { describe, expect, it } from 'vitest';

import { contrastRatio } from '@/features/theme/color.js';

import { inkOn, shopPalette } from './shop-palette.js';

const IDS = Array.from({ length: 200 }, (_, index) => `source-${index}`);

describe('shopPalette', () => {
  it('keeps the colours the catalogue gives', () => {
    const palette = {
      sky: '#111111',
      glow: '#222222',
      light: '#eeeeee',
      mid: '#444444',
      ink: '#000000',
    };
    expect(shopPalette({ id: 'kumo', palette })).toBe(palette);
  });

  it('derives the same readable colours from an id every time', () => {
    for (const id of IDS) {
      const palette = shopPalette({ id, palette: null });
      expect(shopPalette({ id, palette: null })).toEqual(palette);
      for (const color of Object.values(palette)) expect(color).toMatch(/^#[0-9a-f]{6}$/);
      expect(contrastRatio(palette.ink, palette.light)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.ink, palette.glow)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('inkOn', () => {
  it.each(['#000000', '#ffffff', '#777777', '#39508f', '#ff7b54'])(
    'reads on %s even when the palette has no contrast',
    (background) => {
      const flat = {
        sky: background,
        glow: background,
        light: background,
        mid: background,
        ink: background,
      };
      expect(contrastRatio(inkOn(background, flat), background)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
