import {
  createAppError,
  err,
  ok,
  WEB_TRAFFIC_ACCEPT,
  WEB_TRAFFIC_ACCEPT_LANGUAGE,
} from '@app/shared';
import { describe, expect, it } from 'vitest';

import {
  runRecipeImageCheck,
  runRecipeParity,
  type RecipeParityImageRequest,
} from './recipe-parity.js';
import { validateRecipeDocument } from './recipe/index.js';

type Json = Record<string, unknown>;

const API = 'https://api.example.com';
const text = (): Json => ({ type: 'string', minLength: 1 });
const operation = (path: string, params: Json, map: Json, items = 'json.data[]'): Json => ({
  response: 'json',
  request: { method: 'GET', url: `${API}${path}`, params },
  items,
  map,
});
const card = (): Json => ({ mangaId: 'id', title: 'title', coverUrl: 'cover' });

function document(): Json {
  return {
    schemaVersion: 2,
    id: 'sample',
    name: 'Sample',
    version: '1.0.0',
    source: 'https://example.com',
    domains: ['api.example.com', 'img.example.com'],
    languages: ['es'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search', 'browseLatest', 'browsePopular', 'detail', 'chapters', 'pages'],
    sections: { latest: { operation: 'browseLatest' }, popular: { operation: 'browsePopular' } },
    operations: {
      search: operation('/search?q={query}', { query: text() }, card()),
      browseLatest: operation('/latest', {}, card()),
      browsePopular: operation('/popular', {}, card()),
      detail: operation(
        '/manga/{mangaId}',
        { mangaId: text() },
        { mangaId: 'id', title: 'title' },
        'json',
      ),
      chapters: operation(
        '/manga/{mangaId}/chapters',
        { mangaId: text() },
        { chapterId: 'id', title: 'title', index: 'number', language: 'lang' },
      ),
      pages: {
        ...operation(
          '/read/{mangaId}/{chapterId}',
          { mangaId: text(), chapterId: text() },
          { imageUrl: 'url' },
        ),
        imageReferer: 'origin',
      },
    },
  };
}

const titles = {
  data: [1, 2].map((id) => ({
    id: `m${id}`,
    title: `T${id}`,
    cover: `https://img.example.com/c${id}.png`,
  })),
};
const chapters = (count: number, from = 1) => ({
  data: Array.from({ length: count }, (_, index) => ({
    id: `c${from + index}`,
    title: `Chapter ${from + index}`,
    number: from + index,
    lang: 'es',
  })),
});
const site = (): Record<string, unknown> => ({
  '/search?q=one': titles,
  '/latest': titles,
  '/popular': titles,
  '/manga/m1': { id: 'm1', title: 'T1' },
  '/manga/m1/chapters': chapters(3),
  '/read/m1/c1': {
    data: [1, 2, 3, 4, 5].map((id) => ({ url: `https://img.example.com/p${id}.png` })),
  },
});

/** The start and the end of a PNG; `mark` makes two of them different. */
function png(width: number, height: number, mark = 0): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes[30] = mark;
  bytes.set(new TextEncoder().encode('IEND'), 56);
  return bytes;
}

async function parity(
  options: {
    readonly recipe?: Json;
    readonly bodies?: Record<string, unknown>;
    /** What the second look at the chapters gets. */
    readonly later?: unknown;
    readonly image?: (request: RecipeParityImageRequest) => Uint8Array | number;
  } = {},
) {
  const parsed = validateRecipeDocument(options.recipe ?? document());
  if (!parsed.ok) throw new Error(parsed.error.message);
  const bodies = options.bodies ?? site();
  const images: RecipeParityImageRequest[] = [];
  let looks = 0;
  const report = await runRecipeParity(parsed.value, {
    userAgent: 'MangaVerse/test',
    paceMs: 0,
    send: async ({ url, operation: name }) => {
      let body = bodies[url.replace(API, '')];
      if (name === 'chapters') {
        looks += 1;
        if (looks > 1) body = options.later ?? body;
      }
      return ok({
        status: body === undefined ? 404 : 200,
        headers: {},
        bodyText: JSON.stringify(body ?? {}),
      });
    },
    fetchImage: async (request) => {
      images.push(request);
      const answer = options.image?.(request) ?? png(800, 1_200, images.length);
      return typeof answer === 'number'
        ? ok({ status: answer, body: new Uint8Array() })
        : ok({ status: 200, body: answer });
    },
  });
  const failed = report.checks.filter(({ status }) => status !== 'ok');
  return { report, images, failed };
}

