import type { AppResult } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { recipeDocumentDigest } from './canonical';
import {
  clearRecipeCatalogCache,
  createRecipeCatalogCache,
  normalizeFilterText,
} from './client-filter';
import {
  RECIPE_CLIENT_FILTER_DEFAULT_CACHE_TTL_MS,
  RECIPE_CLIENT_FILTER_MAX_CACHE_TTL_MS,
  RECIPE_LIMITS,
} from './constants';
import { runRecipeOperation } from './engine';
import { RECIPE_ERROR_CODES } from './errors';
import { validateRecipeRequestIntent } from './plan';
import { validateRecipeDocument } from './schema';
import { createStubRequest, singleResponse } from './__tests__/support';

type JsonObject = Record<string, unknown>;

function staticCatalogRecipe(overrides: JsonObject = {}): JsonObject {
  return {
    schemaVersion: 2,
    id: 'olympus-static',
    name: 'Olympus Static Fixture',
    version: '1.0.0',
    source: 'https://olympus.example',
    domains: ['api.olympus.example', 'cdn.olympus.example'],
    languages: ['es'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.olympus.example/api/series',
        },
        clientFilter: {
          fields: ['title', 'altTitles'],
          match: 'tokens',
          cacheTtlMs: RECIPE_CLIENT_FILTER_DEFAULT_CACHE_TTL_MS,
        },
        items: 'json.data.series[]',
        map: {
          mangaId: 'slug',
          title: 'name',
          altTitles: 'alternative_names[]',
          coverUrl: 'cover',
        },
        ...overrides,
      },
    },
  };
}

function catalogBody(
  series: readonly {
    readonly slug: string;
    readonly name: string;
    readonly alternative_names?: unknown;
    readonly description?: string;
    readonly cover?: string;
  }[],
): string {
  return JSON.stringify({ data: { series } });
}

const SAMPLE_CATALOG = catalogBody([
  {
    slug: 'cronica-heroe',
    name: 'Crónica del Héroe',
    alternative_names: ["Hero's Chronicle", 'El Regreso del Héroe'],
    description: 'Una historia de acción fantástica en español.',
    cover: 'https://cdn.olympus.example/cronica.jpg',
  },
  {
    slug: 'accion-total',
    name: 'Acción Total',
    alternative_names: ['Total Action'],
    description: 'Combate sin descanso.',
  },
  {
    slug: 'el-camino-accion',
    name: 'El Camino de la Acción',
    alternative_names: ['Path of Action'],
  },
  {
    slug: 'accion',
    name: 'Acción',
    alternative_names: ['Action'],
  },
  {
    slug: 'na-honjaman',
    name: 'Na Honjaman Level Up',
    alternative_names: ['Solo Leveling', 'I Alone Level Up'],
  },
  {
    slug: 'solo-ragnarok',
    name: 'Solo Leveling: Ragnarok',
    alternative_names: ['Ragnarok'],
  },
  {
    slug: 'solo-leveling',
    name: 'Solo Leveling',
    alternative_names: ['SL'],
  },
  {
    slug: 'great-leveling-solo',
    name: 'The Great Leveling of a Solo Hunter',
    alternative_names: [],
  },
  {
    slug: 're-zero',
    name: 'Re:Zero - Starting Life in Another World',
    alternative_names: [{ en: 'ReZero', ja: 'リゼロ' }],
  },
  {
    slug: 'omniscient-reader',
    name: 'Omniscient Reader',
    alternative_names: ['ORV', 'Lector Omnisciente'],
  },
  {
    slug: 'dragon-ball',
    name: 'ドラゴンボール',
    alternative_names: ['Dragon Ball'],
  },
]);

function expectErrorCode(result: AppResult<unknown>, code: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected failure');
  expect(result.error.code).toBe(code);
}

