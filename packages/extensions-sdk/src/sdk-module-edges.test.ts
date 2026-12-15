import type { ProviderManifest } from '@app/shared';
import { toProviderId } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { canonicalTextHash } from './recipe/canonical.js';
import { RECIPE_LIMITS } from './recipe/constants.js';
import { RECIPE_ERROR_CODES } from './recipe/errors.js';
import { recipeWireCode, resolveRecipeLanguagePlanFor } from './recipe/language-plan.js';
import { encodeChapterContinuation, parseChapterContinuation } from './recipe/paging.js';
import { parseJsonPath } from './recipe/path.js';
import { validateRecipeDocument, type RecipeOperationV2, type RecipeV2 } from './recipe/schema.js';
import { parseTemplate, percentEncode } from './recipe/template.js';
import { parseRecipeStepRef } from './recipe/step-ref.js';
import { normalizeRecipeDomain } from './recipe/domain.js';
import { createMockProvider } from './mock-provider.js';
import { normalizeProviderError } from './errors.js';
import { parseHtml, parseHtmlAttr, parseHtmlText, resolveUrl } from './parse-html.js';
import type { ProviderContext, ProviderMethodName } from './contract-types.js';

type JsonObject = Record<string, unknown>;

function manifest(capabilities: ProviderManifest['capabilities'] = {}): ProviderManifest {
  return {
    id: toProviderId('edge-mock'),
    name: 'Edge mock',
    version: '1.0.0',
    source: { url: 'https://example.com' },
    compatibility: { platforms: ['web'] },
    capabilities,
    permissions: ['network.http'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
  };
}

describe('mock provider method selection', () => {
  const methods: readonly ProviderMethodName[] = [
    'search',
    'advancedSearch',
    'browseLatest',
    'browsePopular',
    'getDetails',
    'getChapters',
    'getPages',
    'getRecommendations',
    'getRelatedTitles',
    'getTags',
    'login',
    'logout',
    'getDownloadInfo',
  ];

  it('installs every optional method stub when the method set includes them', async () => {
    const m = manifest();
    const provider = createMockProvider({ manifest: m, methods: new Set(methods) });
    const ctx = { manifest: m, providerId: String(m.id) } as unknown as ProviderContext;
    for (const method of methods) expect(provider[method]).toBeTypeOf('function');
    expect(await provider.search!(ctx, { query: 'x' })).toEqual({ items: [], hasMore: false });
    expect(await provider.advancedSearch!(ctx, { query: 'x' })).toEqual({
      items: [],
      hasMore: false,
    });
    expect(await provider.browseLatest!(ctx, { page: 1 })).toEqual({ items: [], hasMore: false });
    expect(await provider.browsePopular!(ctx, { page: 1 })).toEqual({ items: [], hasMore: false });
    expect(await provider.getDetails!(ctx, 'manga-1' as never)).toMatchObject({
      providerMangaId: 'manga-1',
      titles: [{ value: 'Mock', locale: 'en' }],
    });
    expect(await provider.getChapters!(ctx, 'manga-1' as never)).toEqual([]);
    expect(await provider.getPages!(ctx, 'manga-1' as never, 'c1')).toEqual([]);
    expect(await provider.getRecommendations!(ctx, 'manga-1' as never)).toEqual({
      items: [],
      hasMore: false,
    });
    expect(await provider.getRelatedTitles!(ctx, 'manga-1' as never)).toEqual({
      items: [],
      hasMore: false,
    });
    expect(await provider.getTags!(ctx)).toEqual([]);
    expect(await provider.login!(ctx, {})).toEqual({ kind: 'anonymous' });
    expect(await provider.logout!(ctx)).toEqual({ kind: 'anonymous' });
    expect(await provider.getDownloadInfo!(ctx, 'manga-1' as never, 'c1')).toEqual({
      chapterId: 'c1',
      urls: [],
    });
  });

  it('omits every optional method when the method set is empty', () => {
    const provider = createMockProvider({ manifest: manifest(), methods: new Set() });
    for (const method of methods) expect(provider[method]).toBeUndefined();
  });
});

describe('provider error normalization context variants', () => {
  it('keeps boolean and null allowlisted diagnostics and drops non-primitives', () => {
    const normalized = normalizeProviderError({
      code: 'upstream',
      message: 'bad',
      details: {
        status: true,
        address: null,
        errno: 'E',
        retryAfterMs: 5,
        dnsHostname: { nested: true },
      },
    });
    expect(normalized.details).toEqual({
      status: true,
      address: null,
      errno: 'E',
      retryAfterMs: 5,
    });
  });

  it('includes or omits providerId and URL details for each error family', () => {
    const aborted = new DOMException('aborted', 'AbortError');
    expect(normalizeProviderError(aborted)).toMatchObject({
      code: 'extensions.sdk.request.aborted',
    });
    expect(normalizeProviderError(aborted, { providerId: 'p1' })).toMatchObject({
      providerId: 'p1',
    });
    expect(normalizeProviderError(new Error('timeout'), { providerId: 'p1' })).toMatchObject({
      code: 'extensions.sdk.request.timeout',
      providerId: 'p1',
    });
    expect(
      normalizeProviderError(new Error('timeout'), { url: 'https://a.example/x?y=1' }),
    ).toMatchObject({
      code: 'extensions.sdk.request.timeout',
      details: { url: 'https://a.example/x' },
    });
    expect(normalizeProviderError(new Error('boom'), { providerId: 'p1' })).toMatchObject({
      code: 'extensions.sdk.unknown',
      providerId: 'p1',
    });
    expect(normalizeProviderError(new Error('boom'), { url: 'https://a.example/x' })).toMatchObject(
      {
        code: 'extensions.sdk.unknown',
        details: { url: 'https://a.example/x' },
      },
    );
    expect(
      normalizeProviderError('plain', { url: 'https://a.example/x', providerId: 'p1' }),
    ).toMatchObject({ details: { url: 'https://a.example/x' }, providerId: 'p1' });
    expect(normalizeProviderError('plain', { url: 'https://a.example/x' })).toMatchObject({
      details: { url: 'https://a.example/x' },
    });
    expect(normalizeProviderError('plain', { providerId: 'p1' })).toMatchObject({
      providerId: 'p1',
    });
    expect(normalizeProviderError('plain')).toMatchObject({ code: 'extensions.sdk.unknown' });
  });
});

describe('parse-html error branches', () => {
  it('handles selector-less, missing-node, empty-attr and bad-url cases', () => {
    const parsed = parseHtml('<div id="x" data-empty=""> hello </div>');
    if (!parsed.ok) throw new Error('expected html');
    expect(parseHtmlText(parsed.value)).toMatchObject({ ok: true, value: 'hello' });
    expect(parseHtmlText(parsed.value, '#missing')).toMatchObject({ ok: false });
    expect(parseHtmlAttr(parsed.value, '#missing', 'id')).toMatchObject({ ok: false });
    expect(parseHtmlAttr(parsed.value, '#x', 'data-empty')).toMatchObject({ ok: false });
    expect(parseHtmlAttr(parsed.value, '#x', 'id')).toMatchObject({ ok: true, value: 'x' });
    expect(resolveUrl('https://[bad', '/x')).toMatchObject({ ok: false });
  });
});

function parsedRecipe(document: JsonObject): RecipeV2 {
  const result = validateRecipeDocument(document);
  if (!result.ok) throw new Error(result.error.message);
  return result.value as RecipeV2;
}

function languageRecipe(aliases?: JsonObject): RecipeV2 {
  return parsedRecipe({
    schemaVersion: 2,
    id: 'lang-edges',
    name: 'Language edges',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
    ...(aliases !== undefined ? { languageAliases: aliases } : {}),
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
}

describe('language plan edge branches', () => {
  it('sorts colliding wire-code aliases deterministically and falls back when unmatched', () => {
    const recipe = languageRecipe({ 'es-mx': 'es-419', 'es-ar': 'es-419', 'es-la': 'es-419' });
    expect(recipeWireCode('es-419', recipe.languageAliases)).toBe('es-ar');
    expect(recipeWireCode('fr', recipe.languageAliases)).toBe('fr');
    expect(recipeWireCode('fr', undefined)).toBe('fr');
  });

  it('deduplicates repeated wire codes and rejects empty or over-limit selections', () => {
    const recipe = languageRecipe();
    const repeated = { mode: 'repeated', queryParam: 'language' } as const;
    expect(
      resolveRecipeLanguagePlanFor(recipe, repeated, { kind: 'only', tags: ['es', 'es'] }),
    ).toEqual({
      ok: true,
      value: { mode: 'repeated', queryParam: 'language', values: ['es'] },
    });
    expect(
      resolveRecipeLanguagePlanFor(recipe, repeated, { kind: 'only', tags: [] }),
    ).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.languageUnsupported },
    });
    const many = Array.from(
      { length: RECIPE_LIMITS.languageValues + 1 },
      (_, index) => `x${index}`,
    );
    expect(
      resolveRecipeLanguagePlanFor(recipe, repeated, { kind: 'only', tags: many }),
    ).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.languageUnsupported },
    });
    expect(resolveRecipeLanguagePlanFor(recipe, repeated, undefined)).toMatchObject({
      ok: true,
      value: { mode: 'repeated', values: ['en', 'es'] },
    });
    expect(
      resolveRecipeLanguagePlanFor(recipe, { mode: 'full-feed' }, { kind: 'only', tags: ['en'] }),
    ).toEqual({ ok: true, value: { mode: 'full-feed', localFilter: ['en'] } });
    expect(
      resolveRecipeLanguagePlanFor(
        recipe,
        { mode: 'one', queryParam: 'language' },
        { kind: 'all' },
      ),
    ).toMatchObject({
      ok: false,
    });
  });
});

