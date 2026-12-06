// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

// A core module that reaches React, directly or through a sibling, fails to load.
vi.mock('react', () => {
  throw new Error('@app/cache/core imported react');
});
vi.mock('react-dom', () => {
  throw new Error('@app/cache/core imported react-dom');
});

describe('@app/cache/core', () => {
  it('loads in Node without React or a DOM and builds cache keys', async () => {
    expect(typeof document).toBe('undefined');
    expect(typeof window).toBe('undefined');

    const core = await import('./index.js');

    expect(core.buildPageBlobKey('mangadex', 'm1', 'c1', 3)).toBe('page:mangadex:m1:c1:3');
    expect(core.formatCacheBytes(2048)).toBe('2.0 KB');
  });
});