describe('recipe clientFilter schema validation', () => {
  it('accepts valid v2 clientFilter search recipes with static URL and omitted defaults', async () => {
    const full = staticCatalogRecipe();
    expect(validateRecipeDocument(full).ok).toBe(true);

    const minimal = staticCatalogRecipe({
      clientFilter: { fields: ['title'] },
      map: { mangaId: 'slug', title: 'name' },
    });
    const parsedMinimal = validateRecipeDocument(minimal);
    expect(parsedMinimal.ok).toBe(true);
    if (!parsedMinimal.ok) return;
    // Omitted optional `match` and `cacheTtlMs` must not mutate the canonical digest.
    expect(await recipeDocumentDigest(parsedMinimal.value)).toBe(
      await recipeDocumentDigest({
        ...minimal,
        operations: {
          search: {
            ...((minimal['operations'] as JsonObject)['search'] as JsonObject),
            request: {
              method: 'GET',
              url: 'https://api.olympus.example/api/series',
              params: {},
            },
          },
        },
      }),
    );

    const withDescription = staticCatalogRecipe({
      clientFilter: {
        fields: ['title', 'altTitles', 'description'],
        match: 'contains',
        cacheTtlMs: RECIPE_CLIENT_FILTER_MAX_CACHE_TTL_MS,
      },
      map: {
        mangaId: 'slug',
        title: 'name',
        altTitles: 'alternative_names[]',
        description: 'description',
      },
    });
    expect(validateRecipeDocument(withDescription).ok).toBe(true);

    const noCache = staticCatalogRecipe({
      clientFilter: { fields: ['title'], cacheTtlMs: 0 },
      map: { mangaId: 'slug', title: 'name' },
    });
    expect(validateRecipeDocument(noCache).ok).toBe(true);
  });

  it('rejects clientFilter on v1 documents and rejects v2 search fields on v1', () => {
    const v1WithFilter = {
      schemaVersion: 1,
      id: 'v1-filter',
      name: 'v1',
      version: '1.0.0',
      source: 'https://olympus.example',
      domains: ['api.olympus.example'],
      languages: ['es'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          request: { method: 'GET', url: 'https://api.olympus.example/api/series' },
          clientFilter: { fields: ['title'] },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    };
    expectErrorCode(validateRecipeDocument(v1WithFilter), RECIPE_ERROR_CODES.invalid);

    const v1WithAltTitles = {
      schemaVersion: 1,
      id: 'v1-alt',
      name: 'v1',
      version: '1.0.0',
      source: 'https://olympus.example',
      domains: ['api.olympus.example'],
      languages: ['es'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          request: { method: 'GET', url: 'https://api.olympus.example/api/series' },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title', altTitles: 'alts[]' },
        },
      },
    };
    expectErrorCode(validateRecipeDocument(v1WithAltTitles), RECIPE_ERROR_CODES.invalid);

    // v1 detail still allows description unchanged.
    const v1Detail = {
      schemaVersion: 1,
      id: 'v1-detail',
      name: 'v1',
      version: '1.0.0',
      source: 'https://olympus.example',
      domains: ['api.olympus.example'],
      languages: ['es'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['detail'],
      operations: {
        detail: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.olympus.example/manga/{mangaId}',
            params: { mangaId: { type: 'string' } },
          },
          items: 'json',
          map: { mangaId: 'id', title: 'title', description: 'desc' },
        },
      },
    };
    expect(validateRecipeDocument(v1Detail).ok).toBe(true);
  });

  it('rejects invalid clientFilter configurations', () => {
    const cases: Array<[string, JsonObject]> = [
      ['empty fields', staticCatalogRecipe({ clientFilter: { fields: [] } })],
      ['duplicate fields', staticCatalogRecipe({ clientFilter: { fields: ['title', 'title'] } })],
      ['unknown field', staticCatalogRecipe({ clientFilter: { fields: ['author'] } })],
      [
        'unknown match mode',
        staticCatalogRecipe({ clientFilter: { fields: ['title'], match: 'regex' } }),
      ],
      [
        'negative cacheTtlMs',
        staticCatalogRecipe({ clientFilter: { fields: ['title'], cacheTtlMs: -1 } }),
      ],
      [
        'cacheTtlMs above max',
        staticCatalogRecipe({
          clientFilter: {
            fields: ['title'],
            cacheTtlMs: RECIPE_CLIENT_FILTER_MAX_CACHE_TTL_MS + 1,
          },
        }),
      ],
      [
        'non-integer cacheTtlMs',
        staticCatalogRecipe({ clientFilter: { fields: ['title'], cacheTtlMs: 1000.5 } }),
      ],
      [
        'unknown property on clientFilter',
        staticCatalogRecipe({ clientFilter: { fields: ['title'], script: 'x' } }),
      ],
      [
        'altTitles in clientFilter.fields but omitted from map',
        staticCatalogRecipe({
          clientFilter: { fields: ['title', 'altTitles'] },
          map: { mangaId: 'slug', title: 'name' },
        }),
      ],
      [
        'description in clientFilter.fields but omitted from map',
        staticCatalogRecipe({
          clientFilter: { fields: ['title', 'description'] },
          map: { mangaId: 'slug', title: 'name' },
        }),
      ],
      [
        'combined with server pagination',
        staticCatalogRecipe({
          request: {
            method: 'GET',
            url: 'https://api.olympus.example/api/series?p={p}',
            params: { p: { type: 'integer', default: 1 } },
          },
          pagination: { mode: 'page', pageParam: 'p' },
        }),
      ],
      [
        'declaring local query param in request.params',
        staticCatalogRecipe({
          request: {
            method: 'GET',
            url: 'https://api.olympus.example/api/series?q={query}',
            params: { query: { type: 'string', required: false, default: '' } },
          },
        }),
      ],
      [
        'declaring local page param in request.params',
        staticCatalogRecipe({
          request: {
            method: 'GET',
            url: 'https://api.olympus.example/api/series?page={page}',
            params: { page: { type: 'integer', default: 1 } },
          },
        }),
      ],
      [
        'POST method with clientFilter',
        staticCatalogRecipe({
          request: {
            method: 'POST',
            url: 'https://api.olympus.example/api/series',
            body: { kind: 'json', fields: { mode: 'all' } },
          },
        }),
      ],
      [
        'multi-step with clientFilter',
        {
          ...staticCatalogRecipe(),
          operations: {
            search: {
              response: 'json',
              steps: [{ method: 'GET', url: 'https://api.olympus.example/api/series' }],
              clientFilter: { fields: ['title'] },
              items: 'json.data[]',
              map: { mangaId: 'slug', title: 'name' },
            },
          },
        },
      ],
    ];

    for (const [label, recipe] of cases) {
      const result = validateRecipeDocument(recipe);
      expect({ label, ok: result.ok, code: result.ok ? undefined : result.error.code }).toEqual({
        label,
        ok: false,
        code: RECIPE_ERROR_CODES.invalid,
      });
    }
  });

  it('rejects clientFilter on non-search operations', () => {
    const browse = {
      schemaVersion: 2,
      id: 'browse-filter',
      name: 'Browse Filter',
      version: '1.0.0',
      source: 'https://olympus.example',
      domains: ['api.olympus.example'],
      languages: ['es'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['browseLatest'],
      operations: {
        browseLatest: {
          response: 'json',
          request: { method: 'GET', url: 'https://api.olympus.example/api/series' },
          clientFilter: { fields: ['title'] },
          items: 'json.data[]',
          map: { mangaId: 'slug', title: 'name' },
        },
      },
    };
    const result = validateRecipeDocument(browse);
    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  });
});

