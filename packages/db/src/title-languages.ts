import {
  chapterLanguageAllowed,
  contentSelectionLanguages,
  normalizeChapterLanguage,
  parseContentSelection,
} from '@app/shared';

/** Whether a stored chapter language is one the title is read in; no choice means every one. */
export function titleLanguageFilter(stored: unknown): (language: string | null) => boolean {
  const selection = parseContentSelection(stored);
  const languages = selection === undefined ? undefined : contentSelectionLanguages(selection);
  return (language) => chapterLanguageAllowed(languages, normalizeChapterLanguage(language));
}
