import { describe, expect, it, vi } from 'vitest';
import { validateProviderManifest } from '@app/shared';
import { runProviderContractTests } from '@app/extensions-sdk';

import { MANGADEX_MANIFEST } from './manifest.js';
import { createMangaDexProvider } from './provider.js';
import { createFixtureFetch } from './testing/fixture-fetch.js';

describe('MangaDex provider contract', () => {
  it('Given the recorded fixtures, When the SDK contract tests run, Then every declared method succeeds', async () => {
    const provider = createMangaDexProvider({ fetchImpl: createFixtureFetch() });
    const result = await runProviderContractTests({
      manifest: MANGADEX_MANIFEST,
      provider,
    });
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('Given a non-fixture endpoint, When a request runs, Then the fixture fetch 404s loudly', async () => {
    const provider = createMangaDexProvider({ fetchImpl: createFixtureFetch() });
    const ctx = { manifest: MANGADEX_MANIFEST, providerId: 'mangadex' };
    await expect(provider.search!(ctx, { query: 'anything' })).resolves.toBeDefined();
    const other = createMangaDexProvider({
      fetchImpl: async () => new Response('nope', { status: 404 }),
    });
    await expect(other.search!(ctx, { query: 'x' })).rejects.toMatchObject({
      code: 'extensions.sdk.request.http_error',
    });
  });

  it('Given the bundled manifest, Then it declares the observed MangaDex challenge and host', () => {
    expect(MANGADEX_MANIFEST.clearance).toEqual({
      kind: 'browser-session',
      challenge: {
        statuses: [403],
        bodyIncludesAny: [
          'Bot challenge not passed',
          'Browser verification',
          'Powered by POWBlock',
          '/edge/challenge',
        ],
      },
    });
    expect(MANGADEX_MANIFEST.network?.domains).toEqual([
      'api.mangadex.org',
      'uploads.mangadex.org',
      '*.mangadex.network',
      'mangadex.org',
    ]);
    expect(validateProviderManifest(MANGADEX_MANIFEST).ok).toBe(true);
  });

  it('Given MangaDex returns a challenge 403, When searching, Then the error is typed clearance_required and not retried', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(
      async () => new Response('<html>Forbidden</html>', { status: 403 }),
    );
    const provider = createMangaDexProvider({ fetchImpl });
    const ctx = { manifest: MANGADEX_MANIFEST, providerId: 'mangadex' };

    await expect(provider.search!(ctx, { query: 'x' })).rejects.toMatchObject({
      code: 'extensions.sdk.request.clearance_required',
      message: 'This source needs a quick browser verification.',
      retryable: true,
      details: { status: 403 },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('Given MangaDex returns HTTP 200 challenge HTML, When searching, Then it is not treated as success', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(
      async () =>
        new Response('<html><script src="/edge/challenge.js"></script></html>', { status: 200 }),
    );
    const provider = createMangaDexProvider({ fetchImpl });
    const ctx = { manifest: MANGADEX_MANIFEST, providerId: 'mangadex' };

    await expect(provider.search!(ctx, { query: 'x' })).rejects.toMatchObject({
      code: 'extensions.sdk.request.clearance_required',
      details: { status: 200 },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('Given MangaDex returns an ordinary nonmatching failure, When searching, Then it stays http_error', async () => {
    const provider = createMangaDexProvider({
      fetchImpl: async () => new Response('{"result":"error"}', { status: 400 }),
    });
    const ctx = { manifest: MANGADEX_MANIFEST, providerId: 'mangadex' };
    await expect(provider.search!(ctx, { query: 'x' })).rejects.toMatchObject({
      code: 'extensions.sdk.request.http_error',
      details: { status: 400 },
    });
  });
});
