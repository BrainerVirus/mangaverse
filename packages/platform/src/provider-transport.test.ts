import { describe, expect, it, vi } from 'vitest';
import { createWebPlatformAdapter } from './web.js';
import {
  providerPartitionName,
  providerTransportPolicySchema,
  type ProviderTransportPolicy,
} from './provider-transport.js';

describe('provider transport policy', () => {
  it('derives a stable partition per install identity and rotates on digest change', () => {
    const first = providerPartitionName('Alpha_Recipe', 'a'.repeat(64));
    expect(first).toBe('persist:mv-provider-alpha_recipe-aaaaaaaaaaaaaaaaaaaaaaaa');
    expect(providerPartitionName(' alpha_recipe ', 'A'.repeat(64))).toBe(first);
    expect(providerPartitionName('alpha_recipe', 'b'.repeat(64))).not.toBe(first);
    expect(providerPartitionName('beta', 'a'.repeat(64))).not.toBe(first);
    expect(providerPartitionName('..bad/id', undefined)).toBe(
      'persist:mv-provider-..bad-id-default',
    );
  });

  it('validates bounded policy documents and refuses undeclared methods or body kinds', () => {
    const policy: ProviderTransportPolicy = {
      sourceUrl: 'https://example.com/reader',
      operations: {
        search: {
          method: 'POST',
          url: 'https://api.example.com/search',
          response: 'json',
          params: { query: { type: 'string', maxLength: 64 } },
          query: { q: { dynamic: true, maxValues: 16 } },
          headers: { accept: 'application/json' },
          contextHeaders: ['referer', 'user-agent'],
          state: { cookies: 'isolated' },
          body: { kind: 'form', fields: { q: { param: 'query' } } },
        },
      },
    };
    expect(providerTransportPolicySchema.safeParse(policy).success).toBe(true);
    expect(
      providerTransportPolicySchema.safeParse({
        operations: {
          search: { method: 'GET', url: 'https://api.example.com/search', response: 'xml' },
        },
      }).success,
    ).toBe(false);
    expect(
      providerTransportPolicySchema.safeParse({
        operations: { search: { method: 'PUT', url: 'https://api.example.com/search' } },
      }).success,
    ).toBe(false);
    expect(
      providerTransportPolicySchema.safeParse({
        operations: { search: { method: 'POST', url: 'https://api.example.com/search' } },
      }).success,
    ).toBe(true);
  });

  it('round-trips browseLatest/browsePopular policies with the sibling operation shape', () => {
    const policy: ProviderTransportPolicy = {
      sourceUrl: 'https://example.com',
      operations: {
        browseLatest: {
          method: 'GET',
          url: 'https://api.example.com/titles?page={page}&sort=latest',
          params: { page: { type: 'integer', min: 1, max: 100 } },
          query: {
            page: { dynamic: true, maxValues: 16 },
            sort: { literalValues: ['latest'] },
          },
          headers: { accept: 'application/json' },
        },
        browsePopular: {
          method: 'GET',
          url: 'https://api.example.com/titles?page={page}&sort=popular',
          params: { page: { type: 'integer', min: 1, max: 100 } },
          query: {
            page: { dynamic: true, maxValues: 16 },
            sort: { literalValues: ['popular'] },
          },
        },
      },
    };
    const parsed = providerTransportPolicySchema.parse(policy);
    expect(parsed.operations.browseLatest).toEqual(policy.operations.browseLatest);
    expect(parsed.operations.browsePopular).toEqual(policy.operations.browsePopular);
    expect(
      providerTransportPolicySchema.safeParse({
        operations: {
          browseTrending: { method: 'GET', url: 'https://api.example.com/titles?sort=trending' },
          browseRecent: { method: 'GET', url: 'https://api.example.com/titles?sort=recent' },
          browseTopRated: { method: 'GET', url: 'https://api.example.com/titles?sort=rating' },
          browseFinished: { method: 'GET', url: 'https://api.example.com/titles?status=completed' },
          browseGenre: {
            method: 'GET',
            url: 'https://api.example.com/genres/{genre}',
            params: { genre: { type: 'string', maxLength: 64 } },
          },
        },
      }).success,
    ).toBe(true);
    expect(
      providerTransportPolicySchema.safeParse({
        operations: {
          browseUnknown: { method: 'GET', url: 'https://api.example.com/titles' },
        },
      }).success,
    ).toBe(false);
  });

  it('keeps web GET-only even when a registration declares a desktop POST transport', async () => {
    const fetchImpl = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => new Response('{}', { status: 200 }),
    );
    const adapter = createWebPlatformAdapter({
      fetch: fetchImpl,
      isOnline: () => true,
    });
    const policy: ProviderTransportPolicy = {
      sourceUrl: 'https://example.com',
      operations: {
        search: {
          method: 'POST',
          url: 'https://api.example.com/search',
          body: { kind: 'json', fields: { q: 'x' } },
        },
      },
    };
    await adapter.providerNetwork.replaceProviders(
      [{ providerId: 'alpha', domains: ['api.example.com'], transport: policy }],
      1,
    );
    const post = await adapter.providerNetwork.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search',
      method: 'POST',
      operation: 'search',
      body: '{"q":"x"}',
    });
    expect(post.ok).toBe(false);
    expect(post.ok ? 'ok' : post.error.code).toBe('platform.gateway-refused');
    expect(fetchImpl).not.toHaveBeenCalled();

    const head = await adapter.providerNetwork.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search',
      method: 'HEAD',
      operation: 'search',
    });
    expect(head.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();

    const get = await adapter.providerNetwork.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search',
      method: 'GET',
      operation: 'search',
    });
    expect(get.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
