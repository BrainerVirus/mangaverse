import { describe, expect, it, vi } from 'vitest';
import { err, ok } from '@app/shared';

import {
  createPageLocatorRefreshSession,
  type PageLocatorRefreshInput,
  type PageLocatorRefreshResolver,
} from './page-locator-refresh.js';

function input(overrides: Partial<PageLocatorRefreshInput> = {}): PageLocatorRefreshInput {
  return {
    providerId: 'mangadex',
    mangaId: 'manga-1',
    chapterId: 'chapter-1',
    pageIndex: 0,
    staleUrl: 'https://old.example/0.jpg',
    ...overrides,
  };
}

describe('createPageLocatorRefreshSession', () => {
  it('dedupes concurrent refreshes for one page (single-flight)', async () => {
    let release!: () => void;
    const resolver = vi.fn<PageLocatorRefreshResolver>(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve(
              ok({
                url: 'https://new.example/0.jpg',
                locatorExpiresAt: '2026-12-15T12:10:00.000Z',
              }),
            );
        }),
    );
    const refresh = createPageLocatorRefreshSession(resolver);

    const first = refresh(input());
    const second = refresh(input());
    await Promise.resolve();
    expect(resolver).toHaveBeenCalledTimes(1);
    release();

    await expect(first).resolves.toEqual({
      ok: true,
      value: { url: 'https://new.example/0.jpg', locatorExpiresAt: '2026-12-15T12:10:00.000Z' },
    });
    await expect(second).resolves.toEqual({
      ok: true,
      value: { url: 'https://new.example/0.jpg', locatorExpiresAt: '2026-12-15T12:10:00.000Z' },
    });
  });

  it('bounds each stale page to one re-resolve per session and remembers a failure', async () => {
    const resolver = vi.fn<PageLocatorRefreshResolver>(async () =>
      err({ code: 'network.http-status', message: 'HTTP 403.' }),
    );
    const refresh = createPageLocatorRefreshSession(resolver);

    const first = await refresh(input());
    const second = await refresh(input());
    expect(first).toEqual(second);
    expect(first.ok).toBe(false);
    expect(resolver).toHaveBeenCalledTimes(1);

    // A different page has its own single bounded attempt.
    await refresh(input({ pageIndex: 1, staleUrl: 'https://old.example/1.jpg' }));
    expect(resolver).toHaveBeenCalledTimes(2);
    // The same page in a new reader session may try once again.
    const nextSession = createPageLocatorRefreshSession(resolver);
    await nextSession(input());
    expect(resolver).toHaveBeenCalledTimes(3);
  });

  it('wraps a rejecting resolver into a typed refresh failure without retrying', async () => {
    const resolver = vi.fn<PageLocatorRefreshResolver>(async () => {
      throw new Error('boom');
    });
    const refresh = createPageLocatorRefreshSession(resolver);

    const result = await refresh(input());
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'page.locator.refresh_failed' },
    });
    await refresh(input());
    expect(resolver).toHaveBeenCalledTimes(1);
  });
});
