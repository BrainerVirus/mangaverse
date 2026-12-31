import { useCallback, useRef } from 'react';
import { useLingui } from '@lingui/react/macro';
import { Plus } from '@app/design-system/icons';
import { Button, useStateReducer } from '@app/design-system';
import {
  MAX_CONTENT_LANGUAGES,
  normalizeContentLanguages,
  normalizeLanguageTag,
  type ContentSelection,
} from '@app/shared';
import {
  Combobox,
  ComboboxChips,
  ComboboxContent,
  ComboboxInput,
} from '@/components/LocalizedChrome';
import { contentSelectionToDraft } from '@/lib/content-languages.js';
import {
  languageOptionsFor,
  languageOptionsWithExtras,
  nativeNameOf,
} from '@/lib/language-options.js';

const SUGGESTIONS = 3;

interface FieldState {
  /** The saved list this draft was made against. */
  readonly base: string;
  /** The uncommitted list, or null to show the saved one. */
  readonly draft: readonly string[] | null;
  readonly unknown: string | null;
  readonly open: boolean;
}

/** The languages this person most likely reads: the app's, then the browser's, then English. */
function likelyLanguages(locale: string, chosen: readonly string[]): readonly string[] {
  const listed = new Set(languageOptionsFor(locale).map((option) => option.value));
  const spoken = typeof navigator === 'undefined' ? [] : (navigator.languages ?? []);
  const bases = [locale, ...spoken, 'en'].map((tag) => normalizeLanguageTag(tag.split('-')[0]!));
  const taken = new Set(chosen);
  return [...new Set(bases)]
    .filter((tag): tag is string => tag !== null && tag !== undefined)
    .filter((tag) => listed.has(tag) && !taken.has(tag))
    .slice(0, SUGGESTIONS);
}

/**
 * The languages someone reads, as tags. No tag means every language, so there is no mode to pick
 * and no empty list to be wrong. The likely ones are one tap away; typing finds the rest. Edits in
 * the list are saved together when it closes or loses focus.
 */
export function ContentLanguagesField({
  selection,
  onChange,
  onInteractionEnd,
}: {
  readonly selection: ContentSelection;
  readonly onChange: (next: ContentSelection) => void;
  readonly onInteractionEnd: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const stored = contentSelectionToDraft(selection);
  const saved = stored.kind === 'only' ? stored.tags : [];
  const savedKey = saved.join(',');
  const [state, setState] = useStateReducer(
    (previous: FieldState, patch: Partial<FieldState>): FieldState => ({ ...previous, ...patch }),
    {
      base: savedKey,
      draft: null,
      unknown: null,
      open: false,
    } as FieldState,
  );
  if (state.base !== savedKey) setState({ base: savedKey, draft: null, unknown: null });
  const tags = state.base === savedKey && state.draft !== null ? state.draft : saved;
  /** The list as edited, for a commit that comes before the next render. */
  const edited = useRef<{ readonly base: string; readonly tags: readonly string[] } | null>(null);
  const current = () => (edited.current?.base === savedKey ? edited.current.tags : tags);
  // The list commits on close, tag blur and input blur in one gesture: send a value once.
  const sent = useRef<string | null>(null);
  /** Saves an edit nothing has saved yet, for when the page goes away under the open list. */
  const unsaved = useRef<(() => void) | null>(null);
  const saveOnLeave = useCallback(() => () => unsaved.current?.(), []);

  const save = (next: readonly string[]) => {
    unsaved.current = null;
    const key = next.join(',');
    if (key === savedKey || key === sent.current) return;
    sent.current = key;
    onChange(next.length === 0 ? { kind: 'all' } : { kind: 'only', tags: next });
    onInteractionEnd?.();
  };
  const commit = () => save(current());

  const edit = (next: readonly string[]) => {
    const draft = normalizeContentLanguages(next, { max: MAX_CONTENT_LANGUAGES });
    edited.current = { base: savedKey, tags: draft };
    sent.current = null;
    unsaved.current = () => save(draft);
    setState({ base: savedKey, draft, unknown: null });
  };

  const options = languageOptionsWithExtras(
    languageOptionsFor(i18n.locale, { native: true }),
    tags,
  );
  const localized = new Map(options.map((option) => [option.label, option.localized]));
  const likely = likelyLanguages(i18n.locale, tags);
  const { unknown } = state;
  const hint = 'content-languages-hint';
  return (
    <div ref={saveOnLeave} className="flex flex-col gap-3">
      <Combobox
        multiple
        items={options}
        value={tags}
        maxSelected={MAX_CONTENT_LANGUAGES}
        invalid={unknown !== null}
        onUnknownValue={(text) => setState({ unknown: text })}
        onQueryChange={(next) => {
          if (unknown !== null && next !== '' && next !== unknown) {
            setState({ unknown: null });
          }
        }}
        onOpenChange={(open) => {
          setState({ open });
          if (!open) commit();
        }}
        onValueChange={(next) => {
          edit(next);
          // Removed by its × with the list closed: nothing closes later to save it.
          if (!state.open) commit();
        }}
      >
        <ComboboxChips
          removeLabel={(visible) => {
            const label = localized.get(visible) ?? visible;
            return t({ id: 'setup.languages.remove', message: `Remove ${label}` });
          }}
          triggerLabel={t({ id: 'setup.languages.showOptions', message: `Show languages` })}
          onBlur={commit}
        >
          <ComboboxInput
            id="content-languages-input"
            aria-label={t({ id: 'setup.languages.add', message: `Add a language` })}
            aria-describedby={hint}
            aria-invalid={unknown !== null}
            placeholder={
              tags.length === 0 && !state.open
                ? t({ id: 'settings.languages.any', message: `Every language` })
                : t({ id: 'setup.languages.placeholder', message: `Add a language…` })
            }
            onBlur={commit}
          />
        </ComboboxChips>
        <ComboboxContent
          emptyMessage={t({ id: 'setup.languages.noMatches', message: `No languages match` })}
        />
      </Combobox>
      {unknown === null ? null : (
        <p role="alert" className="type-meta text-destructive">
          {t({
            id: 'setup.languages.unknown',
            message: `“${unknown}” isn't a valid language code. Pick one from the list.`,
          })}
        </p>
      )}
      {likely.length === 0 ? null : (
        <div className="flex flex-wrap gap-2">
          {likely.map((tag) => {
            const name = nativeNameOf(tag);
            return (
              <Button
                key={tag}
                type="button"
                size="sm"
                variant="outline"
                aria-label={t({
                  id: 'settings.languages.addOne',
                  comment: 'Button that adds one language to the ones someone reads.',
                  message: `Add ${name}`,
                })}
                onClick={() => {
                  edit([...current(), tag]);
                  commit();
                }}
              >
                <Plus aria-hidden />
                <span lang={tag}>{name}</span>
              </Button>
            );
          })}
        </div>
      )}
      <p id={hint} className="type-meta text-muted-foreground">
        {tags.length === 0
          ? t({
              id: 'settings.languages.allHint',
              message: `You see titles in every language. Add yours to see only those.`,
            })
          : t({
              id: 'settings.languages.onlyHint',
              message: `You see only titles in these languages.`,
            })}
      </p>
    </div>
  );
}