describe('recipe clientFilter execution, matching, ranking, pagination & caching', () => {
  it('normalizes diacritics, case and punctuation while preserving kana dakuten', () => {
    expect(normalizeFilterText('¡Acción Total!')).toBe('accion total');
    expect(normalizeFilterText('Crónica del Héroe')).toBe('cronica del heroe');
    expect(normalizeFilterText('Re:Zero - Starting Life')).toBe('re zero starting life');
    expect(normalizeFilterText('ドラゴンボール')).toBe('ドラゴンボール');
    expect(normalizeFilterText('ドラゴンボール')).not.toBe(normalizeFilterText('トラコンホール'));
  });

  it('matches Spanish accents and ranks exact > prefix > substring title matches', async () => {
    const stub = createStubRequest(singleResponse(SAMPLE_CATALOG));
    const cache = createRecipeCatalogCache();

    const result = await runRecipeOperation(
      staticCatalogRecipe(),
      'search',
      { query: 'accion' },
      { request: stub.request, catalogCache: cache },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items.map((item) => item.title)).toEqual([
      'Acción',
      'Acción Total',
      'El Camino de la Acción',
    ]);
    expect(result.value.hasMore).toBe(false);
    // Exact same results when searching with accents and punctuation
    const accented = await runRecipeOperation(
      staticCatalogRecipe(),
      'search',
      { query: '  ¡Acción!  ' },
      { request: stub.request, catalogCache: cache },
    );
    expect(accented.ok).toBe(true);
    if (!accented.ok) return;
    expect(accented.value.items.map((item) => item.title)).toEqual([
      'Acción',
      'Acción Total',
      'El Camino de la Acción',
    ]);
    expect(stub.calls).toHaveLength(1);
  });

  it('supports token matching across title and altTitles with relevance ordering', async () => {
    const stub = createStubRequest(singleResponse(SAMPLE_CATALOG));
    const cache = createRecipeCatalogCache();

    const solo = await runRecipeOperation(
      staticCatalogRecipe(),
      'search',
      { query: 'solo leveling' },
      { request: stub.request, catalogCache: cache },
    );
    expect(solo.ok).toBe(true);
    if (!solo.ok) return;
    expect(solo.value.items.map((item) => item.providerMangaId)).toEqual([
      'solo-leveling', // Tier 0: exact title
      'solo-ragnarok', // Tier 1: prefix title
      'na-honjaman', // Tier 2: exact altTitle ("Solo Leveling")
      'great-leveling-solo', // Tier 5: all tokens in title
    ]);

    // Cross-field token match ("omniscient" in title + "orv" in altTitles)
    const crossField = await runRecipeOperation(
      staticCatalogRecipe(),
      'search',
      { query: 'omniscient orv' },
      { request: stub.request, catalogCache: cache },
    );
    expect(crossField.ok).toBe(true);
    if (!crossField.ok) return;
    expect(crossField.value.items.map((item) => item.providerMangaId)).toEqual([
      'omniscient-reader',
    ]);

    // Punctuation-insensitive match on "Re:Zero" and locale-object altTitle
    const rezero = await runRecipeOperation(
      staticCatalogRecipe(),
      'search',
      { query: 're zero' },
      { request: stub.request, catalogCache: cache },
    );
    expect(rezero.ok).toBe(true);
    if (!rezero.ok) return;
    expect(rezero.value.items.map((item) => item.providerMangaId)).toEqual(['re-zero']);

    // Punctuation-only query does NOT dump the entire catalog
    const punctuation = await runRecipeOperation(
      staticCatalogRecipe(),
      'search',
      { query: '!!!' },
      { request: stub.request, catalogCache: cache },
    );
    expect(punctuation.ok).toBe(true);
    if (!punctuation.ok) return;
    expect(punctuation.value.items).toEqual([]);

    // Standalone combining diacritic mark does NOT collapse to empty and dump the catalog
    const combiningMark = await runRecipeOperation(
      staticCatalogRecipe(),
      'search',
      { query: '\u0301' },
      { request: stub.request, catalogCache: cache },
    );
    expect(combiningMark.ok).toBe(true);
    if (!combiningMark.ok) return;
    expect(combiningMark.value).toEqual({ items: [], hasMore: false });

    // All 5 queries hit upstream only once!
    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0]?.url).toBe('https://api.olympus.example/api/series');
  });

  it('supports match: "contains" and optional description matching', async () => {
    const recipe = staticCatalogRecipe({
      clientFilter: { fields: ['title', 'altTitles', 'description'], match: 'contains' },
      map: {
        mangaId: 'slug',
        title: 'name',
        altTitles: 'alternative_names[]',
        description: 'description',
      },
    });
    const stub = createStubRequest(singleResponse(SAMPLE_CATALOG));
    const cache = createRecipeCatalogCache();

    // Scattered tokens do NOT match in `contains` mode
    const solo = await runRecipeOperation(
      recipe,
      'search',
      { query: 'solo leveling' },
      { request: stub.request, catalogCache: cache },
    );
    expect(solo.ok).toBe(true);
    if (!solo.ok) return;
    expect(solo.value.items.map((item) => item.providerMangaId)).toEqual([
      'solo-leveling',
      'solo-ragnarok',
      'na-honjaman',
    ]);

    // Matches inside mapped description
    const descMatch = await runRecipeOperation(
      recipe,
      'search',
      { query: 'combate sin descanso' },
      { request: stub.request, catalogCache: cache },
    );
    expect(descMatch.ok).toBe(true);
    if (!descMatch.ok) return;
    expect(descMatch.value.items).toEqual([
      {
        providerMangaId: 'accion-total',
        title: 'Acción Total',
        description: 'Combate sin descanso.',
      },
    ]);
    expect(stub.calls).toHaveLength(1);
  });

  it('applies local page, offset, limit and hasMore pagination over filtered and empty queries', async () => {
    const stub = createStubRequest(singleResponse(SAMPLE_CATALOG));
    const cache = createRecipeCatalogCache();
    const recipe = staticCatalogRecipe();

    const p1 = await runRecipeOperation(
      recipe,
      'search',
      { query: 'solo leveling', page: 1, limit: 2 },
      { request: stub.request, catalogCache: cache },
    );
    expect(p1.ok).toBe(true);
    if (!p1.ok) return;
    expect(p1.value.items.map((item) => item.providerMangaId)).toEqual([
      'solo-leveling',
      'solo-ragnarok',
    ]);
    expect(p1.value.hasMore).toBe(true);

    const p2 = await runRecipeOperation(
      recipe,
      'search',
      { query: 'solo leveling', page: 2, limit: 2 },
      { request: stub.request, catalogCache: cache },
    );
    expect(p2.ok).toBe(true);
    if (!p2.ok) return;
    expect(p2.value.items.map((item) => item.providerMangaId)).toEqual([
      'na-honjaman',
      'great-leveling-solo',
    ]);
    expect(p2.value.hasMore).toBe(false);

    // Explicit offset pagination
    const off = await runRecipeOperation(
      recipe,
      'search',
      { query: 'solo leveling', offset: 1, limit: 2 },
      { request: stub.request, catalogCache: cache },
    );
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(off.value.items.map((item) => item.providerMangaId)).toEqual([
      'solo-ragnarok',
      'na-honjaman',
    ]);
    expect(off.value.hasMore).toBe(true);

    // Offset past end returns empty with hasMore: false
    const pastEnd = await runRecipeOperation(
      recipe,
      'search',
      { query: 'solo leveling', offset: 10, limit: 2 },
      { request: stub.request, catalogCache: cache },
    );
    expect(pastEnd.ok).toBe(true);
    if (!pastEnd.ok) return;
    expect(pastEnd.value).toEqual({ items: [], hasMore: false });

    // Empty query returns catalog in original order, paginated
    const emptyPage = await runRecipeOperation(
      recipe,
      'search',
      { query: '   ', limit: 3 },
      { request: stub.request, catalogCache: cache },
    );
    expect(emptyPage.ok).toBe(true);
    if (!emptyPage.ok) return;
    expect(emptyPage.value.items.map((item) => item.providerMangaId)).toEqual([
      'cronica-heroe',
      'accion-total',
      'el-camino-accion',
    ]);
    expect(emptyPage.value.hasMore).toBe(true);
    expect(stub.calls).toHaveLength(1);
  });

  it('caches parsed catalog for TTL, re-fetches after expiry, and supports cacheTtlMs: 0', async () => {
    let clock = 1_000_000;
    let fetchCount = 0;
    const stub = createStubRequest(() => {
      fetchCount += 1;
      return {
        body: catalogBody([
          { slug: `m-${fetchCount}`, name: `Catalog Pass ${fetchCount}` },
          { slug: 'other', name: 'Unrelated' },
        ]),
      };
    });
    const cache = createRecipeCatalogCache();
    const recipe = staticCatalogRecipe({
      clientFilter: { fields: ['title'], cacheTtlMs: 60_000 },
      map: { mangaId: 'slug', title: 'name' },
    });

    const first = await runRecipeOperation(
      recipe,
      'search',
      { query: 'catalog' },
      { request: stub.request, now: () => clock, catalogCache: cache },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.items.map((i) => i.title)).toEqual(['Catalog Pass 1']);
    expect(fetchCount).toBe(1);

    // Still warm at +59,999ms: zero upstream fetch
    clock += 59_999;
    const warm = await runRecipeOperation(
      recipe,
      'search',
      { query: 'pass' },
      { request: stub.request, now: () => clock, catalogCache: cache },
    );
    expect(warm.ok).toBe(true);
    if (!warm.ok) return;
    expect(warm.value.items.map((i) => i.title)).toEqual(['Catalog Pass 1']);
    expect(fetchCount).toBe(1);

    // Expired at +60,000ms: re-fetches fresh catalog
    clock += 1;
    const expired = await runRecipeOperation(
      recipe,
      'search',
      { query: 'catalog' },
      { request: stub.request, now: () => clock, catalogCache: cache },
    );
    expect(expired.ok).toBe(true);
    if (!expired.ok) return;
    expect(expired.value.items.map((i) => i.title)).toEqual(['Catalog Pass 2']);
    expect(fetchCount).toBe(2);

    // cacheTtlMs: 0 never caches
    const uncached = staticCatalogRecipe({
      clientFilter: { fields: ['title'], cacheTtlMs: 0 },
      map: { mangaId: 'slug', title: 'name' },
    });
    await runRecipeOperation(
      uncached,
      'search',
      { query: 'catalog' },
      { request: stub.request, now: () => clock, catalogCache: cache },
    );
    await runRecipeOperation(
      uncached,
      'search',
      { query: 'catalog' },
      { request: stub.request, now: () => clock, catalogCache: cache },
    );
    expect(fetchCount).toBe(4);
  });

  it('bounds catalog cache by entry count and total items with LRU eviction', async () => {
    const cache = createRecipeCatalogCache({ maxEntries: 2, maxTotalItems: 4 });
    const makeRecipe = (id: string, path: string) => ({
      ...staticCatalogRecipe({
        request: { method: 'GET', url: `https://api.olympus.example${path}` },
        clientFilter: { fields: ['title'], cacheTtlMs: 60_000 },
        map: { mangaId: 'slug', title: 'name' },
      }),
      id,
    });
    const r1 = makeRecipe('p1', '/a');
    const r2 = makeRecipe('p2', '/b');
    const r3 = makeRecipe('p3', '/c');
    const body = catalogBody([
      { slug: '1', name: 'Alpha' },
      { slug: '2', name: 'Beta' },
    ]);
    const stub = createStubRequest(singleResponse(body));

    await runRecipeOperation(
      r1,
      'search',
      { query: 'alpha' },
      { request: stub.request, catalogCache: cache },
    );
    await runRecipeOperation(
      r2,
      'search',
      { query: 'alpha' },
      { request: stub.request, catalogCache: cache },
    );
    expect(cache.size()).toBe(2);
    // Touch r1 so r2 becomes LRU
    await runRecipeOperation(
      r1,
      'search',
      { query: 'beta' },
      { request: stub.request, catalogCache: cache },
    );
    expect(stub.calls).toHaveLength(2);
    // Inserting r3 evicts r2 (LRU), keeping r1 warm
    await runRecipeOperation(
      r3,
      'search',
      { query: 'alpha' },
      { request: stub.request, catalogCache: cache },
    );
    expect(cache.size()).toBe(2);
    expect(stub.calls).toHaveLength(3);
    // r1 is still cached
    await runRecipeOperation(
      r1,
      'search',
      { query: 'alpha' },
      { request: stub.request, catalogCache: cache },
    );
    expect(stub.calls).toHaveLength(3);
    // r2 was evicted, so it re-fetches
    await runRecipeOperation(
      r2,
      'search',
      { query: 'alpha' },
      { request: stub.request, catalogCache: cache },
    );
    expect(stub.calls).toHaveLength(4);
  });

  it('caches by default across direct runRecipeOperation calls and supports clearRecipeCatalogCache', async () => {
    clearRecipeCatalogCache();
    const stub = createStubRequest(singleResponse(SAMPLE_CATALOG));
    const recipe = staticCatalogRecipe();
    await runRecipeOperation(recipe, 'search', { query: 'accion' }, { request: stub.request });
    await runRecipeOperation(recipe, 'search', { query: 'solo' }, { request: stub.request });
    expect(stub.calls).toHaveLength(1);
    clearRecipeCatalogCache();
    await runRecipeOperation(recipe, 'search', { query: 'solo' }, { request: stub.request });
    expect(stub.calls).toHaveLength(2);
    clearRecipeCatalogCache();
  });

  it('supports HTML static catalog indexes and catalog sizes above the 250-item browse cap', async () => {
    const cards = Array.from(
      { length: 300 },
      (_, index) =>
        `<article class="series"><a data-id="s-${index}" href="/s-${index}">${index === 299 ? 'Flame Target' : `Series ${index}`}</a></article>`,
    ).join('');
    const htmlRecipe = {
      schemaVersion: 2,
      id: 'flame-html-static',
      name: 'Flame HTML Static',
      version: '1.0.0',
      source: 'https://flame.example',
      domains: ['flame.example'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'html',
          request: { method: 'GET', url: 'https://flame.example/series' },
          clientFilter: { fields: ['title'], cacheTtlMs: 300_000 },
          items: 'article.series',
          map: {
            mangaId: { selector: 'a', attr: 'data-id' },
            title: { selector: 'a', transform: 'trim' },
          },
        },
      },
    };
    const stub = createStubRequest(singleResponse(`<html><body>${cards}</body></html>`));
    const cache = createRecipeCatalogCache();
    const result = await runRecipeOperation(
      htmlRecipe,
      'search',
      { query: 'flame target' },
      { request: stub.request, catalogCache: cache },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      items: [{ providerMangaId: 's-299', title: 'Flame Target' }],
      hasMore: false,
    });
  });

  it('validates local search params and keeps server-side search recipes unchanged', async () => {
    const stub = createStubRequest(singleResponse(SAMPLE_CATALOG));
    const cache = createRecipeCatalogCache();
    const recipe = staticCatalogRecipe();

    expectErrorCode(
      await runRecipeOperation(
        recipe,
        'search',
        { query: 123 },
        { request: stub.request, catalogCache: cache },
      ),
      RECIPE_ERROR_CODES.paramsInvalid,
    );
    expectErrorCode(
      await runRecipeOperation(
        recipe,
        'search',
        { query: 'x'.repeat(RECIPE_LIMITS.clientFilterQueryLength + 1) },
        { request: stub.request, catalogCache: cache },
      ),
      RECIPE_ERROR_CODES.paramsInvalid,
    );
    expectErrorCode(
      await runRecipeOperation(
        recipe,
        'search',
        { limit: 0 },
        { request: stub.request, catalogCache: cache },
      ),
      RECIPE_ERROR_CODES.paramsInvalid,
    );
    expectErrorCode(
      await runRecipeOperation(
        recipe,
        'search',
        { offset: -1 },
        { request: stub.request, catalogCache: cache },
      ),
      RECIPE_ERROR_CODES.paramsInvalid,
    );
    expectErrorCode(
      await runRecipeOperation(
        recipe,
        'search',
        { unknownParam: '1' },
        { request: stub.request, catalogCache: cache },
      ),
      RECIPE_ERROR_CODES.paramsInvalid,
    );
    expect(stub.calls).toHaveLength(0);

    // Existing server-side search recipes without clientFilter continue hitting upstream per query
    const serverSearch = {
      schemaVersion: 2,
      id: 'server-search',
      name: 'Server Search',
      version: '1.0.0',
      source: 'https://olympus.example',
      domains: ['api.olympus.example'],
      languages: ['es'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.olympus.example/search?q={query}',
            params: { query: { type: 'string', required: false, default: '' } },
          },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    };
    const serverStub = createStubRequest(
      singleResponse(JSON.stringify({ data: [{ id: '1', title: 'One' }] })),
    );
    await runRecipeOperation(
      serverSearch,
      'search',
      { query: 'a' },
      { request: serverStub.request },
    );
    await runRecipeOperation(
      serverSearch,
      'search',
      { query: 'b' },
      { request: serverStub.request },
    );
    expect(serverStub.calls.map((c) => c.url)).toEqual([
      'https://api.olympus.example/search?q=a',
      'https://api.olympus.example/search?q=b',
    ]);
  });

  it('enforces fail-closed request intent grants for static-index search operations', () => {
    const parsed = validateRecipeDocument(staticCatalogRecipe());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(
      validateRecipeRequestIntent(parsed.value, 'search', {
        url: 'https://api.olympus.example/api/series',
        method: 'GET',
        timeoutMs: 15_000,
      }).ok,
    ).toBe(true);

    // Extra query parameter is denied
    expectErrorCode(
      validateRecipeRequestIntent(parsed.value, 'search', {
        url: 'https://api.olympus.example/api/series?q=solo',
        method: 'GET',
        timeoutMs: 15_000,
      }),
      RECIPE_ERROR_CODES.grantDenied,
    );

    // Wrong path, wrong host, undeclared header, and POST are denied
    expectErrorCode(
      validateRecipeRequestIntent(parsed.value, 'search', {
        url: 'https://api.olympus.example/api/other',
        method: 'GET',
        timeoutMs: 15_000,
      }),
      RECIPE_ERROR_CODES.grantDenied,
    );
    expectErrorCode(
      validateRecipeRequestIntent(parsed.value, 'search', {
        url: 'https://api.olympus.example/api/series',
        method: 'GET',
        headers: { accept: 'application/json' },
        timeoutMs: 15_000,
      }),
      RECIPE_ERROR_CODES.grantDenied,
    );
    expectErrorCode(
      validateRecipeRequestIntent(parsed.value, 'search', {
        url: 'https://api.olympus.example/api/series',
        method: 'POST',
        body: '{}',
        timeoutMs: 15_000,
      }),
      RECIPE_ERROR_CODES.grantDenied,
    );
  });
});
