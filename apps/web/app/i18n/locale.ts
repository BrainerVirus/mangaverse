export const LOCALE_COOKIE = 'mv-locale';
export type Locale = 'en' | 'es' | 'en-XA';

export function cookieLocale(value: string | undefined): Locale {
  return value === 'es' ? 'es' : 'en';
}

export function resolveLocale(selection: string, languages: readonly string[]): Locale {
  for (const tag of selection === 'system' ? languages : [selection]) {
    const language = tag.split('-')[0]?.toLowerCase();
    if (language === 'en' || language === 'es') return language;
  }
  return 'en';
}

export function direction(locale: string) {
  return /^(ar|fa|he|ur)(-|$)/i.test(locale) ? 'rtl' : 'ltr';
}
