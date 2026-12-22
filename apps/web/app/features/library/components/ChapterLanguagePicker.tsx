import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { Check, ChevronDown, Languages, LoaderCircle } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import {
  Button,
  ListRow,
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
  Sheet,
  SheetBody,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useStateReducer,
} from '@app/design-system';
import { ALL_CONTENT_LANGUAGES, UNKNOWN_LANGUAGE_TAG, type ContentSelection } from '@app/shared';
import { SheetContent } from '@/components/LocalizedChrome';
import { languageDisplayName } from '@/lib/language-options.js';
import { useMinWidth } from '../hooks/use-min-width.js';
import type { ChapterLanguageChoice, ChapterLanguageOption } from '../types.js';

/** A touch-first device or a phone-width window gets the sheet, as `ActionMenu` does. */
const SHEET_QUERY = '(pointer: coarse), (max-width: 599.98px)';

/** Names one chapter language in the UI locale. */
export function useChapterLanguageName(form?: 'label' | 'inline'): (tag: string) => string {
  const { t, i18n } = useLingui();
  return (tag) =>
    tag === UNKNOWN_LANGUAGE_TAG
      ? t({ id: 'chapters.language.unknown', message: 'Unknown language' })
      : languageDisplayName(tag, i18n.locale, form);
}

function useSelectionName(): (selection: ContentSelection) => string {
  const { t } = useLingui();
  const nameOf = useChapterLanguageName();
  return (selection) =>
    selection.kind === 'all'
      ? t({ id: 'chapters.language.all', message: 'All languages' })
      : selection.tags.map(nameOf).join(', ');
}

/**
 * The title's chapter language: a chip naming the language and its chapter count, opening a
 * bottom sheet on a phone or a touch device and a popover elsewhere (DESIGN.md §7.4).
 */
