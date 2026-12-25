// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  estimateRowHeight,
  getColumnCount,
  getLibraryRowCount,
  getRowGap,
} from './library-layout-metrics.js';

describe('library layout metrics', () => {
  it('derives browse columns from content width and the named cover-width role', () => {
    expect(getColumnCount('grid', 288, false)).toBe(3);
    expect(getColumnCount('grid', 390, false)).toBe(3);
    expect(getColumnCount('grid', 768, true)).toBe(5);
    expect(getColumnCount('grid', 1000, true)).toBe(7);
    expect(getColumnCount('grid', 1160, true)).toBe(8);
    expect(getColumnCount('grid', 1600, true)).toBe(10);
    expect(getColumnCount('grid', 2229, true)).toBe(14);
  });

  it('matches responsive compact column counts', () => {
    expect(getColumnCount('compact', 320)).toBe(1);
    expect(getColumnCount('compact', 700)).toBe(2);
    expect(getColumnCount('compact', 1200)).toBe(3);
  });

  it('adds list columns only where a row would stretch', () => {
    expect(getColumnCount('list', 1160)).toBe(1);
    expect(getColumnCount('list', 1589)).toBe(2);
    expect(getColumnCount('list', 2229)).toBe(3);
  });

  it('derives row counts from item and column counts', () => {
    expect(getLibraryRowCount(10, 3)).toBe(4);
    expect(getLibraryRowCount(9, 3)).toBe(3);
    expect(getLibraryRowCount(0, 3)).toBe(0);
  });

  it('returns stable row height estimates per layout', () => {
    expect(estimateRowHeight('list', 800, 1, getRowGap('list'))).toBe(132);
    expect(estimateRowHeight('compact', 800, 2, getRowGap('compact'))).toBe(102);
  });

  it.each([
    [288, false],
    [358, false],
    [802, true],
    [1160, true],
    [1600, true],
    [2229, true],
  ])(
    'estimates a %ipx grid row as the 2:3 poster it renders, in whole pixels',
    (width, tabletOrDesktop) => {
      const gap = getRowGap('grid', tabletOrDesktop);
      const columns = getColumnCount('grid', width, tabletOrDesktop);
      const posterWidth = (width - gap * (columns - 1)) / columns;
      expect(estimateRowHeight('grid', width, columns, gap)).toBe(Math.round(posterWidth * 1.5));
    },
  );
});
