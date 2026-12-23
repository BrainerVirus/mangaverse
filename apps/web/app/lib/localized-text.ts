import type { LocalizedText } from '@app/extensions/core';

/** A catalogue text in the app's language, else its base language, else English. */
export function localized(text: LocalizedText, locale: string): string {
  return text[locale] ?? text[locale.split('-')[0] ?? ''] ?? text.en;
}
