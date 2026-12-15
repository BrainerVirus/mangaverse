import { describe, expect, it, vi } from 'vitest';
import {
  fetchNetworkResponse,
  type HopReply,
  type HopRequest,
  type RequestHop,
} from './main-process-fetch.js';

const initialUrl = 'https://example.com/search';

function hopFrom(script: (request: HopRequest) => HopReply | Promise<HopReply>): RequestHop & {
  mock: { calls: HopRequest[][] };
} {
  return vi.fn<RequestHop>(async (request) => script(request)) as never;
}

const transport = (
  requestHop: RequestHop,
): {
  readonly requestHop: RequestHop;
  readonly resolveHostAddresses: (hostname: string) => Promise<readonly string[]>;
} => ({
  requestHop,
  resolveHostAddresses: async () => ['93.184.216.34'],
});

const allowAll = async (): Promise<boolean> => true;

function response(status = 200, url = initialUrl): HopReply {
  return {
    kind: 'response',
    status,
    headers: { 'content-type': 'application/json' },
    body: Buffer.from('{"ok":true}'),
    finalUrl: url,
  };
}

function redirect(location: string, status: number): HopReply {
  return { kind: 'redirect', location, status };
}

describe('main-process transport POST and HEAD semantics', () => {
  it('sends a declared POST body and never follows a redirect or downgrades it to GET', async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const requestHop = hopFrom((request) =>
        request.url.pathname === '/search'
          ? redirect('https://example.com/next', status)
          : response(200, request.url.toString()),
      );
      await expect(
        fetchNetworkResponse(initialUrl, allowAll, transport(requestHop), undefined, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"query":"hello"}',
        }),
      ).rejects.toMatchObject({ code: 'network.redirect-refused' });
      expect(requestHop).toHaveBeenCalledTimes(1);
      expect(requestHop.mock.calls[0]?.[0]).toMatchObject({
        method: 'POST',
        body: '{"query":"hello"}',
      });
    }
  });

  it('returns a POST response that does not redirect', async () => {
    const requestHop = hopFrom(() => response(201));
    const result = await fetchNetworkResponse(
      initialUrl,
      allowAll,
      transport(requestHop),
      undefined,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
    );
    expect(result.status).toBe(201);
    expect(requestHop.mock.calls[0]?.[0]).toMatchObject({ method: 'POST', body: '{}' });
  });

  it('runs HEAD without requesting a body and preserves HEAD across redirects', async () => {
    const requestHop = hopFrom((request) =>
      request.url.pathname === '/search'
        ? redirect('https://cdn.example.com/final', 303)
        : ({
            kind: 'response',
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: Buffer.alloc(0),
            finalUrl: request.url.toString(),
          } satisfies HopReply),
    );
    const result = await fetchNetworkResponse(
      initialUrl,
      allowAll,
      transport(requestHop),
      undefined,
      { method: 'HEAD' },
    );
    expect(result.status).toBe(200);
    expect(result.body.byteLength).toBe(0);
    expect(requestHop).toHaveBeenCalledTimes(2);
    expect(requestHop.mock.calls.map(([request]) => request.method)).toEqual(['HEAD', 'HEAD']);
    expect(requestHop.mock.calls.map(([request]) => request.readBody)).toEqual([false, false]);
  });

  it('strips contextual and credential headers on a cross-origin redirect and context headers on every redirect', async () => {
    const requestHop = hopFrom((request) =>
      request.url.hostname === 'example.com'
        ? redirect('https://cdn.example.com/final', 302)
        : response(200, request.url.toString()),
    );
    await fetchNetworkResponse(initialUrl, allowAll, transport(requestHop), undefined, {
      headers: {
        accept: 'application/json',
        referer: 'https://example.com/reader',
        origin: 'https://example.com',
        authorization: 'Bearer secret',
        cookie: 'session=secret',
      },
    });
    expect(requestHop.mock.calls[1]?.[0]?.headers).toEqual({ accept: 'application/json' });

    const sameOriginHop = hopFrom((request) =>
      request.url.pathname === '/search'
        ? redirect('/final', 302)
        : response(200, request.url.toString()),
    );
    await fetchNetworkResponse(initialUrl, allowAll, transport(sameOriginHop), undefined, {
      headers: {
        accept: 'application/json',
        referer: 'https://example.com/reader',
        origin: 'https://example.com',
        authorization: 'Bearer secret',
        cookie: 'session=secret',
      },
    });
    expect(sameOriginHop.mock.calls[1]?.[0]?.headers).toEqual({
      accept: 'application/json',
      authorization: 'Bearer secret',
      cookie: 'session=secret',
    });
  });

  it('re-checks private addresses on a POST target before connecting', async () => {
    const requestHop = hopFrom(() => response());
    await expect(
      fetchNetworkResponse(
        'https://internal.example/post',
        async () => true,
        {
          requestHop,
          resolveHostAddresses: async () => ['10.0.0.7'],
        },
        undefined,
        { method: 'POST', body: '{}' },
      ),
    ).rejects.toMatchObject({ code: 'network.blocked-address' });
    expect(requestHop).not.toHaveBeenCalled();
  });
});
