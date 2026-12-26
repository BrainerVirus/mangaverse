export const LOCALE_COOKIE = 'mv-locale';

/**
 * Real catalogs, in Lingui config order. `en-XA` is a dev-only pseudo-locale on top of
 * these. Adding a locale means adding it here, to lingui config, to the runtime loader
 * and to the picker labels — the resolution and parity tests read this list.
 */
export const SUPPORTED_LOCALES = [
  'en',
  'es',
  'pt-BR',
  'fr',
  'de',
  'it',
  'id',
  'ja',
  'zh-Hans',
  'ko',
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type Locale = SupportedLocale | 'en-XA';

interface ParsedTag {
  language: string | undefined;
  script: string | undefined;
  region: string | undefined;
}

const CANONICAL_BY_LOWER = new Map<string, SupportedLocale>(
  SUPPORTED_LOCALES.map((locale) => [locale.toLowerCase(), locale]),
);

function parseTag(tag: string): ParsedTag {
  const parts = tag.trim().replaceAll('_', '-').toLowerCase().split('-').filter(Boolean);
  const [language, ...rest] = parts;
  let script: string | undefined;
  let region: string | undefined;
  for (const part of rest) {
    if (script === undefined && /^[a-z]{4}$/.test(part)) {
      script = part;
    } else if (region === undefined && (/^[a-z]{2}$/.test(part) || /^\d{3}$/.test(part))) {
      region = part;
    }
  }
  // Chinese regions imply a script when the tag omits one: zh-CN/zh-SG are Simplified,
  // zh-TW/zh-HK/zh-MO are Traditional. A bare `zh` stays ambiguous and falls back.
  if (language === 'zh' && script === undefined && region !== undefined) {
    if (region === 'cn' || region === 'sg') script = 'hans';
    else if (region === 'tw' || region === 'hk' || region === 'mo') script = 'hant';
  }
  return { language, script, region };
}

const SUPPORTED_TAGS = SUPPORTED_LOCALES.map((locale) => ({ locale, ...parseTag(locale) }));

function matchLocaleTag(tag: string): SupportedLocale | undefined {
  const normalized = tag.trim().replaceAll('_', '-').toLowerCase();
  if (normalized === '') return undefined;
  const exact = CANONICAL_BY_LOWER.get(normalized);
  if (exact !== undefined) return exact;
  const parsed = parseTag(normalized);
  if (parsed.language === undefined) return undefined;
  const candidates = SUPPORTED_TAGS.filter((supported) => {
    if (supported.language !== parsed.language) return false;
    // A script-specific supported catalog only accepts the same script; this keeps
    // zh-Hant/zh-TW/zh-HK from matching a zh-Hans catalog.
    if (supported.script !== undefined && supported.script !== parsed.script) return false;
    // A region-specific supported catalog only accepts a bare language or its own
    // region; pt-PT does not silently become pt-BR. A bare `pt` is unambiguous while
    // pt-BR is the only Portuguese catalog, but would stop matching if another
    // regional variant is added (candidates.length > 1).
    if (
      supported.region !== undefined &&
      parsed.region !== undefined &&
      supported.region !== parsed.region
    ) {
      return false;
    }
    return true;
  });
  return candidates.length === 1 ? candidates[0]?.locale : undefined;
}

export function cookieLocale(value: string | undefined): Locale {
  // A cookie read that went through a transport can hand back anything; never throw on it.
  if (typeof value !== 'string') return 'en';
  return CANONICAL_BY_LOWER.get(value.trim().toLowerCase()) ?? 'en';
}

export function resolveLocale(selection: string, languages: readonly string[]): Locale {
  if (selection !== 'system') return matchLocaleTag(selection) ?? 'en';
  for (const tag of languages) {
    const match = matchLocaleTag(tag);
    if (match !== undefined) return match;
  }
  return 'en';
}

/** The one chapter language a new profile starts with: the app's, without its region. */
export function defaultContentLanguage(selection: string, languages: readonly string[]): string {
  return resolveLocale(selection, languages).split('-')[0]!;
}

export function direction(locale: string) {
  return /^(ar|fa|he|ur)(-|$)/i.test(locale) ? 'rtl' : 'ltr';
}
