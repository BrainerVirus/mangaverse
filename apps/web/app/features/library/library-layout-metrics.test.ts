// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  estimateGridRowHeight,
  estimateRowHeight,
  getColumnCount,
  getLibraryRowCount,
  getRowGap,
} from './library-layout-metrics.js';

describe('library layout metrics', () => {
  it('derives browse columns from content width and the named cover-width role', () => {
    expect(getColumnCount('grid', 320, false)).toBe(2);
    expect(getColumnCount('grid', 390, false)).toBe(2);
    expect(getColumnCount('grid', 768, true)).toBe(4);
    expect(getColumnCount('grid', 1000, true)).toBe(5);
    expect(getColumnCount('grid', 1600, true)).toBe(8);
  });

  it('matches responsive compact column counts', () => {
    expect(getColumnCount('compact', 320)).toBe(1);
    expect(getColumnCount('compact', 700)).toBe(2);
    expect(getColumnCount('compact', 1200)).toBe(3);
  });

  it('uses a single column for list layout', () => {
    expect(getColumnCount('list', 1400)).toBe(1);
  });

  it('derives row counts from item and column counts', () => {
    expect(getLibraryRowCount(10, 3)).toBe(4);
    expect(getLibraryRowCount(9, 3)).toBe(3);
    expect(getLibraryRowCount(0, 3)).toBe(0);
  });

  it('estimates grid row height from card aspect ratio', () => {
    const gap = getRowGap('grid');
    const height = estimateGridRowHeight(1200, 6, gap);
    const itemWidth = (1200 - gap * 5) / 6;

    expect(height).toBe(Math.ceil(((itemWidth - 12) * 4) / 3 + 76));
  });

  it('returns stable row height estimates per layout', () => {
    expect(estimateRowHeight('list', 800, 1, getRowGap('list'))).toBe(132);
    expect(estimateRowHeight('compact', 800, 2, getRowGap('compact'))).toBe(102);
  });

  it('estimates the library grid row with in-frame metadata headroom', () => {
    const width = 390;
    const columns = getColumnCount('grid', width, false);
    const rowHeight = estimateRowHeight('grid', width, columns, getRowGap('grid'));
    const cardWidth = (width - getRowGap('grid') * (columns - 1)) / columns;
    expect(rowHeight).toBe(Math.ceil(((cardWidth - 12) * 4) / 3 + 76));
  });
});