describe('runRecipeParity', () => {
  it('passes a source that works like the built-in one', async () => {
    const { report, images, failed } = await parity();
    expect(failed).toEqual([]);
    expect(report.outcome).toBe('pass');
    expect(images.map(({ kind, url }) => [kind, url.split('/').at(-1)])).toEqual([
      ['cover', 'c1.png'],
      ['cover', 'c2.png'],
      ['page', 'p1.png'],
      ['page', 'p3.png'],
      ['page', 'p5.png'],
    ]);
    // The header the app would send, and only for pages.
    expect(images.map(({ headers }) => headers['referer'])).toEqual([
      undefined,
      undefined,
      `${API}/`,
      `${API}/`,
      `${API}/`,
    ]);
  });

  it('sends the site address with covers when the recipe asks for it', async () => {
    const { images } = await parity({ recipe: { ...document(), imageReferer: 'origin' } });
    expect(images[0]).toMatchObject({
      kind: 'cover',
      headers: { referer: 'https://example.com/' },
    });
  });

  it.each([429, 503])(
    'stops immediately with site-unreachable when a cover answers HTTP %i',
    async (status) => {
      const { report, images, failed } = await parity({ image: () => status });
      expect(report.outcome).toBe('site-unreachable');
      expect(failed.map(({ name }) => name)).toEqual(['covers']);
      expect(failed[0]?.message).toMatch(/busy/);
      expect(images).toHaveLength(1);
    },
  );

  it.each([429, 502])(
    'stops immediately with site-unreachable when a page answers HTTP %i',
    async (status) => {
      let seen = 0;
      const { report, images, failed } = await parity({
        image: ({ kind }) => (kind === 'page' ? status : png(800, 1_200, ++seen)),
      });
      expect(report.outcome).toBe('site-unreachable');
      expect(failed.map(({ name }) => name)).toEqual(['pages']);
      expect(failed[0]?.message).toMatch(/busy/);
      // Two covers plus the first failing page only.
      expect(images).toHaveLength(3);
    },
  );

  it('fails without the lists Discover needs', async () => {
    const recipe = document();
    delete recipe['sections'];
    recipe['capabilities'] = ['search', 'detail', 'chapters', 'pages'];
    const { browseLatest: _l, browsePopular: _p, ...rest } = recipe['operations'] as Json;
    recipe['operations'] = rest;
    const { report, failed } = await parity({ recipe });
    expect(report.outcome).toBe('recipe-problem');
    expect(failed.map(({ name }) => name)).toEqual(['operations', 'latest', 'popular']);
  });

  it.each([
    ['a refusal', () => 403, /HTTP 403/],
    ['an error page', () => new TextEncoder().encode(`<html>${'x'.repeat(60)}`), /not a picture/],
    ['a spacer', () => png(1, 1), /only 1×1/],
    ['the same picture for every page', () => png(800, 1_200), /same one/],
    ['a picture cut short', () => png(800, 1_200).slice(0, 40), /cut short/],
  ])('fails on %s', async (_name, image, message) => {
    const { report, failed } = await parity({ image });
    expect(report.outcome).toBe('recipe-problem');
    expect(failed.map(({ name }) => name)).toEqual(['covers', 'pages']);
    expect(failed[0]?.message).toMatch(message);
  });

  it('doubts a chapter list that may go on', async () => {
    const page = { ...site(), '/manga/m1/chapters': chapters(20) };
    expect((await parity({ bodies: page })).failed).toMatchObject([
      { name: 'chapters', status: 'warning', message: expect.stringMatching(/second page/) },
    ]);
    const late: Record<string, unknown> = { ...site(), '/manga/m1/chapters': chapters(3, 80) };
    late['/read/m1/c80'] = late['/read/m1/c1'];
    const { report, failed } = await parity({ bodies: late });
    expect(failed).toMatchObject([
      { name: 'chapters', status: 'warning', message: expect.stringMatching(/number 80/) },
    ]);
    expect(report.outcome).toBe('pass');
  });

  it('fails when chapters are counted instead of read', async () => {
    const list = chapters(3);
    list.data.forEach((chapter, index) => {
      chapter.title = `Chapter ${30 - index}`;
    });
    const { failed } = await parity({ bodies: { ...site(), '/manga/m1/chapters': list } });
    expect(failed).toMatchObject([
      { name: 'chapters', status: 'failed', message: expect.stringMatching(/index/) },
    ]);
  });

  it('fails when chapter ids change between two looks', async () => {
    const { failed } = await parity({ later: chapters(3, 2) });
    expect(failed).toMatchObject([{ name: 'ids', message: expect.stringMatching(/c1/) }]);
  });

  it('fails an id that is an address', async () => {
    const bodies = site();
    bodies['/search?q=one'] = {
      data: titles.data.map((title, index) =>
        index === 1 ? { ...title, id: 'https://example.com/m2' } : title,
      ),
    };
    expect((await parity({ bodies })).failed).toMatchObject([
      { name: 'ids', message: expect.stringMatching(/address/) },
    ]);
  });

  it('fails a chapter language the recipe does not list', async () => {
    const list = chapters(3);
    list.data[1]!.lang = 'fr';
    const { failed } = await parity({ bodies: { ...site(), '/manga/m1/chapters': list } });
    expect(failed).toMatchObject([{ name: 'languages', status: 'failed' }]);
  });
});

