import {
  createAppError,
  err,
  ok,
  WEB_TRAFFIC_ACCEPT,
  WEB_TRAFFIC_ACCEPT_LANGUAGE,
} from '@app/shared';
import { describe, expect, it } from 'vitest';

import {
  RECIPE_TEST_PACE_MS,
  runRecipeTest,
  type RecipeTestOptions,
  type RecipeTestOutgoingRequest,
  type RecipeTestReport,
} from './recipe-test.js';
import { validateRecipeDocument, type RecipeOperationName } from './recipe/index.js';

type Json = Record<string, unknown>;

const get = (path: string, params: Json): Json => ({
  method: 'GET',
  url: `https://api.example.com${path}`,
  params,
});
const text = (): Json => ({ type: 'string', minLength: 1 });

function document(): Json {
  return {
    schemaVersion: 2,
    id: 'sample',
    name: 'Sample',
    version: '1.0.0',
    source: 'https://example.com/home?ref=1',
    domains: ['api.example.com', 'img.example.com'],
    languages: ['es'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search', 'detail', 'chapters', 'pages'],
    operations: {
      search: {
        response: 'json',
        request: get('/search?q={query}', { query: text() }),
        items: 'json.data[]',
        map: { mangaId: { path: 'id' }, title: { path: 'title' }, coverUrl: 'cover' },
      },
      detail: {
        response: 'json',
        request: get('/manga/{mangaId}', { mangaId: text() }),
        items: 'json',
        map: { mangaId: 'id', title: 'title', description: 'about' },
      },
      chapters: {
        response: 'json',
        request: get('/manga/{mangaId}/chapters', { mangaId: text() }),
        items: 'json.data[]',
        map: { chapterId: 'id', title: 'title', index: 'number' },
      },
      pages: {
        response: 'json',
        request: get('/read/{mangaId}/{chapterId}', { mangaId: text(), chapterId: text() }),
        items: 'json.data[]',
        map: { imageUrl: 'url' },
      },
    },
  };
}

function operation(recipe: Json, name: string): Json {
  return (recipe['operations'] as Json)[name] as Json;
}

const cover = 'https://img.example.com/c.jpg';

function site(): Record<string, unknown> {
  return {
    '/search?q=one': {
      data: [
        { id: 'm1', title: 'First', cover },
        { id: 'm2', title: 'Second', cover },
      ],
    },
    '/manga/m1': { id: 'm1', title: 'First', about: 'Text' },
    '/manga/m1/chapters': {
      data: [
        { id: 'c2', title: 'Two', number: 2 },
        { id: 'c1', title: 'One', number: 1 },
      ],
    },
    '/read/m1/c1': { data: [{ url: 'https://img.example.com/1.jpg' }] },
  };
}

interface Run {
  readonly report: RecipeTestReport;
  readonly sent: readonly RecipeTestOutgoingRequest[];
}

async function run(
  recipe: Json,
  bodies: Record<string, unknown>,
  options: Partial<RecipeTestOptions> = {},
): Promise<Run> {
  const parsed = validateRecipeDocument(recipe);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const sent: RecipeTestOutgoingRequest[] = [];
  const report = await runRecipeTest(parsed.value, {
    userAgent: 'MangaVerse/test',
    paceMs: 0,
    send: async (request) => {
      sent.push(request);
      const body = bodies[request.url.replace('https://api.example.com', '')];
      return ok({
        status: body === undefined ? 404 : 200,
        headers: {},
        bodyText: JSON.stringify(body ?? {}),
      });
    },
    ...options,
  });
  return { report, sent };
}

function problems(report: RecipeTestReport, name: RecipeOperationName) {
  return report.operations.find((entry) => entry.operation === name)?.problems ?? [];
}

describe('runRecipeTest', () => {
  it('feeds each real result to the next step and passes', async () => {
    const { report, sent } = await run(document(), site());

    expect(report.outcome).toBe('pass');
    expect(sent.map((request) => request.url.replace('https://api.example.com', ''))).toEqual([
      '/search?q=one',
      '/manga/m1',
      '/manga/m1/chapters',
      '/read/m1/c1',
    ]);
    expect(report.operations.map((entry) => [entry.operation, entry.count])).toEqual([
      ['search', 2],
      ['detail', 1],
      ['chapters', 2],
      ['pages', 1],
    ]);
    expect(report.operations.flatMap((entry) => entry.problems)).toEqual([]);
  });

  it('runs only the steps one operation needs', async () => {
    const pages = await run(document(), site(), { operation: 'pages' });
    expect(pages.report.operations.map((entry) => entry.operation)).toEqual([
      'search',
      'chapters',
      'pages',
    ]);

    const missing = await run(document(), site(), { operation: 'browseLatest' });
    expect(missing.report.outcome).toBe('recipe-problem');
    expect(missing.sent).toEqual([]);
  });

  it('names every missing required field, not only the first', async () => {
    const bodies = site();
    bodies['/search?q=one'] = { data: [{ name: 'First' }] };
    const { report, sent } = await run(document(), bodies);

    expect(problems(report, 'search').map((problem) => problem.field)).toEqual([
      'mangaId',
      'title',
    ]);
    expect(report.outcome).toBe('recipe-problem');
    expect(report.skipped).toEqual(['detail', 'chapters', 'pages']);
    // Finding the second field re-reads the saved body.
    expect(sent).toHaveLength(1);
  });

  it('fails a declared field no result has, and only warns when some have it', async () => {
    const some = site();
    some['/search?q=one'] = {
      data: [
        { id: 'm1', title: 'First', cover },
        { id: 'm2', title: 'Second' },
      ],
    };
    const partial = await run(document(), some);
    expect(partial.report.outcome).toBe('pass');
    expect(problems(partial.report, 'search')).toMatchObject([
      { severity: 'warning', field: 'coverUrl', message: 'coverUrl is missing in 1 of 2 results.' },
    ]);

    const recipe = document();
    (operation(recipe, 'search')['map'] as Json)['coverUrl'] = 'image';
    const none = await run(recipe, site());
    expect(none.report.outcome).toBe('recipe-problem');
    expect(problems(none.report, 'search')).toMatchObject([
      { severity: 'error', field: 'coverUrl' },
    ]);
  });

  it('reports a chapter number the engine replaced with its position', async () => {
    const recipe = document();
    (operation(recipe, 'chapters')['map'] as Json)['index'] = {
      path: 'position',
      transform: 'number',
    };
    const { report } = await run(recipe, site());

    expect(problems(report, 'chapters')).toMatchObject([
      { severity: 'error', field: 'index', message: 'index is missing in 2 of 2 results.' },
    ]);
  });

  it('fails an empty result list and stops', async () => {
    const { report } = await run(document(), { ...site(), '/search?q=one': { data: [] } });
    expect(report.outcome).toBe('recipe-problem');
    expect(problems(report, 'search')).toMatchObject([{ field: 'items' }]);
    expect(report.skipped).toEqual(['detail', 'chapters', 'pages']);
  });

  it('separates a wrong URL from a site that refuses or fails', async () => {
    const answer = async (status: number): Promise<string> => {
      const { report } = await run(
        document(),
        {},
        {
          send: async () => ok({ status, headers: {}, bodyText: '' }),
        },
      );
      return report.outcome;
    };
    expect(await answer(404)).toBe('recipe-problem');
    expect(await answer(403)).toBe('site-unreachable');
    expect(await answer(500)).toBe('site-unreachable');

    const failing = async (code: string): Promise<string> => {
      const { report } = await run(
        document(),
        {},
        {
          send: async () => err(createAppError({ code, message: 'No.' })),
        },
      );
      return report.outcome;
    };
    expect(await failing('network.dns-failed')).toBe('site-unreachable');
    expect(await failing('network.blocked-address')).toBe('recipe-problem');
  });

  it('reports a chapter list that stopped half way', async () => {
    const recipe = document();
    Object.assign(operation(recipe, 'chapters'), {
      request: get('/manga/{mangaId}/chapters?page={page}&limit={limit}', {
        mangaId: text(),
        page: { type: 'integer', default: 1 },
        limit: { type: 'integer', default: 1 },
      }),
      pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit' },
    });
    const bodies = site();
    bodies['/manga/m1/chapters?page=1&limit=1'] = { data: [{ id: 'c1', title: 'A', number: 1 }] };
    const { report } = await run(recipe, bodies);

    expect(report.operations.find((entry) => entry.operation === 'chapters')).toMatchObject({
      ok: false,
      count: 1,
    });
    expect(report.outcome).toBe('recipe-problem');
  });

  it('starts at most one request per window, redirect hops included', async () => {
    let clock = 0;
    const starts: number[] = [];
    const bodies = site();
    await run(document(), bodies, {
      paceMs: RECIPE_TEST_PACE_MS,
      now: () => clock,
      sleep: async (delayMs) => {
        clock += delayMs;
      },
      send: async (request, waitForTurn) => {
        starts.push(clock);
        await waitForTurn();
        starts.push(clock);
        const body = bodies[request.url.replace('https://api.example.com', '')];
        return ok({ status: 200, headers: {}, bodyText: JSON.stringify(body) });
      },
    });

    expect(starts).toHaveLength(8);
    for (let index = 1; index < starts.length; index += 1) {
      expect(starts[index]! - starts[index - 1]!).toBeGreaterThanOrEqual(RECIPE_TEST_PACE_MS);
    }
  });

  it('waits out Retry-After once, and gives up on a long one', async () => {
    const attempt = async (retryAfter: string) => {
      let clock = 0;
      const starts: number[] = [];
      const { report } = await run(
        document(),
        {},
        {
          operation: 'search',
          paceMs: RECIPE_TEST_PACE_MS,
          now: () => clock,
          sleep: async (delayMs) => {
            clock += delayMs;
          },
          send: async () => {
            starts.push(clock);
            return starts.length === 1
              ? ok({ status: 429, headers: { 'retry-after': retryAfter }, bodyText: '' })
              : ok({
                  status: 200,
                  headers: {},
                  bodyText: JSON.stringify(site()['/search?q=one']),
                });
          },
        },
      );
      return { outcome: report.outcome, starts };
    };

    expect(await attempt('30')).toEqual({ outcome: 'pass', starts: [0, 30_000] });
    expect(await attempt('3600')).toEqual({ outcome: 'site-unreachable', starts: [0] });
  });

  it('sends the headers the desktop app adds and picks a language when one is needed', async () => {
    const recipe = document();
    const search = operation(recipe, 'search');
    search['language'] = { mode: 'one', queryParam: 'lang' };
    Object.assign(search['request'] as Json, {
      headers: { Accept: 'application/json' },
      contextHeaders: ['referer', 'origin'],
    });
    const { sent } = await run(
      recipe,
      {
        '/search?q=one&lang=es': site()['/search?q=one'],
      },
      { operation: 'search' },
    );

    expect(sent[0]).toMatchObject({
      url: 'https://api.example.com/search?q=one&lang=es',
      headers: {
        accept: 'application/json',
        'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
        origin: 'https://api.example.com',
        referer: 'https://example.com/home',
        'user-agent': 'MangaVerse/test',
      },
    });
  });

  it('defaults to standard JSON and HTML Accept plus Accept-Language headers when a recipe omits them', async () => {
    const recipe = document();
    const { sent } = await run(recipe, site(), { operation: 'search' });
    expect(sent[0]?.headers).toEqual({
      'user-agent': 'MangaVerse/test',
      accept: WEB_TRAFFIC_ACCEPT.json,
      'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
    });
  });

  it('passes --query to a clientFilter static-index search recipe and verifies filtered subset with zero extra requests', async () => {
    const recipe = document();
    (recipe['operations'] as Json)['search'] = {
      response: 'json',
      request: { method: 'GET', url: 'https://api.example.com/series' },
      clientFilter: { fields: ['title', 'altTitles'], match: 'tokens', cacheTtlMs: 300_000 },
      items: 'json.data[]',
      map: {
        mangaId: 'id',
        title: 'title',
        altTitles: 'alts[]',
        coverUrl: 'cover',
      },
    };
    const bodies = {
      ...site(),
      '/series': {
        data: [
          { id: 'm1', title: 'Crónica de Acción', alts: ['Action Chronicle'], cover },
          { id: 'm2', title: 'Solo Leveling', alts: ['Na Honjaman Level Up'], cover },
          { id: 'm3', title: 'Tower of God', alts: ['Sinui Tap'], cover },
        ],
      },
    };

    const { report, sent } = await run(recipe, bodies, { query: 'accion' });
    expect(report.outcome).toBe('pass');
    expect(sent.map((r) => r.url.replace('https://api.example.com', ''))).toEqual([
      '/series',
      '/manga/m1',
      '/manga/m1/chapters',
      '/read/m1/c1',
    ]);
    const searchReport = report.operations.find((entry) => entry.operation === 'search');
    expect(searchReport?.count).toBe(1);
    expect(searchReport?.results).toEqual([
      { providerMangaId: 'm1', title: 'Crónica de Acción', coverUrl: cover },
    ]);
    expect(searchReport?.problems).toEqual([]);

    // Warns when a query matches every title in a multi-item catalog
    const allMatch = await run(
      recipe,
      {
        '/series': {
          data: [
            { id: 'm1', title: 'One Piece', cover },
            { id: 'm2', title: 'One Punch Man', cover },
          ],
        },
      },
      { operation: 'search', query: 'one' },
    );
    expect(allMatch.report.outcome).toBe('pass');
    expect(allMatch.sent).toHaveLength(1);
    expect(problems(allMatch.report, 'search')).toMatchObject([
      { severity: 'warning', field: 'clientFilter' },
    ]);
  });
});
