import { describe, expect, it } from 'vitest';

import { runRecipeOperationPage } from './engine.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import { createRecipeRpcJobMessage, parseRecipeRpcMessage } from './rpc.js';
import { createStubRequest } from './__tests__/support.js';
import type { RecipeChapterFeed } from './paging.js';

type JsonObject = Record<string, unknown>;

function pageRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'page-feed-fixture',
    name: 'Page feed fixture',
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
          url: 'https://api.example.com/feed?page={page}&limit={limit}',
          params: {
            page: { type: 'integer', min: 1, default: 1 },
            limit: { type: 'integer', min: 1, max: 100, default: 2 },
          },
        },
        pagination: {
          mode: 'page',
          pageParam: 'page',
          limitParam: 'limit',
          totalPath: 'json.total',
        },
        items: 'json.data[]',
        map: {
          chapterId: 'id',
          releaseId: 'releaseId',
          language: 'language',
          title: 'title',
          index: 'index',
        },
      },
    },
  };
}

function cursorRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'cursor-feed-fixture',
    name: 'Cursor feed fixture',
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
          url: 'https://api.example.com/feed?cursor={cursor}',
          params: { cursor: { type: 'string', required: false, default: '' } },
        },
        pagination: { mode: 'cursor', cursorParam: 'cursor', nextPagePath: 'json.next' },
        items: 'json.data[]',
        map: {
          chapterId: 'id',
          releaseId: 'releaseId',
          title: 'title',
          index: 'index',
        },
      },
    },
  };
}

function entry(id: string, index: number): JsonObject {
  return { id, releaseId: id, language: 'en', title: `Chapter ${id}`, index };
}

function pageBody(total: number, entries: readonly JsonObject[]): string {
  return JSON.stringify({ total, data: entries });
}

function pagesHandler(_pageSize = 2, total = 5) {
  return (url: string) => {
    const parsed = new URL(url);
    const page = Number(parsed.searchParams.get('page') ?? '1');
    let entries: JsonObject[];
    if (page === 1) entries = [entry('r1', 1), entry('r2', 2)];
    else if (page === 2) entries = [entry('r2', 2), entry('r3', 3)];
    else if (page <= total)
      entries = [entry(`r${2 * page - 2}`, page), entry(`r${2 * page - 1}`, page)];
    else entries = [];
    return { body: pageBody(total, entries) };
  };
}

async function feed(
  recipe: JsonObject,
  params: Readonly<Record<string, unknown>>,
  handler: (url: string) => { body: string; status?: number } | undefined,
): Promise<RecipeChapterFeed> {
  const stub = createStubRequest(handler);
  const result = await runRecipeOperationPage(recipe, 'chapters', params, {
    request: stub.request,
  });
  if (!result.ok) throw result.error;
  return result.value as RecipeChapterFeed;
}

describe('v2 paged chapter feed', () => {
  it('follows pages, dedupes by release and reports a complete feed', async () => {
    const result = await feed(pageRecipe(), {}, pagesHandler());
    expect(result.complete).toBe(true);
    expect(result.next).toBeUndefined();
    expect(result.items.map((chapter) => chapter.releaseId)).toEqual([
      'r1',
      'r2',
      'r3',
      'r4',
      'r5',
    ]);
  });

  it('stops at the page budget with an opaque continuation', async () => {
    const first = await feed(pageRecipe(), {}, pagesHandler(2, 50));
    expect(first.complete).toBe(false);
    expect(first.reason).toBe('page-limit');
    expect(first.next).toBeDefined();
    expect(first.next?.startsWith('rc2:')).toBe(true);
    expect((first.next ?? '').length).toBeLessThanOrEqual(512);
    expect(first.items).toHaveLength(39);

    const second = await feed(pageRecipe(), { continuation: first.next }, pagesHandler(2, 50));
    expect(second.complete).toBe(true);
    expect(second.items).toHaveLength(10);
    // The continuation starts at page 21, not page 1.
    expect(second.items[0]?.releaseId).toBe('r40');
  });

  it('stops a repeated cursor with no progress and no continuation', async () => {
    const result = await feed(cursorRecipe(), {}, () => ({
      body: JSON.stringify({
        data: [{ id: 'r1', releaseId: 'r1', title: 'One', index: 1 }],
        next: 'same',
      }),
    }));
    expect(result.complete).toBe(false);
    expect(result.reason).toBe('no-progress');
    expect(result.next).toBeUndefined();
    expect(result.items).toHaveLength(1);
  });

  it('refuses a malformed continuation before any request', async () => {
    const stub = createStubRequest(pagesHandler());
    const result = await runRecipeOperationPage(
      pageRecipe(),
      'chapters',
      { continuation: 'not-a-token' },
      { request: stub.request },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.continuationInvalid);
    expect(stub.calls).toHaveLength(0);
  });

  it('returns the rows already mapped when a later page fails, with a retry continuation', async () => {
    const handler = (url: string) => {
      const page = Number(new URL(url).searchParams.get('page') ?? '1');
      if (page >= 2) return { body: '', status: 500 };
      return { body: pageBody(5, [entry('r1', 1), entry('r2', 2)]) };
    };
    const result = await feed(pageRecipe(), {}, handler);
    expect(result.complete).toBe(false);
    expect(result.reason).toBe('partial');
    expect(result.next).toBeDefined();
    expect(result.next?.startsWith('rc2:')).toBe(true);
    expect(result.items.map((chapter) => chapter.releaseId)).toEqual(['r1', 'r2']);
  });

  it('bounds a hostile long cursor to a typed partial feed with no RPC-invalid next', async () => {
    const longCursor = 'c'.repeat(510);
    const result = await feed(cursorRecipe(), {}, (url) => {
      const cursor = new URL(url).searchParams.get('cursor') ?? '';
      if (cursor !== '') return { body: '', status: 500 };
      return {
        body: JSON.stringify({
          data: [{ id: 'r1', releaseId: 'r1', title: 'One', index: 1 }],
          next: longCursor,
        }),
      };
    });
    expect(result.complete).toBe(false);
    expect(result.reason).toBe('continuation-too-long');
    expect(result.next).toBeUndefined();
    expect(result.items).toHaveLength(1);
    const parsed = parseRecipeRpcMessage(
      createRecipeRpcJobMessage(
        'result',
        {
          jobId: 'job-long-cursor',
          instanceGeneration: 1,
          providerId: 'cursor-feed-fixture',
          recipeDigest: 'a'.repeat(64),
          operation: 'chapters',
        },
        { outcome: { ok: true, value: result } },
      ),
    );
    expect(parsed.ok).toBe(true);
  });
});
