import type { AppResult, ContentSelection } from '@app/shared';
import { err, ok } from '@app/shared';

import { RECIPE_LIMITS, type RecipeLanguageMode } from './constants.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import type { RecipeLanguagePlan, RecipeOperationV2, RecipeV2 } from './schema.js';

/**
 * What one v2 operation will put on the wire for a content selection
 * (proposal §5 "Operation choices"). It is resolved from the atomic app choice,
 * never from a raw language array or from the old MangaDex special case.
 */
export interface ResolvedRecipeLanguagePlan {
  readonly mode: RecipeLanguageMode;
  /** Repeated/one query parameter to append, absent when the feed is unfiltered. */
  readonly queryParam?: string;
  /** Source wire codes in the user's priority order, deduplicated. */
  readonly values?: readonly string[];
  /**
   * For a full feed, the canonical languages the mapped chapters must match.
   * `undefined` means every language; an empty list never reaches here.
   */
  readonly localFilter?: readonly string[];
}

function unsupported(
  message: string,
  details: Readonly<Record<string, string | number | boolean | null>>,
): AppResult<never> {
  return err(recipeError(RECIPE_ERROR_CODES.languageUnsupported, message, details));
}

/**
 * The reverse of `languageAliases`: a canonical tag becomes the source's wire
 * code when an alias target matches, else the canonical tag itself.
 */
export function recipeWireCode(
  language: string,
  aliases: Readonly<Record<string, string>> | undefined,
): string {
  if (aliases === undefined) return language;
  const candidates: string[] = [];
  for (const [raw, target] of Object.entries(aliases)) {
    if (target === language) candidates.push(raw);
  }
  candidates.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return candidates[0] ?? language;
}

function wireValues(
  languages: readonly string[],
  aliases: Readonly<Record<string, string>> | undefined,
): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const language of languages) {
    const wire = recipeWireCode(language, aliases);
    if (seen.has(wire)) continue;
    seen.add(wire);
    out.push(wire);
  }
  return out;
}

function boundedValues(
  values: readonly string[],
  mode: RecipeLanguageMode,
): AppResult<readonly string[]> {
  if (values.length === 0) {
    return unsupported('The content selection produced no language values.', { mode });
  }
  if (values.length > RECIPE_LIMITS.languageValues) {
    return unsupported(
      `The content selection needs more than ${RECIPE_LIMITS.languageValues} language values for this operation.`,
      { mode, count: values.length, limit: RECIPE_LIMITS.languageValues },
    );
  }
  return ok(values);
}

/**
 * Resolves the effective selection for one declared v2 operation. A missing
 * selection is `all`: full feeds stay unfiltered and a one-value operation
 * refuses rather than inventing a language.
 */
export function resolveRecipeLanguagePlan(
  recipe: RecipeV2,
  operation: RecipeOperationV2,
  selection: ContentSelection | undefined,
): AppResult<ResolvedRecipeLanguagePlan> {
  return resolveRecipeLanguagePlanFor(recipe, operation.language, selection);
}

/**
 * Resolves one explicit language plan (a single-step operation's plan or one
 * reviewed multi-step step's effective plan) without reading raw language arrays.
 */
export function resolveRecipeLanguagePlanFor(
  recipe: RecipeV2,
  plan: RecipeLanguagePlan | undefined,
  selection: ContentSelection | undefined,
): AppResult<ResolvedRecipeLanguagePlan> {
  if (plan === undefined || plan.mode === 'none') return ok({ mode: 'none' });
  const effective: ContentSelection = selection ?? { kind: 'all' };

  if (plan.mode === 'full-feed') {
    return ok({
      mode: 'full-feed',
      ...(effective.kind === 'only' ? { localFilter: effective.tags } : {}),
    });
  }

  if (plan.mode === 'one') {
    if (effective.kind === 'all') {
      return unsupported('A one-language operation cannot express the all-languages choice.', {
        mode: 'one',
      });
    }
    if (effective.tags.length !== 1) {
      return unsupported('A one-language operation needs exactly one language.', {
        mode: 'one',
        count: effective.tags.length,
      });
    }
    return ok({
      mode: 'one',
      queryParam: plan.queryParam,
      values: [recipeWireCode(effective.tags[0] ?? '', recipe.languageAliases)],
    });
  }

  // repeated
  const selected =
    effective.kind === 'all'
      ? wireValues(recipe.languages, recipe.languageAliases)
      : wireValues(effective.tags, recipe.languageAliases);
  const bounded = boundedValues(selected, 'repeated');
  if (!bounded.ok) return bounded;
  return ok({
    mode: 'repeated',
    queryParam: plan.queryParam,
    values: bounded.value,
  });
}
