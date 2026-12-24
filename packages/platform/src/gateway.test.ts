import { describe, expect, it, vi } from 'vitest';
import { fetchThroughGateway, gatewayFetchEndpoint } from './gateway.js';

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const TARGET = 'https://api.mangadex.org/manga?limit=24&title=secret title';

function send(url: string, fetchImpl: FetchFn) {
  return fetchThroughGateway(
    { url, getAccessToken: () => 'session-token' },
    {
      providerId: 'mangadex',
      version: '0.1.1',
      digest: 'b'.repeat(64),
      operation: 'search',
      targetUrl: TARGET,
      accessToken: 'session-token',
      fetchImpl,
    },
  );
}

const methodNotAllowed = () =>
  new Response(JSON.stringify({ error: 'method_not_allowed' }), { status: 405 });

describe('gatewayFetchEndpoint', () => {
  it('is /fetch on the gateway origin', () => {
    expect(gatewayFetchEndpoint('https://gateway.example/base')?.href).toBe(
      'https://gateway.example/fetch',
    );
  });

  it('rejects a base that is not http(s)', () => {
    expect(gatewayFetchEndpoint('ftp://gateway.example')).toBeUndefined();
    expect(gatewayFetchEndpoint('not a url')).toBeUndefined();
  });
});

describe('fetchThroughGateway', () => {
  it('names the plan and the target in the body, with nothing in the URL', async () => {
    const fetchImpl = vi.fn<FetchFn>(async () => new Response('{}'));
    await send('https://post.example', fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [input, init] = fetchImpl.mock.calls[0]!;
    expect(String(input)).toBe('https://post.example/fetch');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer session-token');
    expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toEqual({
      provider: 'mangadex',
      version: '0.1.1',
      digest: 'b'.repeat(64),
      operation: 'search',
      url: TARGET,
    });
  });

  it('uses the GET form for a gateway deployed before POST, and asks it only once', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (_input, init) =>
      init?.method === 'POST' ? methodNotAllowed() : new Response('{"ok":true}'),
    );
    expect(await (await send('https://old.example', fetchImpl)).text()).toBe('{"ok":true}');
    await send('https://old.example', fetchImpl);

    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'GET', 'GET']);
    const url = new URL(String(fetchImpl.mock.calls[1]?.[0]));
    expect(url.searchParams.get('url')).toBe(TARGET);
    expect(url.searchParams.get('operation')).toBe('search');
  });

  it('never repeats the target in a URL when the source itself answers 405', async () => {
    const fetchImpl = vi.fn<FetchFn>(async () => new Response('<h1>Nope</h1>', { status: 405 }));
    const response = await send('https://source-405.example', fetchImpl);
    expect(response.status).toBe(405);
    expect(await response.text()).toBe('<h1>Nope</h1>');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
