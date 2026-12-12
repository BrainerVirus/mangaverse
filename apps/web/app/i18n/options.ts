import { useLingui } from '@lingui/react/macro';
import { resolveLocale } from './locale.js';

export function useLocaleOptions(value: string | undefined) {
  const { t } = useLingui();
  const options = [
    { value: 'system', label: t({ id: 'locale.system', message: 'System default' }) },
    { value: 'en', label: t({ id: 'locale.en', message: 'English' }) },
    { value: 'es', label: t({ id: 'locale.es', message: 'Spanish' }) },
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
