import { describe, expect, it } from 'vitest';

import {
  bytesToMegabytes,
  formatCacheBytes,
  isCacheBlobKey,
  megabytesToBytes,
} from './constants.js';

describe('cache constants', () => {
  it('Given byte sizes at unit boundaries, When formatted, Then each unit uses its own precision', () => {
    expect(formatCacheBytes(0)).toBe('0 B');
    expect(formatCacheBytes(1023)).toBe('1023 B');
    expect(formatCacheBytes(1024)).toBe('1.0 KB');
    expect(formatCacheBytes(1024 * 1024 - 1)).toBe('1024.0 KB');
    expect(formatCacheBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatCacheBytes(1024 * 1024 * 1024 - 1)).toBe('1024.0 MB');
    expect(formatCacheBytes(1024 * 1024 * 1024)).toBe('1.00 GB');
    expect(formatCacheBytes(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB');
  });

  it('Given megabytes, When converting to and from bytes, Then values round to whole bytes and one decimal MB', () => {
    expect(megabytesToBytes(0)).toBe(0);
    expect(megabytesToBytes(1)).toBe(1024 * 1024);
    expect(megabytesToBytes(0.5)).toBe(512 * 1024);
    expect(megabytesToBytes(1.1)).toBe(Math.round(1.1 * 1024 * 1024));
    expect(bytesToMegabytes(0)).toBe(0);
    expect(bytesToMegabytes(1024 * 1024)).toBe(1);
    expect(bytesToMegabytes(1.55 * 1024 * 1024)).toBe(1.6);
    expect(bytesToMegabytes(1024 * 1024 - 1)).toBe(1);
  });

  it('Given blob keys, When classifying cache keys, Then only cover and page prefixes match', () => {
    expect(isCacheBlobKey('cover:prov:manga')).toBe(true);
    expect(isCacheBlobKey('page:prov:manga:chapter:0')).toBe(true);
    expect(isCacheBlobKey('downloads:prov:manga')).toBe(false);
    expect(isCacheBlobKey('')).toBe(false);
  });
});
