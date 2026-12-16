import { useLingui } from '@lingui/react/macro';
import { resolveLocale, SUPPORTED_LOCALES, type SupportedLocale } from './locale.js';

export function useLocaleOptions(value: string | undefined) {
  const { t } = useLingui();
  // Labels follow the active UI language, matching the existing locale.en/locale.es
  // catalog pattern: every catalog localizes all language names into its own language.
  const labels: Record<SupportedLocale, string> = {
    en: t({ id: 'locale.en', message: 'English' }),
    es: t({ id: 'locale.es', message: 'Spanish' }),
    'pt-BR': t({ id: 'locale.pt-BR', message: 'Portuguese (Brazil)' }),
    fr: t({ id: 'locale.fr', message: 'French' }),
    de: t({ id: 'locale.de', message: 'German' }),
    it: t({ id: 'locale.it', message: 'Italian' }),
    id: t({ id: 'locale.id', message: 'Indonesian' }),
    ja: t({ id: 'locale.ja', message: 'Japanese' }),
    'zh-Hans': t({ id: 'locale.zh-Hans', message: 'Chinese (Simplified)' }),
    ko: t({ id: 'locale.ko', message: 'Korean' }),
  };
  const options = [
    { value: 'system', label: t({ id: 'locale.system', message: 'System default' }) },
    ...SUPPORTED_LOCALES.map((locale) => ({ value: locale, label: labels[locale] })),
  ];
  if (value && !options.some((option) => option.value === value)) {
    const language = options.find((option) => option.value === resolveLocale(value, []))?.label;
    options.push({
      value,
      label: t({ id: 'locale.fallback', message: `${value} (using ${language})` }),
    });
  }
  return options;
}

export function useRejectedLanguages() {
  const { t } = useLingui();
  return (fragments: readonly string[]) => {
    const codes = fragments.join(', ');
    return t({
      id: 'locale.rejected',
      message: `Not language codes, not added: ${codes}. Use codes like en or pt-BR.`,
    });
  };
}