function steppedOperation(): RecipeOperationV2 {
  const recipe = parsedRecipe({
    schemaVersion: 2,
    id: 'paging-edges',
    name: 'Paging edges',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['chapters'],
    operations: {
      chapters: {
        response: 'json',
        steps: [
          { method: 'GET', url: 'https://api.example.com/lookup', params: {} },
          {
            method: 'GET',
            url: 'https://api.example.com/chapters?page={page}&limit={limit}',
            params: {
              page: { type: 'integer', min: 1, default: 1 },
              limit: { type: 'integer', min: 1, default: 20 },
            },
          },
        ],
        pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit' },
        items: 'json.data[]',
        map: { chapterId: 'id', title: 'title', index: 'index' },
      },
    },
  });
  const op = recipe.operations.chapters;
  if (op === undefined) throw new Error('missing chapters');
  return op;
}

const BINDING = { providerId: 'paging-edge', recipeDigest: 'b'.repeat(64) };

describe('stepped continuation validation branches', () => {
  it('rejects wrong version, malformed fields, step mismatch, digest and integrity failures', async () => {
    const op = steppedOperation();
    const digest = 'c'.repeat(32);
    const token = await encodeChapterContinuation({ mode: 'page', page: 2 }, BINDING, 'chapters', {
      stepIndex: 1,
      priorOutputsDigest: digest,
    });
    if (token === undefined) throw new Error('expected token');
    const parts = token.split(':');
    const expectInvalid = async (value: string) => {
      const result = await parseChapterContinuation(value, op, BINDING, 'chapters');
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected failure');
      expect(result.error.code).toBe(RECIPE_ERROR_CODES.continuationInvalid);
    };
    const withPart = (index: number, value: string) => {
      const next = [...parts];
      next[index] = value;
      return next.join(':');
    };
    await expectInvalid(withPart(0, 'rc3'));
    await expectInvalid(withPart(1, 'nothex'));
    await expectInvalid(withPart(6, 'nothex'));
    await expectInvalid(withPart(2, '01'));
    await expectInvalid(withPart(2, '0'));
    await expectInvalid(withPart(2, '99999999999999999999'));
    await expectInvalid(withPart(3, 'nothex'));
    await expectInvalid(withPart(1, 'd'.repeat(32)));
    await expectInvalid(withPart(6, parts[6] === '0' ? '1' : '0'));

    const body = `rc2:${parts[1]}:${parts[2]}:${parts[3]}:c:${parts[5]}`;
    const kindTampered = `${body}:${await canonicalTextHash(body, 32)}`;
    await expectInvalid(kindTampered);
  });

  it('rejects non-stepped tokens with bad version and malformed bound/check', async () => {
    const op = flaggedOperation({ mode: 'page', pageParam: 'page', limitParam: 'limit' });
    const valid = await encodeChapterContinuation({ mode: 'page', page: 2 }, BINDING, 'chapters');
    if (valid === undefined) throw new Error('expected token');
    const parts = valid.split(':');
    const expectInvalid = async (value: string) => {
      const result = await parseChapterContinuation(value, op, BINDING, 'chapters');
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected failure');
      expect(result.error.code).toBe(RECIPE_ERROR_CODES.continuationInvalid);
    };
    await expectInvalid(['rc3', ...parts.slice(1)].join(':'));
    await expectInvalid(['rc2', 'nothex', ...parts.slice(2)].join(':'));
    await expectInvalid([...parts.slice(0, -1), 'nothex'].join(':'));
  });
});

