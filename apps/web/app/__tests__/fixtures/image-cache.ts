import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { createSqlJsHarness } from '@app/db/testing';
import { createUnsupportedPlatformAdapter, type PlatformAdapter } from '@app/platform';
import { ok } from '@app/shared';
import { vi } from 'vitest';

type FetchBytes = PlatformAdapter['network']['fetchBytes'];

export async function createImageCacheFixture() {
  // Vitest rewrites import.meta.url to an HTTP URL in jsdom. Give the Node
  // migration harness its actual filesystem directory for this open.
  const require = createRequire(resolve('package.json'));
  vi.stubEnv(
    'MANGAVERSE_MIGRATIONS_FOLDER',
    dirname(require.resolve('@app/db/migrations/0000_initial.sql')),
  );
  const { db } = await createSqlJsHarness().finally(() => vi.unstubAllEnvs());
  const blobs = new Map<string, { data: ArrayBuffer; mimeType: string }>();
  const fetchBytes = vi.fn<FetchBytes>();
  const createObjectUrl = vi.fn<PlatformAdapter['blobStorage']['createObjectUrl']>();
  // Only these platform capabilities are used by the image cache.
  const fallback = createUnsupportedPlatformAdapter('Image cache fixture');
  const adapter: PlatformAdapter = {
    ...fallback,
    network: { fetchBytes },
    blobStorage: {
      ...fallback.blobStorage,
      put: async (key: string, data: ArrayBuffer, mimeType: string) => {
        blobs.set(key, { data, mimeType });
        return ok(undefined);
      },
      get: async (key: string) => ok(blobs.get(key)),
      delete: async (key: string) => {
        blobs.delete(key);
        return ok(undefined);
      },
      createObjectUrl,
      revokeObjectUrl: async () => ok(undefined),
    },
  };
  return { db, adapter, fetchBytes, createObjectUrl };
}

export function imageBytes(size = 10) {
  const bytes = new Uint8Array(Math.max(8, size));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return ok({ data: bytes.buffer, mimeType: 'image/png' });
}