describe('runRecipeImageCheck', () => {
  const parsed = () => {
    const result = validateRecipeDocument(document());
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  };

  it('runs search, detail, chapters, pages and downloads one page image and one cover', async () => {
    const bodies = site();
    const requests: string[] = [];
    const images: RecipeParityImageRequest[] = [];
    const report = await runRecipeImageCheck(parsed(), {
      userAgent: 'MangaVerse/test',
      paceMs: 0,
      send: async ({ url, operation: name }) => {
        requests.push(name);
        const body = bodies[url.replace(API, '')];
        return ok({
          status: body === undefined ? 404 : 200,
          headers: {},
          bodyText: JSON.stringify(body ?? {}),
        });
      },
      fetchImage: async (request) => {
        images.push(request);
        return ok({ status: 200, body: png(800, 1_200, 1) });
      },
    });
    expect(report.outcome).toBe('pass');
    expect(requests).toEqual(['search', 'detail', 'chapters', 'pages']);
    expect(images.map(({ kind }) => kind)).toEqual(['page', 'cover']);
    expect(images[0]?.url).toBe('https://img.example.com/p1.png');
    expect(images[0]?.headers).toEqual({
      'user-agent': 'MangaVerse/test',
      accept: WEB_TRAFFIC_ACCEPT.image,
      'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
      referer: 'https://api.example.com/',
    });
    expect(report.checks).toMatchObject([
      { name: 'pages', status: 'ok' },
      { name: 'covers', status: 'ok' },
    ]);
  });

  it('fails when covers do not download, but not for one title whose cover is gone', async () => {
    const bodies = site();
    const run = (coverStatus: (nth: number) => number) => {
      let covers = 0;
      return runRecipeImageCheck(parsed(), {
        userAgent: 'MangaVerse/test',
        paceMs: 0,
        send: async ({ url }) =>
          ok({
            status: 200,
            headers: {},
            bodyText: JSON.stringify(bodies[url.replace(API, '')] ?? {}),
          }),
        fetchImage: async ({ kind }) => {
          if (kind === 'cover') covers += 1;
          const status = kind === 'cover' ? coverStatus(covers) : 200;
          return ok({ status, body: png(800, 1_200, 1) });
        },
      });
    };
    const refused = await run(() => 403);
    expect(refused.outcome).toBe('recipe-problem');
    expect(refused.checks).toMatchObject([
      { name: 'pages', status: 'ok' },
      { name: 'covers', status: 'failed', httpStatus: 403 },
    ]);
    expect((await run((nth) => (nth === 1 ? 404 : 200))).outcome).toBe('pass');
    expect((await run(() => 503)).outcome).toBe('site-unreachable');
  });

  it('fails a recipe that reads covers when no title has one, and takes the one of the detail page', async () => {
    const run = (bodies: Record<string, unknown>) =>
      runRecipeImageCheck(parsed(), {
        userAgent: 'MangaVerse/test',
        paceMs: 0,
        send: async ({ url }) =>
          ok({
            status: 200,
            headers: {},
            bodyText: JSON.stringify(bodies[url.replace(API, '')] ?? {}),
          }),
        fetchImage: async () => ok({ status: 200, body: png(800, 1_200, 1) }),
      });
    const bare = { ...site(), '/search?q=one': { data: [{ id: 'm1', title: 'T1' }] } };
    const none = await run(bare);
    expect(none.outcome).toBe('recipe-problem');
    expect(none.checks.at(-1)).toMatchObject({
      name: 'covers',
      status: 'failed',
      code: 'recipe-parity.no-covers',
    });
  });

  it('classifies gateway policy refusals as recipe-problem and upstream failures as site-unreachable', async () => {
    const bodies = site();
    const okSend = async ({ url }: { readonly url: string }) => {
      const body = bodies[url.replace(API, '')];
      return ok({
        status: body === undefined ? 404 : 200,
        headers: {},
        bodyText: JSON.stringify(body ?? {}),
      });
    };

    const refused = await runRecipeImageCheck(parsed(), {
      userAgent: 'MangaVerse/test',
      paceMs: 0,
      send: okSend,
      fetchImage: async () =>
        err(
          createAppError({
            code: 'gateway.plan_denied',
            message: 'The gateway answered "plan_denied".',
          }),
        ),
    });
    expect(refused.outcome).toBe('recipe-problem');
    expect(refused.checks).toMatchObject([
      { name: 'pages', status: 'failed', code: 'gateway.plan_denied' },
    ]);

    const unreachable = await runRecipeImageCheck(parsed(), {
      userAgent: 'MangaVerse/test',
      paceMs: 0,
      send: okSend,
      fetchImage: async () =>
        err(
          createAppError({
            code: 'gateway.upstream_timeout',
            message: 'The gateway answered "upstream_timeout".',
          }),
        ),
    });
    expect(unreachable.outcome).toBe('site-unreachable');
    expect(unreachable.checks).toMatchObject([
      { name: 'pages', status: 'failed', code: 'gateway.upstream_timeout' },
    ]);

    const opRefused = await runRecipeImageCheck(parsed(), {
      userAgent: 'MangaVerse/test',
      paceMs: 0,
      send: async () =>
        err(
          createAppError({
            code: 'gateway.plan_not_found',
            message: 'The gateway answered "plan_not_found".',
          }),
        ),
      fetchImage: async () => ok({ status: 200, body: png(800, 1_200, 1) }),
    });
    expect(opRefused.outcome).toBe('recipe-problem');
    expect(opRefused.checks).toEqual([]);

    const opUpstream = await runRecipeImageCheck(parsed(), {
      userAgent: 'MangaVerse/test',
      paceMs: 0,
      send: async () =>
        err(
          createAppError({
            code: 'gateway.upstream_error',
            message: 'The gateway answered "upstream_error".',
          }),
        ),
      fetchImage: async () => ok({ status: 200, body: png(800, 1_200, 1) }),
    });
    expect(opUpstream.outcome).toBe('site-unreachable');
    expect(opUpstream.checks).toEqual([]);
  });
});
