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

  it('never downgrades a POST-capable gateway to GET if a later response is 405 method_not_allowed', async () => {
    let calls = 0;
    const fetchImpl = vi.fn<FetchFn>(async () => {
      calls += 1;
      return calls === 1 ? new Response('{"ok":true}') : methodNotAllowed();
    });
    expect((await send('https://post-sticky.example', fetchImpl)).status).toBe(200);
    const second = await send('https://post-sticky.example', fetchImpl);
    expect(second.status).toBe(405);
    await send('https://post-sticky.example', fetchImpl);
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'POST', 'POST']);
    expect(fetchImpl.mock.calls.every(([input]) => new URL(String(input)).search === '')).toBe(
      true,
    );
  });

  it('does not treat a 405 with extra JSON fields as a legacy gateway refusal', async () => {
    const fetchImpl = vi.fn<FetchFn>(
      async () =>
        new Response(JSON.stringify({ error: 'method_not_allowed', detail: 'upstream' }), {
          status: 405,
        }),
    );
    const response = await send('https://source-extra-405.example', fetchImpl);
    expect(response.status).toBe(405);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe('POST');
  });

  it('sends only one POST probe when concurrent requests hit an old GET-only gateway', async () => {
    let releaseFirstPost!: () => void;
    const firstPostGate = new Promise<void>((resolve) => {
      releaseFirstPost = resolve;
    });
    const fetchImpl = vi.fn<FetchFn>(async (_input, init) => {
      if (init?.method === 'POST') {
        await firstPostGate;
        return methodNotAllowed();
      }
      return new Response('{"ok":true}');
    });

    const p1 = send('https://old-concurrent.example', fetchImpl);
    const p2 = send('https://old-concurrent.example', fetchImpl);
    const p3 = send('https://old-concurrent.example', fetchImpl);
    releaseFirstPost();
    const responses = await Promise.all([p1, p2, p3]);
    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === 'GET')).toHaveLength(3);
  });

  it('aborts a waiter cleanly if its signal fires while the initial POST probe is in flight', async () => {
    let releaseProbe!: () => void;
    const probeGate = new Promise<void>((resolve) => {
      releaseProbe = resolve;
    });
    const fetchImpl = vi.fn<FetchFn>(async () => {
      await probeGate;
      return new Response('{"ok":true}');
    });
    const controller = new AbortController();
    const first = send('https://abort-waiter.example', fetchImpl);
    const waiter = fetchThroughGateway(
      { url: 'https://abort-waiter.example', getAccessToken: () => 'session-token' },
      {
        providerId: 'mangadex',
        targetUrl: TARGET,
        accessToken: 'session-token',
        signal: controller.signal,
        fetchImpl,
      },
    );
    controller.abort(new Error('cancelled'));
    await expect(waiter).rejects.toThrow('cancelled');
    releaseProbe();
    expect((await first).status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('clears pendingProbe if fetchImpl throws synchronously and cancels refused 405 bodies', async () => {
    let calls = 0;
    let refusedResponse: Response | undefined;
    const fetchImpl = vi.fn<FetchFn>((_input, init) => {
      calls += 1;
      if (calls === 1) throw new Error('sync boom');
      if (init?.method === 'POST') {
        refusedResponse = methodNotAllowed();
        return Promise.resolve(refusedResponse);
      }
      return Promise.resolve(new Response('{"ok":true}'));
    });

    await expect(send('https://sync-throw.example', fetchImpl)).rejects.toThrow('sync boom');
    const second = await send('https://sync-throw.example', fetchImpl);
    expect(second.status).toBe(200);
    expect(refusedResponse?.bodyUsed).toBe(true);
  });

  it('sends reviewed POST method, body and contentType in the POST /fetch form and never falls back to GET', async () => {
    const fetchImpl = vi.fn<FetchFn>(async () => methodNotAllowed());
    const response = await fetchThroughGateway(
      { url: 'https://post-op.example', getAccessToken: () => 'session-token' },
      {
        providerId: 'mangasushi',
        version: '1.0.0',
        operation: 'chapters',
        targetUrl: 'https://mangasushi.org/manga/solo/ajax/chapters/',
        method: 'POST',
        body: 'action=manga_get_chapters',
        contentType: 'application/x-www-form-urlencoded',
        accessToken: 'session-token',
        fetchImpl,
      },
    );
    expect(response.status).toBe(405);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [input, init] = fetchImpl.mock.calls[0]!;
    expect(String(input)).toBe('https://post-op.example/fetch');
    expect(init?.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toEqual({
      provider: 'mangasushi',
      version: '1.0.0',
      operation: 'chapters',
      method: 'POST',
      body: 'action=manga_get_chapters',
      contentType: 'application/x-www-form-urlencoded',
      url: 'https://mangasushi.org/manga/solo/ajax/chapters/',
    });
  });
});
