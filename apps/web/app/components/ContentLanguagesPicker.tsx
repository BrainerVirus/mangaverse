import { useRef } from 'react';
import { useLingui } from '@lingui/react/macro';
import { TriangleAlert } from '@app/design-system/icons';
import { RadioCard, RadioGroup, cn, useStateReducer } from '@app/design-system';
import {
  MAX_CONTENT_LANGUAGES,
  normalizeContentLanguages,
  normalizeLanguageTag,
} from '@app/shared';

import {
  Combobox,
  ComboboxChips,
  ComboboxContent,
  ComboboxInput,
} from '@/components/LocalizedChrome';
import { type ContentLanguagesDraft } from '@/lib/content-languages.js';
import { languageOptionsFor, languageOptionsWithExtras } from '@/lib/language-options.js';

export interface ContentLanguagesPickerProps {
  readonly value: ContentLanguagesDraft;
  readonly disabled?: boolean;
  /** Id prefix for the combobox input, hint and error (`${idPrefix}-input` etc.). */
  readonly idPrefix?: string;
  /** Show each language's native name beside its localized name (onboarding). */
  readonly showNativeNames?: boolean;
  /** Render the All / Only cards flat inside an existing settings card. */
  readonly flat?: boolean;
  /** Called with every draft change (chip added/removed, mode switched). */
  readonly onValueChange: (next: ContentLanguagesDraft) => void;
  /**
   * Called when the draft should be saved: a mode switch, closing the combobox,
   * leaving the field, or Continue (the parent commits its current draft). Never
   * called with an empty `only` list.
   */
  readonly onCommit: (next: ContentLanguagesDraft) => void;
}

/** The UI base language a fresh Only selection starts with, or `en`. */
function seedLanguage(locale: string): string {
  const base = locale.split('-')[0] ?? '';
  return normalizeLanguageTag(base) ?? 'en';
}

/**
 * Shared content-language picker: All / Only RadioCards and a real multi-select
 * Combobox with chips, localized display names, search, a 32-language cap and inline
 * validation. Drafted locally; nothing persists per chip. The options are precomputed
 * per locale and the open state stays local to the combobox, so opening the popup
 * never re-renders the surrounding step.
 */
