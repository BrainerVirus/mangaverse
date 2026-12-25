import { isNumberedChapter } from '@app/shared';
import { titleLanguageFilter } from './title-languages.js';
import { foldTitleForSearch, foldTitleForSort } from './title-fold.js';

/** Search uses lowercase only; sort uses the accent-folded primary form. */
export const TITLE_SEARCH_SQL_FUNCTION = 'mv_search_text';
export const TITLE_SORT_SQL_FUNCTION = 'mv_sort_text';

/** `(title, index)`: whether the chapter's title names its own number. */
export const CHAPTER_NUMBERED_SQL_FUNCTION = 'mv_chapter_numbered';
/** `(selection JSON, language)`: whether a title is read in a chapter's language. */
export const CHAPTER_LANGUAGE_SQL_FUNCTION = 'mv_chapter_language_chosen';

type SqlValue = string | number | null | undefined;
type Fold = (value: SqlValue) => string | null;

/** A memoized fold: a page folds the same titles many times, and folding is pure. */
function memoized(fold: (value: string) => string): Fold {
  const cache = new Map<string, string>();
  return (value) => {
    if (value === null || value === undefined) return null;
    const text = String(value);
    const cached = cache.get(text);
    if (cached !== undefined) return cached;
    const folded = fold(text);
    cache.set(text, folded);
    // A library has thousands of titles, not millions; cap the cache anyway so a long
    // session that keeps importing cannot grow it without bound.
    if (cache.size > 10_000) cache.delete(cache.keys().next().value as string);
    return folded;
  };
}

function chapterNumbered(title: SqlValue, index: SqlValue): number {
  return isNumberedChapter(String(title), Number(index)) ? 1 : 0;
}

function chapterLanguageChosen(): (selection: SqlValue, language: SqlValue) => number {
  const filters = new Map<string, ReturnType<typeof titleLanguageFilter>>();
  return (selection, language) => {
    const json = String(selection);
    const isChosen = filters.get(json) ?? titleLanguageFilter(JSON.parse(json));
    filters.set(json, isChosen);
    return isChosen(String(language)) ? 1 : 0;
  };
}

/** Every function the repositories call in SQL; a driver takes each one's arity from its length. */
export function createSqlFunctions(): Record<string, (...args: never[]) => string | number | null> {
  return {
    [CHAPTER_NUMBERED_SQL_FUNCTION]: chapterNumbered,
    [CHAPTER_LANGUAGE_SQL_FUNCTION]: chapterLanguageChosen(),
    [TITLE_SEARCH_SQL_FUNCTION]: memoized(foldTitleForSearch),
    [TITLE_SORT_SQL_FUNCTION]: memoized(foldTitleForSort),
  };
}
