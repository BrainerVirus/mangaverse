import type { AppResult } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { RECIPE_ERROR_CODES } from './errors.js';
import { validateRecipeRequestIntent } from './plan.js';
import { validateRecipeDocument, type Recipe } from './schema.js';

type JsonObject = Record<string, unknown>;

function searchRecipe(
  overrides: {
    readonly url?: string;
    readonly headers?: Record<string, string>;
    readonly language?: JsonObject;
    readonly params?: JsonObject;
  } = {},
): JsonObject {
  const url = overrides.url ?? 'https://api.example.com/search?q={query}';
  return {
    schemaVersion: 2,
    id: 'plan-fixture',
    name: 'Plan fixture',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url,
          params: { query: { type: 'string', required: false, default: '' }, ...overrides.params },
          ...(overrides.headers !== undefined ? { headers: overrides.headers } : {}),
        },
        ...(overrides.language !== undefined ? { language: overrides.language } : {}),
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  };
}

function validated(overrides: Parameters<typeof searchRecipe>[0] = {}): Recipe {
  const result = validateRecipeDocument(searchRecipe(overrides));
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function intent(
  recipe: Recipe,
  url: string,
  extra: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
  } = {},
) {
  return validateRecipeRequestIntent(recipe, 'search', {
    url,
    method: extra.method ?? 'GET',
    timeoutMs: 1_000,
    ...(extra.headers !== undefined ? { headers: extra.headers } : {}),
  });
}

function denied(result: AppResult<unknown>) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a denial');
  return result.error;
}

