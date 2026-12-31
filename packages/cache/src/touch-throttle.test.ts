import { expect, it, vi } from 'vitest';
import type { PlatformAdapter } from '@app/platform';
import { ok } from '@app/shared';
import { createSqlJsHarness } from '@app/db/testing';
import { getCachedCoverObjectUrl, storeCoverInCache } from './cover-cache-store.js';
import { getCachedPageObjectUrl, storePageInCache } from './page-cache-store.js';
import { jpegBytes } from './testing/image-fixtures.js';

const touch = vi.hoisted(() => vi.fn<(db: unknown, id: string) => Promise<void>>());

vi.mock('@app/db', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  touchCacheEntry: touch,
}));

function memoryAdapter(): PlatformAdapter {
  const blobs = new Map<string, { data: ArrayBuffer; mimeType: string }>();
  return {
    blobStorage: {
      put: async (key: string, data: ArrayBuffer, mimeType: string) => {
        blobs.set(key, { data, mimeType });
        return ok(undefined);
      },
      get: async (key: string) => ok(blobs.get(key)),
      createObjectUrl: async () => ok('blob:image'),
      revokeObjectUrl: async () => ok(undefined),
    },
    providerNetwork: {},
  } as unknown as PlatformAdapter;
}

it.each([
  ['never ends', () => new Promise<void>(() => {})],
  ['fails', () => Promise.reject(new Error('attempt to write a readonly database'))],
])(
  'Given a write of the last use that %s, Then saved covers and pages show',
  async (_how, write) => {
    touch.mockReset().mockImplementation(write);
    const { db } = await createSqlJsHarness();
    const image = {
      db,
      adapter: memoryAdapter(),
      providerId: 'mangadex',
      mangaId: 'manga',
      remoteUrl: 'https://uploads.mangadex.org/image.jpg',
    };
    const page = { ...image, chapterId: 'chapter', pageIndex: 0 };
    const bytes = { data: jpegBytes(), mimeType: 'image/jpeg' };
    await storeCoverInCache({ ...image, ...bytes });
    await storePageInCache({ ...page, ...bytes });
    expect(await getCachedCoverObjectUrl(image)).toMatchObject({ fromCache: true });
    expect(await getCachedPageObjectUrl(page)).toMatchObject({ fromCache: true });
    expect(touch).toHaveBeenCalledTimes(2);
  },
);
