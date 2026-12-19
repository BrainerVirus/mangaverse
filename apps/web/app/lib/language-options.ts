import type { ComboboxOption } from '@app/design-system';

/**
 * The language picker list shared by search, onboarding and Settings. The codes are the
 * ones providers actually publish under, named through `Intl.DisplayNames` in the active
 * UI locale, with the code itself shown as the meta token and matched as a keyword. The
 * options are built once per display locale (precomputed labels), never per render.
 * (Enumerating the platform's languages with `Intl.supportedValuesOf` is not safe: some
 * runtimes throw a RangeError for the 'language' key at module load.)
 */
export const LANGUAGE_CODES = [
  'en',
  'es',
  'es-419',
  'fr',
  'de',
  'it',
  'pt',
  'pt-BR',
  'ja',
  'ko',
  'ru',
  'zh',
  'zh-Hans',
  'zh-Hant',
  'zh-TW',
  'ar',
  'hi',
  'id',
  'th',
  'vi',
  'tr',
  'pl',
  'nl',
  'uk',
  'he',
  'fa',
  'bn',
  'ta',
  'te',
  'ml',
  'mr',
  'gu',
  'pa',
  'ur',
  'ms',
  'tl',
  'sv',
  'da',
  'nb',
  'fi',
  'cs',
  'sk',
  'hu',
  'ro',
  'bg',
  'hr',
  'sr',
  'sl',
  'et',
  'lv',
  'lt',
  'el',
  'ca',
  'eu',
  'gl',
  'cy',
  'ga',
  'is',
  'mt',
  'sq',
  'mk',
  'bs',
  'az',
  'ka',
  'hy',
  'kk',
  'uz',
  'mn',
] as const;

/** Locale used for display names; the pseudo-locale keeps English language names. */
export function displayLocale(locale: string): string {
  return locale === 'en-XA' ? 'en' : locale;
}

const LANGUAGE_OPTIONS_CACHE = new Map<string, readonly ComboboxOption[]>();

function createLanguageNames(display: string): Intl.DisplayNames | undefined {
  return typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames([display], { type: 'language' })
    : undefined;
}

export function languageOptionsFor(locale: string): readonly ComboboxOption[] {
  const display = displayLocale(locale);
  const cached = LANGUAGE_OPTIONS_CACHE.get(display);
  if (cached !== undefined) return cached;
  const names = createLanguageNames(display);
  const options = LANGUAGE_CODES.map((code) => ({
    value: code,
    // Every code above is a well-formed BCP 47 tag, the only input DisplayNames refuses.
    label: names?.of(code) ?? code,
    keywords: [code],
    meta: code,
  }));
  LANGUAGE_OPTIONS_CACHE.set(display, options);
  return options;
}

/**
 * The base options plus any selected valid tag outside the common list, shown by its
 * code so an unknown-but-valid stored tag stays visible and removable.
 */
export function languageOptionsWithExtras(
  base: readonly ComboboxOption[],
  tags: readonly string[],
): readonly ComboboxOption[] {
  const missing = tags.filter((tag) => !base.some((option) => option.value === tag));
  if (missing.length === 0) return base;
  return [
    ...base,
    ...missing.map((code) => ({ value: code, label: code, keywords: [code], meta: code })),
  ];
}