describe('recipe request intent validation', () => {
  it('leaves v1 documents unchanged and allows a declared v2 GET intent', () => {
    const v1 = {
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
    };
    const parsedV1 = validateRecipeDocument(v1);
    if (!parsedV1.ok) throw new Error(parsedV1.error.message);
    expect(intent(parsedV1.value, 'https://evil.example/anything').ok).toBe(true);

    const v2 = validated();
    expect(intent(v2, 'https://api.example.com/search?q=hello').ok).toBe(true);
    expect(intent(v2, 'https://api.example.com/search?q=hello', { headers: {} }).ok).toBe(true);
  });

  it('denies an undeclared operation and a non-GET method', () => {
    const v2 = validated();
    const missing = validateRecipeRequestIntent(v2, 'detail', {
      url: 'https://api.example.com/search?q=x',
      method: 'GET',
      timeoutMs: 1_000,
    });
    expect(denied(missing)).toMatchObject({
      code: RECIPE_ERROR_CODES.grantDenied,
      details: { grant: 'path', operation: 'detail' },
    });

    const post = intent(v2, 'https://api.example.com/search?q=x', { method: 'POST' });
    expect(denied(post)).toMatchObject({
      code: RECIPE_ERROR_CODES.grantDenied,
      details: { grant: 'method' },
    });
  });

  it('denies an intent URL outside the plan template origin, hostname, or path shape', () => {
    const v2 = validated();
    const wrongOrigin = intent(v2, 'https://other.example.com/search?q=x');
    expect(denied(wrongOrigin).details).toMatchObject({ grant: 'path' });

    const wrongPath = intent(v2, 'https://api.example.com/admin?q=x');
    expect(denied(wrongPath).details).toMatchObject({ grant: 'path' });

    const invalid = intent(v2, 'http://api.example.com/search?q=x');
    expect(invalid.ok).toBe(false);

    const wildcard = validateRecipeDocument({
      ...searchRecipe({ url: 'https://api.example.com/search?q={query}' }),
      domains: ['*.example.com'],
    });
    if (!wildcard.ok) throw new Error(wildcard.error.message);
    expect(intent(wildcard.value, 'https://api.example.com/search?q=x').ok).toBe(true);
  });

  it('denies a host that is not declared even when the request origin matches the template', () => {
    const result = validateRecipeDocument(searchRecipe());
    if (!result.ok) throw new Error(result.error.message);
    const tampered = {
      ...result.value,
      domains: ['other.example.com'],
    } as unknown as Recipe;
    const deniedResult = intent(tampered, 'https://api.example.com/search?q=x');
    expect(denied(deniedResult)).toMatchObject({
      code: RECIPE_ERROR_CODES.grantDenied,
      details: { grant: 'path' },
    });
  });

  it('enforces literal and dynamic query grants, repeats and value bounds', () => {
    const recipe = validated({
      url: 'https://api.example.com/search?mode=full&q={query}',
      params: { query: { type: 'string', required: false, default: '' } },
    });
    expect(intent(recipe, 'https://api.example.com/search?mode=full&q=x').ok).toBe(true);
    expect(intent(recipe, 'https://api.example.com/search?mode=full&mode=full&q=x').ok).toBe(false);
    expect(intent(recipe, 'https://api.example.com/search?mode=other&q=x').ok).toBe(false);
    expect(intent(recipe, 'https://api.example.com/search?mode=full&q=x&extra=1').ok).toBe(false);

    const undeclared = intent(recipe, 'https://api.example.com/search?mode=full&q=x&extra=1');
    expect(denied(undeclared).details).toMatchObject({ grant: 'query' });

    const changed = intent(recipe, 'https://api.example.com/search?mode=full&mode=other&q=x');
    expect(denied(changed).details).toMatchObject({ grant: 'query' });

    const repeated = intent(recipe, 'https://api.example.com/search?mode=full&q=x&q=y');
    expect(repeated.ok).toBe(true);
    const tooMany = Array.from({ length: 17 }, () => 'q=x').join('&');
    const bounded = intent(recipe, `https://api.example.com/search?mode=full&${tooMany}`);
    expect(denied(bounded).details).toMatchObject({ grant: 'query' });
  });

  it('enforces declared headers case-insensitively and denies undeclared ones', () => {
    const recipe = validated({
      headers: { Accept: 'application/json', 'user-agent': 'MangaVerse' },
    });
    expect(
      intent(recipe, 'https://api.example.com/search?q=x', {
        headers: { accept: 'application/json', 'User-Agent': 'MangaVerse' },
      }).ok,
    ).toBe(true);
    const headerDenied = intent(recipe, 'https://api.example.com/search?q=x', {
      headers: { cookie: 'secret' },
    });
    expect(denied(headerDenied).details).toMatchObject({ grant: 'header' });
  });

  it('enforces one-language grants including absence, duplicates and wire syntax', () => {
    const recipe = validated({ language: { mode: 'one', queryParam: 'language' } });
    expect(recipe.schemaVersion).toBe(2);
    expect(intent(recipe, 'https://api.example.com/search?q=x&language=en').ok).toBe(true);
    const missing = intent(recipe, 'https://api.example.com/search?q=x');
    expect(denied(missing).details).toMatchObject({ grant: 'language' });

    const twice = intent(recipe, 'https://api.example.com/search?q=x&language=en&language=es');
    expect(twice.ok).toBe(false);
    const malformed = intent(recipe, 'https://api.example.com/search?q=x&language=not%20a%20code');
    expect(malformed.ok).toBe(false);
    const tooLong = intent(recipe, `https://api.example.com/search?q=x&language=${'a'.repeat(36)}`);
    expect(tooLong.ok).toBe(false);
  });

  it('enforces repeated-language bounds and lets full-feed and none bypass the value check', () => {
    const repeated = validated({ language: { mode: 'repeated', queryParam: 'language' } });
    expect(intent(repeated, 'https://api.example.com/search?q=x&language=en&language=es').ok).toBe(
      true,
    );
    const none = intent(repeated, 'https://api.example.com/search?q=x');
    expect(denied(none).details).toMatchObject({ grant: 'language' });
    const tooMany = Array.from({ length: 17 }, () => 'language=en').join('&');
    expect(intent(repeated, `https://api.example.com/search?q=x&${tooMany}`).ok).toBe(false);
    const invalid = intent(repeated, 'https://api.example.com/search?q=x&language=e');
    expect(denied(invalid).details).toMatchObject({ grant: 'language' });

    const noneMode = validated({ language: { mode: 'none' } });
    expect(intent(noneMode, 'https://api.example.com/search?q=x').ok).toBe(true);
  });

  it('treats an empty path template as the root path', () => {
    const recipe = validated({ url: 'https://api.example.com?q={query}' });
    expect(intent(recipe, 'https://api.example.com/?q=x').ok).toBe(true);
    expect(intent(recipe, 'https://api.example.com/other?q=x').ok).toBe(false);
  });
});
