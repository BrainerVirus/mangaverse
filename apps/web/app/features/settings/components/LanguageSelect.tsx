import { useLingui } from '@lingui/react/macro';
import { Globe } from '@app/design-system/icons';
import {
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@app/design-system';
import { Select } from '@/components/LocalizedChrome';
import { useLocaleOptions } from '@/i18n/options';
import { nativeNameOf } from '@/lib/language-options.js';

/** A letter that language is known by, so it is found by sight before it is read. */
const LETTER: Readonly<Record<string, string>> = {
  en: 'Aa',
  es: 'Ñ',
  'pt-BR': 'Ã',
  fr: 'Ç',
  de: 'ß',
  it: 'È',
  id: 'Ng',
  ja: 'あ',
  'zh-Hans': '中',
  ko: '한',
};

/** The app's language: each one in its own name, so it can be found from a language you cannot read. */
export function LanguageSelect({
  value,
  onValueChange,
}: {
  readonly value: string;
  readonly onValueChange: (value: string) => void;
}) {
  const { t, i18n } = useLingui();
  const options = useLocaleOptions(value).map((option) => {
    const letter = LETTER[option.value];
    return {
      ...option,
      letter,
      native: letter === undefined ? undefined : nativeNameOf(option.value),
    };
  });
  return (
    <Select
      value={value}
      onValueChange={onValueChange}
      items={options.map(({ value: item, native, label }) => ({
        value: item,
        label: native ?? label,
      }))}
    >
      <SelectTrigger
        id="locale"
        variant="quiet"
        aria-label={t({ id: 'settings.locale', message: `Language` })}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectGroup>
          {options.map(({ value: item, label, native, letter }) => (
            <SelectItem
              key={item}
              value={item}
              label={native ?? label}
              {...(native === undefined ? {} : { lang: item })}
              media={
                <span className="flex size-9 items-center justify-center rounded-control bg-muted type-label text-foreground">
                  {letter ?? <Globe className="size-4" />}
                </span>
              }
              description={
                native === undefined || native === label ? undefined : (
                  <span lang={i18n.locale}>{label}</span>
                )
              }
            >
              {native ?? label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