function flaggedOperation(pagination: JsonObject): RecipeOperationV2 {
  const recipe = parsedRecipe({
    schemaVersion: 2,
    id: 'paging-flat',
    name: 'Paging flat',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['chapters'],
    operations: {
      chapters: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/chapters?page={page}&limit={limit}',
          params: {
            page: { type: 'integer', min: 1, default: 1 },
            limit: { type: 'integer', min: 1, default: 20 },
          },
        },
        pagination,
        items: 'json.data[]',
        map: { chapterId: 'id', title: 'title', index: 'index' },
      },
    },
  });
  const op = recipe.operations.chapters;
  if (op === undefined) throw new Error('missing chapters');
  return op;
}

describe('path, domain, template and step-ref edges', () => {
  it('covers path length and bracket error branches', () => {
    expect(parseJsonPath('a'.repeat(RECIPE_LIMITS.templateLength + 1), false)).toMatchObject({
      ok: false,
      reason: 'too_long',
    });
    for (const expression of ['json[""]', 'json["abc', 'json["a"x]', 'json[1x]']) {
      expect(parseJsonPath(expression, true)).toMatchObject({ ok: false, reason: 'syntax' });
    }
  });

  it('validates domain label edges and non-string input', () => {
    expect(normalizeRecipeDomain('a..com')).toMatchObject({ ok: false });
    expect(normalizeRecipeDomain(`${'a'.repeat(64)}.com`)).toMatchObject({ ok: false });
    expect(normalizeRecipeDomain('-a.com')).toMatchObject({ ok: false });
    expect(normalizeRecipeDomain('a-.com')).toMatchObject({ ok: false });
    expect(normalizeRecipeDomain('')).toMatchObject({ ok: false });
    expect(normalizeRecipeDomain(`${'a'.repeat(254)}`)).toMatchObject({ ok: false });
    expect(normalizeRecipeDomain(5 as never)).toEqual({ ok: false, reason: 'must be a string' });
  });

  it('covers stray template braces, percent encoding and step references', () => {
    expect(parseTemplate('}a{b}')).toEqual({ ok: false, reason: 'stray }', at: 0 });
    expect(percentEncode('a b/é😀')).toBe('a%20b%2F%C3%A9%F0%9F%98%80');
    expect(parseRecipeStepRef('${step1.body.data[0].id}')).toEqual({
      ok: true,
      stepIndex: 1,
      path: 'data[0].id',
    });
    expect(parseRecipeStepRef('${step01.body.data}')).toMatchObject({ ok: false });
    expect(parseRecipeStepRef('${step1.body.}')).toMatchObject({ ok: false });
  });
});
