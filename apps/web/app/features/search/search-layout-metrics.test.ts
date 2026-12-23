// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  getSearchColumnCount,
  getSearchRowCount,
  getSearchRowGap,
} from './search-layout-metrics.js';

describe('search layout metrics', () => {
  it('derives browse columns from content width and the named cover-width role', () => {
    expect(getSearchColumnCount(390, false)).toBe(2);
    expect(getSearchColumnCount(768, true)).toBe(4);
    expect(getSearchColumnCount(1000, true)).toBe(5);
    expect(getSearchColumnCount(1600, true)).toBe(8);
  });

  it('computes row counts from item totals', () => {
    expect(getSearchRowCount(0, 3)).toBe(0);
    expect(getSearchRowCount(5, 3)).toBe(2);
    expect(getSearchRowCount(6, 3)).toBe(2);
    expect(getSearchRowCount(7, 3)).toBe(3);
  });

  it('spaces posters 8px apart on phones and 16px from the tablet class', () => {
    expect(getSearchRowGap(false)).toBe(8);
    expect(getSearchRowGap(true)).toBe(16);
  });
});
