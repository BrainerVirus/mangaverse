import { describe, expect, it } from 'vitest';
import type { AppResult } from '@app/shared';

import { RECIPE_LIMITS } from './constants.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import {
  encodeChapterContinuation,
  parseChapterContinuation,
  type RecipeChapterPageState,
} from './paging.js';
import { validateRecipeDocument, type RecipeOperationV2 } from './schema.js';

type JsonObject = Record<string, unknown>;

function operation(pagination?: JsonObject): RecipeOperationV2 {
  const recipe: JsonObject = {
    schemaVersion: 2,
    id: 'paging-fixture',
    name: 'Paging fixture',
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
          url: 'https://api.example.com/chapters/{mangaId}?page={page}&limit={limit}&cursor={cursor}',
          params: {
            mangaId: { type: 'string' },
            page: { type: 'integer', min: 1, default: 1 },
            limit: { type: 'integer', min: 1, default: 20 },
            cursor: { type: 'string', required: false, default: '' },
          },
        },
        ...(pagination !== undefined ? { pagination } : {}),
        items: 'json.data[]',
        map: { chapterId: 'id', title: 'title', index: 'index' },
      },
    },
  };
  const parsed = validateRecipeDocument(recipe);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const op = parsed.value.operations.chapters;
  if (op === undefined || op.response !== 'json') throw new Error('missing chapters');
  return op as RecipeOperationV2;
}

const BINDING = { providerId: 'paging-fixture', recipeDigest: 'a'.repeat(64) };
const PAGE_PAGINATION = { mode: 'page', pageParam: 'page', limitParam: 'limit' };
const OFFSET_PAGINATION = {
  mode: 'offset',
  pageParam: 'page',
  limitParam: 'limit',
  offsetParam: 'page',
};
const CURSOR_PAGINATION = {
  mode: 'cursor',
  cursorParam: 'cursor',
  nextPagePath: 'json.next',
};

async function failureCode(
  value: unknown,
  op = operation(PAGE_PAGINATION),
  binding = BINDING,
): Promise<string> {
  const result = await parseChapterContinuation(value, op, binding, 'chapters');
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected invalid continuation');
  return result.error.code;
}

async function parsedState(
  token: string,
  op: RecipeOperationV2,
): Promise<RecipeChapterPageState | undefined> {
  const result: AppResult<RecipeChapterPageState | undefined> = await parseChapterContinuation(
    token,
    op,
    BINDING,
    'chapters',
  );
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe('chapter continuation validation branches', () => {
  it('round-trips page, offset, and cursor state and rejects oversized cursors on encode', async () => {
    const pageToken = await encodeChapterContinuation(
      { mode: 'page', page: 3 },
      BINDING,
      'chapters',
    );
    expect(pageToken).toBeDefined();
    if (pageToken === undefined) throw new Error('missing page token');
    expect(await parsedState(pageToken, operation(PAGE_PAGINATION))).toEqual({
      mode: 'page',
      page: 3,
    });

    const offsetToken = await encodeChapterContinuation(
      { mode: 'offset', page: 7 },
      BINDING,
      'chapters',
    );
    expect(offsetToken).toBeDefined();
    if (offsetToken === undefined) throw new Error('missing offset token');
    expect(await parsedState(offsetToken, operation(OFFSET_PAGINATION))).toEqual({
      mode: 'offset',
      page: 7,
    });

    const cursorToken = await encodeChapterContinuation(
      { mode: 'cursor', cursor: 'a/b c' },
      BINDING,
      'chapters',
    );
    expect(cursorToken).toBeDefined();
    if (cursorToken === undefined) throw new Error('missing cursor token');
    expect(await parsedState(cursorToken, operation(CURSOR_PAGINATION))).toEqual({
      mode: 'cursor',
      cursor: 'a/b c',
    });

    expect(
      await encodeChapterContinuation(
        { mode: 'cursor', cursor: 'c'.repeat(RECIPE_LIMITS.continuationLength) },
        BINDING,
        'chapters',
      ),
    ).toBeUndefined();
  });

  it('rejects non-string, empty, long, and malformed tokens', async () => {
    const op = operation(PAGE_PAGINATION);
    expect(await parseChapterContinuation(undefined, op, BINDING, 'chapters')).toEqual({
      ok: true,
      value: undefined,
    });
    const expected = RECIPE_ERROR_CODES.continuationInvalid;
    expect(await failureCode(7)).toBe(expected);
    expect(await failureCode('')).toBe(expected);
    expect(await failureCode('x'.repeat(RECIPE_LIMITS.continuationLength + 1))).toBe(expected);
    expect(await failureCode('rc2:only:three')).toBe(expected);
    expect(
      await failureCode(
        'rc3:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:cccccccccccccccccccccccccccccccc:p:2:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      ),
    ).toBe(expected);
    expect(
      await failureCode(
        'rc2:nothex:cccccccccccccccccccccccccccccccc:p:2:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      ),
    ).toBe(expected);
    expect(
      await failureCode(
        'rc2:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:cccccccccccccccccccccccccccccccc:p:2:nothex',
      ),
    ).toBe(expected);
  });

  it('rejects a token from another binding, a corrupted integrity hash, and missing pagination', async () => {
    const op = operation(PAGE_PAGINATION);
    const token = await encodeChapterContinuation({ mode: 'page', page: 2 }, BINDING, 'chapters');
    if (token === undefined) throw new Error('missing token');
    expect(await failureCode(token, op, { ...BINDING, providerId: 'other' })).toBe(
      RECIPE_ERROR_CODES.continuationInvalid,
    );
    const tampered = `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`;
    expect(await failureCode(tampered)).toBe(RECIPE_ERROR_CODES.continuationInvalid);
    expect(await failureCode(token, operation(undefined))).toBe(
      RECIPE_ERROR_CODES.continuationInvalid,
    );
  });

  it('rejects a mode/kind mismatch and out-of-range page payloads', async () => {
    const cursorToken = await encodeChapterContinuation(
      { mode: 'cursor', cursor: 'next' },
      BINDING,
      'chapters',
    );
    if (cursorToken === undefined) throw new Error('missing cursor token');
    expect(await failureCode(cursorToken, operation(PAGE_PAGINATION))).toBe(
      RECIPE_ERROR_CODES.continuationInvalid,
    );

    const pageToken = await encodeChapterContinuation(
      { mode: 'page', page: 2 },
      BINDING,
      'chapters',
    );
    if (pageToken === undefined) throw new Error('missing page token');
    expect(await failureCode(pageToken, operation(CURSOR_PAGINATION))).toBe(
      RECIPE_ERROR_CODES.continuationInvalid,
    );
    expect(await failureCode(pageToken, operation(OFFSET_PAGINATION))).toBe(
      RECIPE_ERROR_CODES.continuationInvalid,
    );

    for (const page of [0, 10_001, 100_000]) {
      const bad = await encodeChapterContinuation({ mode: 'page', page }, BINDING, 'chapters');
      expect(bad).toBeDefined();
      if (bad === undefined) throw new Error('missing invalid page token');
      expect(await failureCode(bad, operation(PAGE_PAGINATION))).toBe(
        RECIPE_ERROR_CODES.continuationInvalid,
      );
    }

    const emptyCursor = await encodeChapterContinuation(
      { mode: 'cursor', cursor: '' },
      BINDING,
      'chapters',
    );
    if (emptyCursor === undefined) throw new Error('missing empty cursor token');
    expect(await failureCode(emptyCursor, operation(CURSOR_PAGINATION))).toBe(
      RECIPE_ERROR_CODES.continuationInvalid,
    );
  });
});
