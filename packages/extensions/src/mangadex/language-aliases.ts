import type { LanguageAliases } from '@app/shared';
import { normalizeChapterLanguage } from '@app/shared';

/**
 * MangaDex's upstream language codes that do not mean what their BCP-47
 * spelling says. `es-la` is Spanish (Latin America), not Spanish (Laos), and
 * `pt-br` / `zh-hk` / `zh-tw` are lower-case wire spellings of canonical
 * region tags (`zh` itself is direct). The API validates codes against
 * `^[a-z]{2}(-[a-z]{2})?$`, so script tags such as `zh-hans` are not declared.
 * The same map is applied in both directions: requests send the upstream code,
 * and mapped chapters store the canonical shared tag so selection filters match
 * (proposal §5 "Tags" / S9 languageAliases discipline).
 */
const MANGADEX_LANGUAGE_ALIASES: LanguageAliases = {
  'es-la': 'es-419',
  'pt-br': 'pt-BR',
  'zh-hk': 'zh-HK',
  'zh-tw': 'zh-TW',
};

const WIRE_BY_CANONICAL = new Map<string, string>(
  Object.entries(MANGADEX_LANGUAGE_ALIASES).map(([wire, canonical]) => [canonical, wire]),
);

/** Canonical shared tag -> MangaDex request wire code (lower-case API form). */
export function mangadexWireLanguage(canonical: string): string {
  return WIRE_BY_CANONICAL.get(canonical) ?? canonical.toLowerCase();
}

/** Direct SDK calls may not have passed through the app's selection resolver. */
export function mangadexWireLanguages(tags: readonly string[] = []): string[] {
  const codes = new Set<string>();
  for (const tag of tags) {
    codes.add(mangadexWireLanguage(tag));
    for (const [canonical, wire] of WIRE_BY_CANONICAL) {
      if (canonical.startsWith(`${tag}-`)) codes.add(wire);
    }
  }
  return [...codes];
}

/** MangaDex response wire code -> canonical shared tag, or `und` when malformed. */
export function mangadexCanonicalLanguage(raw: unknown): string {
  return normalizeChapterLanguage(raw, MANGADEX_LANGUAGE_ALIASES);
}
