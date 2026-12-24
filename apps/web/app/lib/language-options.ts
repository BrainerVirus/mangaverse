import type { ComboboxOption } from '@app/design-system';

/**
 * The language picker list shared by search, onboarding and Settings. The codes are the
 * ones providers actually publish under, named through `Intl.DisplayNames` in the active
 * UI locale, with the code itself shown as the meta token and matched as a keyword. The
 * options are built once per display locale (precomputed labels), never per render.
 * (Enumerating the platform's languages with `Intl.supportedValuesOf` is not safe: some
 * runtimes throw a RangeError for the 'language' key at module load.)
 */
const LANGUAGE_CODES = [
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

/** A language option with both its localized name and its endonym (native name). */
export interface LanguageOption extends ComboboxOption {
  /** The name in the active UI locale, used for the accessible removal label and summaries. */
  readonly localized: string;
  /** The language's own name (e.g. 日本語 for ja), shown beside the localized name when asked. */
  readonly native: string;
}

export interface LanguageOptionsFlags {
  /** Show the native name beside the localized name (chips and options: "日本語 Japanese"). */
  readonly native?: boolean | undefined;
}

/** Locale used for display names; the pseudo-locale keeps English language names. */
function displayLocale(locale: string): string {
  return locale === 'en-XA' ? 'en' : locale;
}

const LANGUAGE_OPTIONS_CACHE = new Map<string, readonly LanguageOption[]>();

function createLanguageNames(display: string): Intl.DisplayNames | undefined {
  return typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames([display], { type: 'language' })
    : undefined;
}

/** The language's name in the language itself, title-cased for a list row. */
export function nativeNameOf(code: string): string {
  if (typeof Intl.DisplayNames !== 'function') return code;
  // The list above holds only well-formed BCP 47 tags, the one input DisplayNames refuses.
  const names = new Intl.DisplayNames([code], { type: 'language' });
  const name = names.of(code) ?? code;
  return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
}

/**
 * One language named in the UI locale: `label` starts a row, `inline` sits inside a sentence
 * ("Leer en inglés"). A tag the platform cannot name shows as itself.
 */
export function languageDisplayName(
  tag: string,
  locale: string,
  form: 'label' | 'inline' = 'label',
): string {
  const display = displayLocale(locale);
  const name = createLanguageNames(display)?.of(tag) ?? tag;
  if (form === 'inline' || name === tag) return name;
  return name.charAt(0).toLocaleUpperCase(display) + name.slice(1);
}

export function languageOptionsFor(
  locale: string,
  flags?: LanguageOptionsFlags,
): readonly LanguageOption[] {
  const display = displayLocale(locale);
  const withNative = flags?.native === true;
  const cacheKey = `${display}:${withNative ? 'native' : 'plain'}`;
  const cached = LANGUAGE_OPTIONS_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;
  const names = createLanguageNames(display);
  const options = LANGUAGE_CODES.map((code) => {
    // Every code above is a well-formed BCP 47 tag, the only input DisplayNames refuses.
    const localized = names?.of(code) ?? code;
    const native = nativeNameOf(code);
    const combined =
      withNative && native.toLocaleLowerCase() !== localized.toLocaleLowerCase()
        ? `${native} ${localized}`
        : localized;
    return {
      value: code,
      label: combined,
      localized,
      native,
      keywords: withNative ? [code, localized, native] : [code],
      meta: code,
    };
  });
  LANGUAGE_OPTIONS_CACHE.set(cacheKey, options);
  return options;
}

/**
 * The base options plus any selected valid tag outside the common list, shown by its
 * code so an unknown-but-valid stored tag stays visible and removable.
 */
export function languageOptionsWithExtras(
  base: readonly LanguageOption[],
  tags: readonly string[],
): readonly LanguageOption[] {
  const missing = tags.filter((tag) => !base.some((option) => option.value === tag));
  if (missing.length === 0) return base;
  return [
    ...base,
    ...missing.map((code) => ({
      value: code,
      label: code,
      localized: code,
      native: code,
      keywords: [code],
      meta: code,
    })),
  ];
}
