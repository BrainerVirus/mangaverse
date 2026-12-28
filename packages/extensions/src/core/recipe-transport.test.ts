import { describe, expect, it } from 'vitest';
import { providerTransportPolicySchema } from '@app/platform';
import { validateRecipeDocument } from '@app/extensions-sdk';
import { buildRecipeTransportPolicy } from './recipe-transport.js';

function recipe(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 2,
    id: 'transport-policy-fixture',
    name: 'Transport policy fixture',
    version: '2.0.0',
    source: 'https://example.com/reader',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'POST',
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string', maxLength: 64 } },
          headers: { Accept: 'application/json' },
          contextHeaders: ['referer', 'user-agent'],
          state: {
            cookies: 'isolated',
            token: { slot: 'api', header: 'authorization', scheme: 'bearer' },
          },
          body: {
            kind: 'graphql',
            operationName: 'Search',
            document: 'query Search($q: String) { search(q: $q) { id } }',
            variables: { q: { param: 'query' } },
          },
        },
        language: { mode: 'none' },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
      ...overrides,
    },
  };
}

describe('buildRecipeTransportPolicy', () => {
  it('mirrors declared POST method, query grants, params, headers, context, state and body', () => {
    const parsed = validateRecipeDocument(recipe());
    if (!parsed.ok) throw new Error(parsed.error.message);
    const policy = buildRecipeTransportPolicy(parsed.value);
    expect(policy).toMatchObject({
      sourceUrl: 'https://example.com/reader',
      operations: {
        search: {
          method: 'POST',
          url: 'https://api.example.com/search?q={query}',
          response: 'json',
          params: { query: { type: 'string', maxLength: 64 } },
          query: { q: { dynamic: true, maxValues: 16 } },
          headers: { accept: 'application/json' },
          contextHeaders: ['referer', 'user-agent'],
          state: {
            cookies: 'isolated',
            token: { slot: 'api', header: 'authorization', scheme: 'bearer' },
          },
          body: {
            kind: 'graphql',
            operationName: 'Search',
            document: 'query Search($q: String) { search(q: $q) { id } }',
            variables: { q: { param: 'query' } },
          },
        },
      },
    });
  });

  it('mirrors declared browse operations into the desktop transport policy', () => {
    const parsed = validateRecipeDocument({
      schemaVersion: 2,
      id: 'browse-transport',
      name: 'Browse transport',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['browseLatest'],
      sections: { latest: { operation: 'browseLatest' } },
      operations: {
        browseLatest: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/titles?page={page}&sort=latest',
            params: { page: { type: 'integer', min: 1, max: 10 } },
          },
          language: { mode: 'none' },
          pagination: { mode: 'page', pageParam: 'page' },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });
    if (!parsed.ok) throw new Error(parsed.error.message);
    const policy = buildRecipeTransportPolicy(parsed.value);
    expect(policy).toMatchObject({
      operations: {
        browseLatest: {
          method: 'GET',
          url: 'https://api.example.com/titles?page={page}&sort=latest',
          params: { page: { type: 'integer', min: 1, max: 10 } },
        },
      },
    });
    // The built policy must round-trip through the desktop renderer/main IPC schema.
    expect(providerTransportPolicySchema.safeParse(policy).success).toBe(true);
  });

  it('mirrors ordered steps with per-step methods, bodies and language grants', () => {
    const parsed = validateRecipeDocument({
      schemaVersion: 2,
      id: 'multi-transport',
      name: 'Multi transport',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en', 'es'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          steps: [
            {
              method: 'GET',
              url: 'https://api.example.com/lookup?q={query}',
              params: { query: { type: 'string', maxLength: 64 } },
            },
            {
              method: 'POST',
              url: 'https://api.example.com/search',
              params: {
                token: { type: 'string', maxLength: 32, from: '${step0.body.id}' },
              },
              body: { kind: 'json', fields: { token: { param: 'token' }, limit: 20 } },
              language: { mode: 'one', queryParam: 'language' },
            },
          ],
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });
    if (!parsed.ok) throw new Error(parsed.error.message);
    const policy = buildRecipeTransportPolicy(parsed.value);
    expect(policy).toMatchObject({
      operations: {
        search: {
          steps: [
            { method: 'GET', url: 'https://api.example.com/lookup?q={query}', response: 'json' },
            {
              method: 'POST',
              url: 'https://api.example.com/search',
              response: 'json',
              body: { kind: 'json', fields: { token: { param: 'token' }, limit: 20 } },
              query: { language: { dynamic: true, maxValues: 16 } },
            },
          ],
        },
      },
    });
    expect(providerTransportPolicySchema.safeParse(policy).success).toBe(true);
  });

  it('returns undefined for a frozen v1 document with no v2 declarations', () => {
    const v1 = validateRecipeDocument({
      schemaVersion: 1,
      id: 'v1',
      name: 'v1',
      version: '1.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/search?q={query}',
            params: { query: { type: 'string', required: false, default: '' } },
          },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });
    if (!v1.ok) throw new Error(v1.error.message);
    expect(buildRecipeTransportPolicy(v1.value)).toBeUndefined();
  });
});
