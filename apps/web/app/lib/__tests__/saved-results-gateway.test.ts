import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createWebPlatformAdapter, type PlatformAdapter } from '@app/platform';

import type * as ProviderRegistry from '../provider-registry.js';

/**
 * The 24-hour limit across both keepers (#766): the real gateway holds a copy, the real web
 * client asks for it, and the device keeps the answer. The titles must disappear 24 hours after
 * the source gave them, not 24 hours after this device received them.
 */
const seam = vi.hoisted(() => ({ adapter: undefined as unknown }));
vi.mock('../account-gate.js', () => ({ accountGateRequired: () => true }));
vi.mock('../../features/diagnostics/create-app-platform-adapter.js', async (original) => ({
  ...(await original<object>()),
  createAppPlatformAdapter: () => seam.adapter,
}));
vi.mock('../provider-registry.js', async (original) => {
  const registry = await original<typeof ProviderRegistry>();
  return {
    ...registry,
    resolveInstalledProvider: (_db: unknown, providerId: string) =>
      Promise.resolve(registry.getProviderBinding(providerId)?.createProvider() ?? null),
  };
});
vi.mock('../provider-selection.js', () => ({
  loadProviderCallSelection: () =>
    Promise.resolve({
      contentSelection: { kind: 'all' },
      resolution: { noMatch: false, languages: undefined, available: [] },
    }),
}));
vi.mock('@app/extensions', async (original) => ({
  ...(await original<object>()),
  loadProviderSettings: () => Promise.resolve({}),
  recordProviderFailure: () => Promise.resolve(),
}));

import { discoverPreviewQueryOptions } from '../../queries/discover-query-options.js';
import { searchProviderQueryOptions } from '../../queries/search-query-options.js';
import {
  installFakeIndexedDb,
  removeFakeIndexedDb,
  type FakeIndexedDb,
} from './fake-indexed-db.js';
import { createHarness, mintToken, USER_ID } from '../../../../../gateway/test/harness.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const db = {} as never;
const SAFELISTED = ['cache-control', 'content-length', 'content-type', 'last-modified'];

/** What the browser lets the page read of a cross-origin answer. */
function readable(response: Response): Response {
  const exposed = (response.headers.get('access-control-expose-headers') ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase());
  const headers = [...response.headers].filter(([name]) =>
    [...SAFELISTED, ...exposed].includes(name),
  );
  return new Response(response.body, { status: response.status, headers });
}

const answer = () =>
  Response.json({
    result: 'ok',
    data: [
      {
        id: 'e2e00000-0000-4000-8000-000000000000',
        type: 'manga',
        attributes: { title: { en: 'One Piece' }, altTitles: [], description: {}, tags: [] },
        relationships: [],
      },
    ],
    limit: 24,
    offset: 0,
    total: 1,
  });
const down = () => new Response('{}', { status: 503 });

let device: FakeIndexedDb;
let source: () => Response;
let clock: { now: () => number; advance: (ms: number) => void };
let clients: QueryClient[];

beforeEach(async () => {
  source = answer;
  clients = [];
  device = installFakeIndexedDb();
  const harness = await createHarness({ handler: () => source(), cacheApi: null });
  clock = harness.clock;
  vi.spyOn(Date, 'now').mockImplementation(() => clock.now());
  const token = await mintToken(harness.keys, {
    sub: USER_ID,
    exp: Math.floor(clock.now() / 1000) + 3 * 86_400,
  });
  const adapter: PlatformAdapter = createWebPlatformAdapter({
    fetch: async (input, init) =>
      readable(await harness.gateway.handle(new Request(String(input), init))),
    gateway: { url: 'https://gateway.test', getAccessToken: () => token, preferGateway: true },
  });
  await adapter.providerNetwork.replaceProviders(
    [{ providerId: 'mangadex', domains: ['api.mangadex.org'], gateway: { version: '0.1.3' } }],
    1,
  );
  seam.adapter = adapter;
});

afterEach(() => {
  for (const client of clients) client.clear();
  removeFakeIndexedDb();
  vi.restoreAllMocks();
});

const surfaces = {
  Discover: () => discoverPreviewQueryOptions(db, 'mangadex', 'latest', false),
  Search: () => searchProviderQueryOptions(db, 'mangadex', 'one piece'),
};

/** Loads the page afresh and returns what it shows once the source has been asked. */
async function reload(surface: keyof typeof surfaces): Promise<string> {
  const client = new QueryClient();
  clients.push(client);
  const options = { ...surfaces[surface](), retry: false, refetchInterval: false } as const;
  const observer = new QueryObserver(client, options as never);
  observer.subscribe(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 60));
  await vi.waitFor(() => expect(observer.getCurrentResult().fetchStatus).toBe('idle'));
  return JSON.stringify(observer.getCurrentResult().data ?? null);
}

const savedAt = () => [...device.rows.values()].map((row) => Number(row['savedAt']));

it.each(['Discover', 'Search'] as const)(
  'Given %s titles the gateway served 23 hours old, Then the device drops them at 24 hours',
  async (surface) => {
    const given = clock.now();
    expect(await reload(surface)).toContain('One Piece');
    expect(savedAt()).toEqual([given]);

    // Another device, or this one after its storage was cleared.
    device.rows.clear();
    source = down;
    clock.advance(23 * HOUR);
    expect(await reload(surface)).toContain('One Piece');
    expect(savedAt()).toEqual([given]);

    // The same stale answer again does not renew them.
    clock.advance(59 * MINUTE + 500);
    expect(await reload(surface)).toContain('One Piece');
    expect(savedAt()).toHaveLength(1);
    expect(savedAt()[0]).toBeLessThanOrEqual(given);

    clock.advance(MINUTE);
    expect(await reload(surface)).toBe('null');
    expect(device.rows.size).toBe(0);
  },
);