export function ContentLanguagesPicker({
  value,
  disabled = false,
  idPrefix = 'content-languages',
  showNativeNames = false,
  flat = false,
  onValueChange,
  onCommit,
}: ContentLanguagesPickerProps) {
  const { t, i18n } = useLingui();
  const [unknown, setUnknown] = useStateReducer(
    (_previous: string | null, next: string | null) => next,
    null as string | null,
  );
  const [query, setQuery] = useStateReducer((_previous: string, next: string) => next, '');
  const tags = value.kind === 'only' ? value.tags : [];
  const maxLanguages = MAX_CONTENT_LANGUAGES;
  const selectedCount = tags.length;
  const baseOptions = languageOptionsFor(
    i18n.locale,
    showNativeNames ? { native: true } : undefined,
  );
  const options = languageOptionsWithExtras(baseOptions, tags);
  const totalLanguages = options.length;
  const localizedByLabel = new Map(options.map((option) => [option.label, option.localized]));
  const latest = useRef<ContentLanguagesDraft>(value);
  const trimmedQuery = query.trim();
  const needle = trimmedQuery.toLocaleLowerCase(i18n.locale);
  const matchCount =
    needle === ''
      ? totalLanguages
      : options.filter(
          (option) =>
            option.label.toLocaleLowerCase(i18n.locale).includes(needle) ||
            (option.keywords ?? []).some((keyword) =>
              keyword.toLocaleLowerCase(i18n.locale).includes(needle),
            ),
        ).length;
  const matchesCount = t({
    id: 'setup.languages.matchesCount',
    message: `${matchCount} of ${totalLanguages}`,
  });

  const empty = value.kind === 'only' && tags.length === 0;
  const inputId = `${idPrefix}-input`;
  const hintId = `${idPrefix}-hint`;
  const errorId = `${idPrefix}-error`;
  const errorMessage = empty
    ? t({
        id: 'setup.languages.empty',
        message: `Choose at least one language, or pick All languages.`,
      })
    : unknown !== null
      ? t({
          id: 'setup.languages.unknown',
          message: `“${unknown}” isn't a valid language code. Pick one from the list.`,
        })
      : null;

  const valid = (next: ContentLanguagesDraft) => next.kind === 'all' || next.tags.length > 0;
  const commitCurrent = () => {
    const current = latest.current;
    if (valid(current)) onCommit(current);
  };
  const change = (next: ContentLanguagesDraft) => {
    latest.current = next;
    onValueChange(next);
  };

  return (
    <div className="flex flex-col gap-3">
      <RadioGroup
        aria-label={t({ id: 'setup.contentLanguages', message: `Content languages` })}
        value={value.kind}
        disabled={disabled === true}
        className="grid sm:grid-cols-2"
        onValueChange={(kind) => {
          if (kind === value.kind) return;
          setUnknown(null);
          const next: ContentLanguagesDraft =
            kind === 'all' ? { kind: 'all' } : { kind: 'only', tags: [seedLanguage(i18n.locale)] };
          change(next);
          if (valid(next)) onCommit(next);
        }}
      >
        <RadioCard value="all" flat={flat}>
          <span className="type-label text-foreground">
            {t({ id: 'setup.contentLanguages.all', message: `All languages` })}
          </span>
          <span className="type-meta text-muted-foreground">
            {t({
              id: 'setup.contentLanguages.allHint',
              message: `Everything a shop offers`,
            })}
          </span>
        </RadioCard>
        <RadioCard value="only" flat={flat}>
          <span className="type-label text-foreground">
            {t({ id: 'setup.contentLanguages.only', message: `Only these languages` })}
          </span>
          <span className="type-meta text-muted-foreground">
            {t({
              id: 'setup.contentLanguages.onlyHint',
              message: `Up to ${maxLanguages}`,
            })}
          </span>
        </RadioCard>
      </RadioGroup>

      {value.kind === 'only' ? (
        <div className="flex flex-col gap-2">
          <Combobox
            multiple
            items={options}
            value={tags}
            maxSelected={MAX_CONTENT_LANGUAGES}
            disabled={disabled === true}
            invalid={errorMessage !== null}
            onUnknownValue={(text) => setUnknown(text)}
            onQueryChange={(next) => {
              setQuery(next);
              if (unknown !== null && next !== '' && next !== unknown) setUnknown(null);
            }}
            onOpenChange={(open) => {
              if (!open) {
                setQuery('');
                commitCurrent();
              }
            }}
            onValueChange={(next) => {
              setUnknown(null);
              const normalized = normalizeContentLanguages(next, { max: MAX_CONTENT_LANGUAGES });
              change({ kind: 'only', tags: normalized });
            }}
          >
            <ComboboxChips
              removeLabel={(visibleLabel) => {
                const label = localizedByLabel.get(visibleLabel) ?? visibleLabel;
                return t({ id: 'setup.languages.remove', message: `Remove ${label}` });
              }}
              triggerLabel={t({ id: 'setup.languages.showOptions', message: `Show languages` })}
              onBlur={commitCurrent}
            >
              <ComboboxInput
                id={inputId}
                disabled={disabled === true}
                aria-label={t({ id: 'setup.languages.add', message: `Add a language` })}
                aria-describedby={errorMessage !== null ? `${errorId} ${hintId}` : hintId}
                aria-invalid={errorMessage !== null}
                placeholder={t({ id: 'setup.languages.placeholder', message: `Add a language…` })}
                onBlur={commitCurrent}
              />
            </ComboboxChips>
            <ComboboxContent
              emptyMessage={t({ id: 'setup.languages.noMatches', message: `No languages match` })}
              header={
                trimmedQuery === ''
                  ? undefined
                  : t({
                      id: 'setup.languages.matchesFor',
                      message: `Matches for “${trimmedQuery}” · ${matchesCount}`,
                    })
              }
            />
          </Combobox>
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            {errorMessage === null ? null : (
              <p
                id={errorId}
                role="alert"
                className="type-meta flex items-start gap-1.5 text-destructive"
              >
                <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <span>{errorMessage}</span>
              </p>
            )}
            <p
              id={hintId}
              className={cn('type-meta text-muted-foreground', errorMessage !== null && 'ml-auto')}
            >
              {t({
                id: 'setup.languages.count',
                message: `${selectedCount} of ${maxLanguages} selected`,
              })}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
