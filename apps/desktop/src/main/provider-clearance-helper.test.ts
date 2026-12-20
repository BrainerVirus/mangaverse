import { describe, expect, it, vi } from 'vitest';

import {
  CLEARANCE_HELPER_DEFAULT_TIMEOUT_MS,
  createClearanceHelperSolver,
} from './provider-clearance-helper.js';

const REQUEST = {
  providerId: 'mangadex',
  url: 'https://api.mangadex.org/manga?limit=1',
  domains: ['api.mangadex.org', 'mangadex.org', '*.mangadex.network'],
  clearance: {
    kind: 'browser-session' as const,
    challenge: { statuses: [403], bodyIncludesAny: ['Browser verification'] },
  },
};

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
}

type FetchLike = typeof fetch;

describe('createClearanceHelperSolver', () => {
  it('POSTs one bounded flexible-helper request with only URL and timeout, filters cookies and captures UA', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({
        status: 'ok',
        solution: {
          cookies: [
            {
              name: 'clearance',
              value: 'ok',
              domain: '.mangadex.org',
              path: '/',
              secure: true,
              expires: 2_000_000_000,
            },
            {
              name: 'net',
              value: 'yes',
              domain: 'mangadex.network',
              hostOnly: false,
              path: '/',
              secure: true,
            },
            {
              name: 'foreign',
              value: 'no',
              domain: '.evil.example',
              path: '/',
              secure: true,
            },
          ],
          userAgent: 'Mozilla/5.0 Helper Browser',
          response: 'ignored body',
        },
      }),
    );
    const solver = createClearanceHelperSolver({
      baseUrl: 'http://127.0.0.1:8191/',
      fetchImpl,
      timeoutMs: 12_345,
    });

    const result = await solver.solve(REQUEST);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8191/v1');
    expect(init).toMatchObject({ method: 'POST' });
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(String(init.body))).toEqual({
      cmd: 'request.get',
      url: REQUEST.url,
      maxTimeout: 12_345,
    });
    expect(result).toEqual({
      ok: true,
      userAgent: 'Mozilla/5.0 Helper Browser',
      cookies: [
        {
          name: 'clearance',
          value: 'ok',
          domain: 'mangadex.org',
          hostOnly: false,
          path: '/',
          secure: true,
          expiresAt: 2_000_000_000_000,
        },
        {
          name: 'net',
          value: 'yes',
          domain: 'mangadex.network',
          hostOnly: false,
          path: '/',
          secure: true,
        },
      ],
    });
  });

  it('uses the default timeout and supports an HTTPS remote base with a path', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({
        status: 'ok',
        solution: {
          cookies: [{ name: 'c', value: '1', domain: 'api.mangadex.org' }],
          userAgent: 'HelperUA/1',
        },
      }),
    );
    const solver = createClearanceHelperSolver({
      baseUrl: 'https://helper.example/custom/',
      fetchImpl,
    });
    const result = await solver.solve(REQUEST);
    expect(result.ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://helper.example/custom/v1');
    expect(JSON.parse(String(init.body))).toMatchObject({
      maxTimeout: CLEARANCE_HELPER_DEFAULT_TIMEOUT_MS,
    });
  });

  it('rejects an invalid helper base URL at construction, including remote or LAN HTTP', () => {
    const fetchImpl = vi.fn<FetchLike>(async () => new Response('{}'));
    for (const baseUrl of [
      '',
      'http://helper.example:8191',
      'http://192.168.0.5:8191',
      'http://user:pass@localhost:8191',
      'https://helper.example/?token=1',
      'https://helper.example/#frag',
      'ftp://127.0.0.1:8191',
    ]) {
      expect(() => createClearanceHelperSolver({ baseUrl, fetchImpl })).toThrow(
        'Invalid clearance helper URL.',
      );
    }
    for (const baseUrl of [
      'https://helper.example',
      'http://localhost:8191',
      'http://[::1]:8191',
    ]) {
      expect(() => createClearanceHelperSolver({ baseUrl, fetchImpl })).not.toThrow();
    }
  });

  it('returns a typed failure for non-ok statuses, malformed/oversized bodies, missing UA or filtered-empty cookies without retrying', async () => {
    const cases: readonly [string, () => Promise<Response>][] = [
      ['HTTP 500', async () => new Response('secret server body', { status: 500 })],
      ['invalid JSON', async () => new Response('{not-json', { status: 200 })],
      ['non-ok status', async () => jsonResponse({ status: 'error', message: 'secret' })],
      ['missing solution', async () => jsonResponse({ status: 'ok', solution: 'secret' })],
      [
        'foreign-only cookies',
        async () =>
          jsonResponse({
            status: 'ok',
            solution: {
              cookies: [{ name: 'x', value: 'secret', domain: '.evil.example' }],
              userAgent: 'HelperUA/1',
            },
          }),
      ],
      [
        'missing user agent',
        async () =>
          jsonResponse({
            status: 'ok',
            solution: {
              cookies: [{ name: 'c', value: '1', domain: 'mangadex.org' }],
            },
          }),
      ],
      [
        'invalid user agent',
        async () =>
          jsonResponse({
            status: 'ok',
            solution: {
              cookies: [{ name: 'c', value: '1', domain: 'mangadex.org' }],
              userAgent: 'bad\nua',
            },
          }),
      ],
      [
        'oversized body',
        async () =>
          new Response(
            JSON.stringify({
              status: 'ok',
              solution: { cookies: [], userAgent: 'x', pad: 'a'.repeat(500) },
            }),
            {
              status: 200,
            },
          ),
      ],
    ];

    for (const [label, response] of cases) {
      const fetchImpl = vi.fn<FetchLike>(response);
      const solver = createClearanceHelperSolver({
        baseUrl: 'http://127.0.0.1:8191',
        fetchImpl,
        maxResponseBytes: label === 'oversized body' ? 200 : 64 * 1024,
        timeoutMs: 100,
      });
      const result = await solver.solve(REQUEST);
      expect(result).toEqual({ ok: false, reason: 'failed' });
      expect(JSON.stringify(result)).not.toContain('secret');
      expect(JSON.stringify(result)).not.toContain('8191');
      expect(JSON.stringify(result)).not.toContain('evil.example');
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it('returns timeout once when the helper hangs, and failed once on a network error', async () => {
    const hanging = vi.fn<FetchLike>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );
    const timedOut = createClearanceHelperSolver({
      baseUrl: 'http://127.0.0.1:8191',
      fetchImpl: hanging,
      timeoutMs: 15,
    });
    await expect(timedOut.solve(REQUEST)).resolves.toEqual({ ok: false, reason: 'timeout' });
    expect(hanging).toHaveBeenCalledTimes(1);

    const broken = vi.fn<FetchLike>(async () => {
      throw new Error('helper connection refused at http://127.0.0.1:8191');
    });
    const failed = createClearanceHelperSolver({
      baseUrl: 'http://127.0.0.1:8191',
      fetchImpl: broken,
    });
    const result = await failed.solve(REQUEST);
    expect(result).toEqual({ ok: false, reason: 'failed' });
    expect(JSON.stringify(result)).not.toContain('8191');
    expect(broken).toHaveBeenCalledTimes(1);
  });
});