export function ChapterLanguagePicker({
  choice,
  chapterCount,
}: {
  readonly choice: ChapterLanguageChoice;
  readonly chapterCount: number;
}) {
  const { t } = useLingui();
  const selectionName = useSelectionName();
  const asSheet = useMinWidth(SHEET_QUERY);
  const chipRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useStateReducer<boolean, boolean>((_, next) => next, false);
  const title = t({ id: 'chapters.language.title', message: 'Chapter language' });
  const description = t({
    id: 'chapters.language.description',
    message: 'Only for this title. Your general setting stays the same.',
  });

  const chip = (
    <Button
      ref={chipRef}
      type="button"
      variant="outline"
      size="sm"
      // Laid out by the summary row's container (`MangaChapterList`): on its own line with large
      // text, it fills the held height and its label takes up to two lines.
      className="col-start-1 row-start-1 h-full max-w-full min-w-0 @min-[17em]:h-9"
      data-chapter-language=""
      aria-busy={choice.loading}
      {...(asSheet
        ? { 'aria-haspopup': 'dialog', 'aria-expanded': open, onClick: () => setOpen(true) }
        : {})}
    >
      {choice.loading ? (
        <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
      ) : (
        <Languages aria-hidden className="size-4" />
      )}
      <span className="sr-only">{title}: </span>
      <span className="line-clamp-2 min-w-0 text-start whitespace-normal wrap-break-word @min-[17em]:line-clamp-1 @min-[17em]:break-all">
        {selectionName(choice.selection)}
      </span>
      {chapterCount > 0 ? (
        <span className="tabular-nums text-muted-foreground">{chapterCount}</span>
      ) : null}
      <ChevronDown aria-hidden className="size-4" />
    </Button>
  );
  const list = (
    <LanguageRows
      choice={choice}
      onChoose={(selection) => {
        setOpen(false);
        choice.onChoose(selection);
      }}
    />
  );

  if (asSheet) {
    return (
      <>
        {chip}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            side="bottom"
            layout="fixed"
            className="max-h-5/6"
            // Safari does not focus a tapped button, so there is no earlier focus to go back to.
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              chipRef.current?.focus();
            }}
          >
            <SheetHeader>
              <SheetTitle>{title}</SheetTitle>
              <SheetDescription>{description}</SheetDescription>
            </SheetHeader>
            <SheetBody>{list}</SheetBody>
          </SheetContent>
        </Sheet>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{chip}</PopoverTrigger>
      <PopoverContent align="end" scrollable>
        <div className="flex flex-col gap-3">
          <PopoverTitle>{title}</PopoverTitle>
          <PopoverDescription>{description}</PopoverDescription>
          {list}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function LanguageRows({
  choice,
  onChoose,
}: {
  readonly choice: ChapterLanguageChoice;
  readonly onChoose: (selection: ContentSelection | undefined) => void;
}) {
  const { t } = useLingui();
  const nameOf = useChapterLanguageName();
  const selectionName = useSelectionName();
  const byName = (left: ChapterLanguageOption, right: ChapterLanguageOption) =>
    nameOf(left.tag).localeCompare(nameOf(right.tag));
  const saved = choice.options.filter((option) => option.count !== undefined).sort(byName);
  const unsaved = choice.options.filter((option) => option.count === undefined).sort(byName);
  const chosenTags = choice.title?.kind === 'only' ? choice.title.tags : [];
  const row = (option: ChapterLanguageOption) => (
    <LanguageRow
      key={option.tag}
      label={nameOf(option.tag)}
      count={option.count}
      selected={chosenTags.includes(option.tag)}
      onSelect={() => onChoose({ kind: 'only', tags: [option.tag] })}
    />
  );
  const savedLabel = t({ id: 'chapters.language.saved', message: 'On this device' });
  const sourceLabel = t({ id: 'chapters.language.fromSource', message: 'Load from the source' });

  return (
    <div className="flex flex-col gap-4 p-1">
      {choice.offline ? (
        <p className="type-meta text-muted-foreground">
          {t({
            id: 'chapters.language.offline',
            message: "You're offline, so only saved languages are listed.",
          })}
        </p>
      ) : null}
      <ul className="flex flex-col gap-1">
        <LanguageRow
          label={t({ id: 'chapters.language.settings', message: 'Same as my settings' })}
          detail={selectionName(choice.settings)}
          selected={choice.title === undefined}
          onSelect={() => onChoose(undefined)}
        />
        <LanguageRow
          label={selectionName(ALL_CONTENT_LANGUAGES)}
          selected={choice.title?.kind === 'all'}
          onSelect={() => onChoose(ALL_CONTENT_LANGUAGES)}
        />
      </ul>
      {saved.length > 0 ? <LanguageGroup label={savedLabel}>{saved.map(row)}</LanguageGroup> : null}
      {unsaved.length > 0 ? (
        <LanguageGroup label={sourceLabel}>{unsaved.map(row)}</LanguageGroup>
      ) : null}
    </div>
  );
}

function LanguageGroup({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <p aria-hidden="true" className="px-3 type-meta text-muted-foreground">
        {label}
      </p>
      <ul aria-label={label} className="flex flex-col gap-1">
        {children}
      </ul>
    </div>
  );
}

function LanguageRow({
  label,
  detail,
  count,
  selected,
  onSelect,
}: {
  readonly label: string;
  readonly detail?: string;
  readonly count?: number | undefined;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const { t } = useLingui();
  return (
    <li>
      <ListRow asChild tone="nav" padding="none">
        <button
          type="button"
          aria-pressed={selected}
          data-current={selected ? '' : undefined}
          onClick={onSelect}
        >
          <span className="flex min-w-0 flex-1 flex-col text-start">
            <span className="wrap-break-word">{label}</span>
            {detail === undefined ? null : (
              <span className="type-meta wrap-break-word text-muted-foreground">{detail}</span>
            )}
          </span>
          {count === undefined ? null : (
            <span className="shrink-0 type-meta text-muted-foreground tabular-nums">
              {t({
                id: 'chapters.language.count',
                message: plural(count, { one: '# chapter', other: '# chapters' }),
              })}
            </span>
          )}
          {selected ? <Check aria-hidden className="size-4 shrink-0" /> : null}
        </button>
      </ListRow>
    </li>
  );
}
