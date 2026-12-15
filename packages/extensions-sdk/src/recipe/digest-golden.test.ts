import { describe, expect, it } from 'vitest';

import { canonicalDocumentText, recipeDocumentDigest } from './canonical.js';
import {
  RECIPE_ENGINE_VERSION,
  RECIPE_RPC_VERSION,
  RECIPE_SCHEMA_VERSION,
  RECIPE_SCHEMA_VERSION_V1,
} from './constants.js';
import { validateRecipeDocument } from './schema.js';
import { loadJson } from './__tests__/support.js';

/**
 * Golden digest fixtures. The digest is defined once in `canonical.ts` over the
 * recipe document only, so an S8 result/param/RPC field can never move it:
 * a document that was reviewed under S7 still matches its pinned digest here.
 *
 * `comick`, `html-fixture` and `mangaupdates` are deliberately unchanged and
 * stay pinned as v1 documents. `mangadex` was intentionally migrated to v2 in
 * S15 (per-operation language modes) and its old v1 pin
 * `07b7a9fd…6267be` is preserved on `fixtures/mangadex/v1.recipe.json`; the
 * example digest is re-pinned rather than silently recomputed.
 */
const GOLDEN_DIGESTS: Readonly<Record<string, string>> = {
  'comick.recipe.json': 'c8343672fd53fea876c4f36aa83108d07bbd37a0c91887f43a8ec0835b4caa57',
  'mangadex.recipe.json': 'ff77a419f2788e2c021eeb07d2a9c57a51ff9545a734b36def31d11e7a22020e',
  'html-fixture.recipe.json': 'afb15e11ae2af310fb525253107f92126f2947351df20bd4732680e15f960b82',
  'mangaupdates.recipe.json': '6686a918383b814d11edf3abfa7196eb109962c5e69506bd60e05d99e3578606',
};

describe('recipe digest stability', () => {
  for (const [file, expected] of Object.entries(GOLDEN_DIGESTS)) {
    it(`Given ${file}, When hashed, Then the reviewed digest still matches`, async () => {
      const document = loadJson(`../examples/${file}`);
      expect(await recipeDocumentDigest(document)).toBe(expected);
    });
  }

  it('Given the same document with another key order, When hashed, Then the digest matches', async () => {
    const document = loadJson('../examples/comick.recipe.json') as Record<string, unknown>;
    const reordered = Object.fromEntries(Object.entries(document).reverse());
    expect(canonicalDocumentText(reordered)).toBe(canonicalDocumentText(document));
    expect(await recipeDocumentDigest(reordered)).toBe(GOLDEN_DIGESTS['comick.recipe.json']);
  });

  it('Given a v1 document and an S8 document, When validated, Then both formats load on the same engine', () => {
    // The wire/result changes are additive: the document format, engine and RPC
    // versions keep v1 documents valid; v2 is a new discriminated format.
    expect(RECIPE_SCHEMA_VERSION).toBe(2);
    expect(RECIPE_SCHEMA_VERSION_V1).toBe(1);
    expect(RECIPE_RPC_VERSION).toBe(1);
    expect(RECIPE_ENGINE_VERSION).toBe(2);
    expect(validateRecipeDocument(loadJson('../examples/comick.recipe.json')).ok).toBe(true);
    const mangadex = validateRecipeDocument(loadJson('../examples/mangadex.recipe.json'));
    expect(mangadex.ok).toBe(true);
    if (!mangadex.ok) return;
    const chapters = mangadex.value.operations.chapters;
    expect(chapters).toBeDefined();
    if (chapters === undefined || !('map' in chapters)) return;
    expect(Object.keys(chapters.map)).toContain('language');
    expect(Object.keys(chapters.map)).toContain('releaseId');
  });
});
