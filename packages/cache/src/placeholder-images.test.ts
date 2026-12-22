import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BASE_IMAGE_DECODE_CAPABILITIES, ok, type AppResult } from '@app/shared';
import type { PlatformAdapter } from '@app/platform';
import { createSqlJsHarness } from '@app/db/testing';

import { configureByteFetchScheduler, resetByteFetchScheduler } from './byte-fetch-scheduler.js';
import { resolveCoverObjectUrlOutcome } from './cover-cache-store.js';
import { isPlaceholderImage } from './placeholder-images.js';
import { jpegBytes } from './testing/image-fixtures.js';

const PLACEHOLDER_SHA256 = '699b7af33aa5af1ee858b31c2434fabf8bc128b520cda11561b6358096efc1da';

/** A real JPEG header at the placeholder's exact length; its digest is stubbed to match. */
function placeholderBytes(): ArrayBuffer {
  const data = new Uint8Array(59_480);
  data.set(new Uint8Array(jpegBytes()));
  return data.buffer;
}

type Bytes = { readonly data: ArrayBuffer; readonly mimeType: string };

function createFixture() {
  const store = new Map<string, Bytes>();
  const fetchBytes = vi.fn<() => Promise<AppResult<Bytes>>>();
  const adapter = {
    blobStorage: {
      put: async (key: string, data: ArrayBuffer, mimeType: string) => {
        store.set(key, { data, mimeType });
        return ok(undefined);
      },
      get: async (key: string) => ok(store.get(key)),
      delete: async (key: string) => ok(void store.delete(key)),
      createObjectUrl: async () => ok('blob:cover'),
      revokeObjectUrl: async () => ok(undefined),
    },
    network: { fetchBytes },
    providerNetwork: {},
  } as unknown as PlatformAdapter;
  return { adapter, fetchBytes };
}

function stubDigest(hex: string) {
  const bytes = Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  return vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(bytes.buffer);
}

describe('known placeholder images', () => {
  beforeEach(() => {
    resetByteFetchScheduler();
    configureByteFetchScheduler({ minSpacingMs: 0 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetByteFetchScheduler();
  });

  it('hashes only bytes of a known length and matches only the known digest', async () => {
    const digest = stubDigest(PLACEHOLDER_SHA256);
    expect(await isPlaceholderImage(jpegBytes())).toBe(false);
    expect(digest).not.toHaveBeenCalled();
    expect(await isPlaceholderImage(placeholderBytes())).toBe(true);
    stubDigest('00'.repeat(32));
    expect(await isPlaceholderImage(placeholderBytes())).toBe(false);
  });

  it('never stores a placeholder as a cover, so the next look fetches the real one', async () => {
    stubDigest(PLACEHOLDER_SHA256);
    const { db } = await createSqlJsHarness();
    const { adapter, fetchBytes } = createFixture();
    fetchBytes
      .mockResolvedValueOnce(ok({ data: placeholderBytes(), mimeType: 'image/jpeg' }))
      .mockResolvedValue(ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const cover = {
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'manga',
      remoteUrl: 'https://uploads.mangadex.org/covers/a.jpg',
      imageCapabilities: BASE_IMAGE_DECODE_CAPABILITIES,
    };
    expect(await resolveCoverObjectUrlOutcome(cover)).toMatchObject({
      kind: 'failed',
      failure: { code: 'network' },
    });
    expect((await resolveCoverObjectUrlOutcome(cover)).kind).toBe('resolved');
  });

  it('replaces a placeholder that was cached before the check existed', async () => {
    const digest = stubDigest('00'.repeat(32));
    const { db } = await createSqlJsHarness();
    const { adapter, fetchBytes } = createFixture();
    fetchBytes
      .mockResolvedValueOnce(ok({ data: placeholderBytes(), mimeType: 'image/jpeg' }))
      .mockResolvedValue(ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const cover = {
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'manga',
      remoteUrl: 'https://uploads.mangadex.org/covers/a.jpg',
      imageCapabilities: BASE_IMAGE_DECODE_CAPABILITIES,
    };
    await resolveCoverObjectUrlOutcome(cover);
    digest.mockRestore();
    stubDigest(PLACEHOLDER_SHA256);
    expect((await resolveCoverObjectUrlOutcome(cover)).kind).toBe('resolved');
    expect(fetchBytes).toHaveBeenCalledTimes(2);
  });
});
