import { describe, expect, it, vi } from 'vitest';

import { fetchManifestFromUrl, validateManifestOrigin } from './manifest-fetch.js';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

describe('manifest fetch origin and transport branches', () => {
  it('rejects credentialed and unsafe origins before any fetch', async () => {
    const fetch = vi.fn<FetchLike>();
    expect(validateManifestOrigin('https://user:pass@example.com/m.json').ok).toBe(false);
    expect(validateManifestOrigin('https://127.0.0.1/m.json').ok).toBe(false);
    const credentialed = await fetchManifestFromUrl('https://user:pass@example.com/m.json', {
      fetch,
    });
    expect(credentialed).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.unsafe_origin' },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns aborted immediately for a pre-aborted signal without fetching', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = vi.fn<FetchLike>();
    const result = await fetchManifestFromUrl('https://example.com/m.json', {
      fetch,
      signal: controller.signal,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'extensions.core.fetch.aborted' } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('maps non-abort transport failures and HTTP errors to typed errors', async () => {
    const offline = vi.fn<FetchLike>(async () => {
      throw new Error('offline');
    });
    expect(
      await fetchManifestFromUrl('https://example.com/m.json', { fetch: offline }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.fetch.failed' } });

    const http = vi.fn<FetchLike>(async () => new Response('nope', { status: 503 }));
    const httpResult = await fetchManifestFromUrl('https://example.com/m.json', { fetch: http });
    expect(httpResult).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.fetch.http_error', details: { status: 503 } },
    });
  });

  it('reads responses without a stream body through text and re-checks the byte size', async () => {
    const bodyless = (text: () => Promise<string>) =>
      ({
        ok: true,
        status: 200,
        headers: new Headers(),
        body: null,
        text,
      }) as unknown as Response;

    const okFetch = vi.fn<FetchLike>(async () =>
      bodyless(async () => JSON.stringify({ ok: true })),
    );
    const ok = await fetchManifestFromUrl('https://example.com/m.json', { fetch: okFetch });
    expect(ok).toEqual({ ok: true, value: { json: { ok: true }, rawText: '{"ok":true}' } });

    const tooLarge = vi.fn<FetchLike>(async () =>
      bodyless(async () => JSON.stringify({ value: 'x'.repeat(100) })),
    );
    const large = await fetchManifestFromUrl('https://example.com/m.json', {
      fetch: tooLarge,
      maxManifestBytes: 50,
    });
    expect(large).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.fetch.body_too_large', details: { limit: 50 } },
    });

    const rejected = vi.fn<FetchLike>(async () =>
      bodyless(async () => {
        throw new Error('body broke');
      }),
    );
    const failed = await fetchManifestFromUrl('https://example.com/m.json', { fetch: rejected });
    expect(failed).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.fetch.failed' },
    });
  });

  it('maps stream read, cancel, and decode failures to bounded read failures', async () => {
    const streamed = (getReader: () => unknown) =>
      ({
        ok: true,
        status: 200,
        headers: new Headers(),
        body: { getReader },
        text: async () => 'unused',
      }) as unknown as Response;

    const readRejects = vi.fn<FetchLike>(async () =>
      streamed(() => ({
        read: async () => {
          throw new Error('socket closed');
        },
        cancel: async () => {
          throw new Error('cancel failed');
        },
      })),
    );
    expect(
      await fetchManifestFromUrl('https://example.com/m.json', { fetch: readRejects }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.fetch.failed' } });

    const tooLargeCancelRejects = vi.fn<FetchLike>(async () =>
      streamed(() => ({
        read: async () => ({ done: false, value: new Uint8Array(50) }),
        cancel: async () => {
          throw new Error('cancel failed');
        },
      })),
    );
    expect(
      await fetchManifestFromUrl('https://example.com/m.json', {
        fetch: tooLargeCancelRejects,
        maxManifestBytes: 10,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.fetch.body_too_large' },
    });

    const decodeThrows = vi.fn<FetchLike>(async () =>
      streamed(() => ({
        read: async () => ({ done: false, value: 123 }),
        cancel: async () => undefined,
      })),
    );
    expect(
      await fetchManifestFromUrl('https://example.com/m.json', { fetch: decodeThrows }),
    ).toMatchObject({ ok: false, error: { code: 'extensions.core.fetch.failed' } });
  });
});
