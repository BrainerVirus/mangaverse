import { normalizeContentLanguages, type ContentSelection } from '@app/shared';
import { MAX_CONTENT_LANGUAGES } from '@app/shared';

/**
 * The content-language selection while it is being edited: `all`, or an `only` list
 * that may be empty (invalid, blocked with an inline error) until a language is added.
 */
export type ContentLanguagesDraft =
  | { readonly kind: 'all' }
  | { readonly kind: 'only'; readonly tags: readonly string[] };

/** Whether a draft can be saved as the app's content selection. */
export function isValidContentLanguagesDraft(value: ContentLanguagesDraft): boolean {
  return value.kind === 'all' || value.tags.length > 0;
}

/** Normalizes a stored selection into the picker's draft shape. */
export function contentSelectionToDraft(selection: ContentSelection): ContentLanguagesDraft {
  if (selection.kind === 'all') return { kind: 'all' };
  return {
    kind: 'only',
    tags: normalizeContentLanguages(selection.tags, { max: MAX_CONTENT_LANGUAGES }),
  };
}
