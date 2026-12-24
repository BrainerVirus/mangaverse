import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { Check, ChevronDown, Globe, LoaderCircle, Undo2 } from 'lucide-react';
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
  cn,
  useStateReducer,
} from '@app/design-system';
import {
  ALL_CONTENT_LANGUAGES,
  chapterLanguageAllowed,
  contentSelectionLanguages,
  UNKNOWN_LANGUAGE_TAG,
  type ContentSelection,
} from '@app/shared';
import { SheetContent } from '@/components/LocalizedChrome';
import { languageDisplayName, nativeNameOf } from '@/lib/language-options.js';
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

/** Codes shown before the rest become "+N". */
const MAX_CODES = 2;

/** "ES", "EN, ES", "EN, ES +3" or "All": short enough for the tool row at 320px. */
function useShortSelectionName(): (selection: ContentSelection) => string {
  const { t } = useLingui();
  return (selection) => {
    if (selection.kind === 'all') {
      return t({
        id: 'chapters.language.allShort',
        comment: 'All languages, on the small chapter language button; a chapter count follows.',
        message: 'All',
      });
    }
    const codes = selection.tags.map((tag) =>
      tag === UNKNOWN_LANGUAGE_TAG
        ? t({
            id: 'chapters.language.unknownShort',
            comment: 'Unknown language, on the small chapter language button.',
            message: 'Unknown',
          })
        : tag.toUpperCase(),
    );
    const rest = codes.length - MAX_CODES;
    return rest > 0 ? `${codes.slice(0, MAX_CODES).join(', ')} +${rest}` : codes.join(', ');
  };
}

/**
 * What the chip and the plain text share: a short code and a count for the eye, the full language
 * name and count for a screen reader. The spoken name also holds the visible code, so voice control
 * finds the chip by what it shows (WCAG 2.5.3).
 */
function LanguageSummary({
  selection,
  chapterCount,
  countClassName,
}: {
  readonly selection: ContentSelection;
  readonly chapterCount: number;
  readonly countClassName?: string;
}) {
  const { t } = useLingui();
  const selectionName = useSelectionName();
  const shortName = useShortSelectionName();
  const count = chapterCount;
  const name = selectionName(selection);
  const code = shortName(selection);
  // "All" and "Unknown" are already words of their full names.
  const hasCode =
    selection.kind === 'only' && selection.tags.some((tag) => tag !== UNKNOWN_LANGUAGE_TAG);
  return (
    <>
      <span className="sr-only">
        {t({ id: 'chapters.language.title', message: 'Chapter language' })}:{' '}
        {hasCode ? `${name} (${code})` : name}
        {count > 0
          ? `, ${t({
              id: 'chapters.language.count',
              message: plural(count, { one: '# chapter', other: '# chapters' }),
            })}`
          : null}
      </span>
      <span aria-hidden data-chapter-language-code="" className="min-w-0 truncate">
        {code}
      </span>
      {count > 0 ? (
        <span aria-hidden className={cn('text-muted-foreground tabular-nums', countClassName)}>
          {count}
        </span>
      ) : null}
    </>
  );
}

/**
 * The chip's place while there is nothing to choose: the same text, no control. It has the chip's
 * height at every text size, so a choice that arrives late takes its place and nothing moves.
 */
export function ChapterLanguageText({
  tags,
  chapterCount,
}: {
  readonly tags: readonly string[];
  readonly chapterCount: number;
}) {
  if (tags.length === 0) return null;
  return (
    <span
      data-chapter-language-text=""
      className="inline-flex min-h-9 min-w-0 items-center gap-1 border-(length:--edge-width) border-transparent type-label pointer-coarse:min-h-11 @min-[12em]:gap-2"
    >
      <Globe aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <LanguageSummary
        selection={tags.length === 1 ? { kind: 'only', tags: [...tags] } : ALL_CONTENT_LANGUAGES}
        chapterCount={chapterCount}
      />
    </span>
  );
}

/**
 * The title's chapter language: a chip with the language's code and its chapter count, opening a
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
      // Under 12em of the tool row (large text on a phone) only the code and the chevron stay.
      className="h-auto min-h-9 min-w-0 gap-1 px-1.5 @min-[12em]:gap-2 @min-[12em]:px-3"
      data-chapter-language=""
      aria-busy={choice.loading}
      {...(asSheet
        ? { 'aria-haspopup': 'dialog', 'aria-expanded': open, onClick: () => setOpen(true) }
        : {})}
    >
      {choice.loading ? (
        <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
      ) : (
        <Globe aria-hidden className="hidden size-4 @min-[12em]:block" />
      )}
      <LanguageSummary
        selection={choice.selection}
        chapterCount={chapterCount}
        countClassName="hidden @min-[12em]:inline"
      />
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
              <SheetTitle>
                <span className="type-heading">{title}</span>
              </SheetTitle>
            </SheetHeader>
            <SheetBody>{list}</SheetBody>
            <SheetDescription>{description}</SheetDescription>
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
          {list}
          <PopoverDescription>{description}</PopoverDescription>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The reader's own languages first, then the ones with most chapters, then by name. */
function sortOptions(choice: ChapterLanguageChoice): readonly ChapterLanguageOption[] {
  const own = contentSelectionLanguages(choice.settings) ?? [];
  const rank = ({ tag }: ChapterLanguageOption) => {
    const index = own.findIndex((language) => chapterLanguageAllowed([language], tag));
    return index === -1 ? own.length : index;
  };
  return [...choice.options].sort(
    (left, right) =>
      rank(left) - rank(right) ||
      (right.count ?? 0) - (left.count ?? 0) ||
      left.tag.localeCompare(right.tag),
  );
}

/** Every chapter in every language; unknown while one of them was never loaded. */
function totalCount(options: readonly ChapterLanguageOption[]): number | undefined {
  return options.reduce<number | undefined>(
    (total, { count }) => (total === undefined || count === undefined ? undefined : total + count),
    0,
  );
}

/** The title's own languages, each by its short code and its own name, then all of them. */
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
  const shownTags = new Set(choice.selection.kind === 'only' ? choice.selection.tags : []);

  return (
    <div className="flex flex-col gap-3">
      {choice.offline ? (
        <p className="type-meta text-muted-foreground">
          {t({
            id: 'chapters.language.offline',
            message: "You're offline, so only saved languages are listed.",
          })}
        </p>
      ) : null}
      <ul className="flex flex-col divide-y divide-border">
        {sortOptions(choice).map(({ tag, count }) => {
          const unknown = tag === UNKNOWN_LANGUAGE_TAG;
          return (
            <LanguageRow
              key={tag}
              mark={unknown ? <Globe aria-hidden className="size-4" /> : tag.toUpperCase()}
              label={unknown ? nameOf(tag) : nativeNameOf(tag)}
              {...(unknown ? {} : { lang: tag })}
              count={count}
              selected={shownTags.has(tag)}
              onSelect={() => onChoose({ kind: 'only', tags: [tag] })}
            />
          );
        })}
        <LanguageRow
          mark={<Globe aria-hidden className="size-4" />}
          label={selectionName(ALL_CONTENT_LANGUAGES)}
          count={totalCount(choice.options)}
          selected={choice.selection.kind === 'all'}
          onSelect={() => onChoose(ALL_CONTENT_LANGUAGES)}
        />
        {/* The way back, only once this title left the general setting. */}
        {choice.title === undefined ? null : (
          <LanguageRow
            mark={<Undo2 aria-hidden className="size-4" />}
            label={t({ id: 'chapters.language.settings', message: 'Same as my settings' })}
            detail={selectionName(choice.settings)}
            selected={false}
            onSelect={() => onChoose(undefined)}
          />
        )}
      </ul>
    </div>
  );
}

function LanguageRow({
  mark,
  label,
  lang,
  detail,
  count,
  selected,
  onSelect,
}: {
  /** The short code, or an icon where there is none. */
  readonly mark: ReactNode;
  readonly label: string;
  /** The language the label is written in, when it is not the app's. */
  readonly lang?: string;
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
          {/* The name beside it says the same in words. */}
          <span aria-hidden className="flex min-w-10 shrink-0 items-center font-semibold">
            {mark}
          </span>
          <span className="flex min-w-0 flex-1 flex-col text-start">
            <span lang={lang} className="wrap-break-word">
              {label}
            </span>
            {detail === undefined ? null : (
              <span className="type-meta wrap-break-word text-muted-foreground">{detail}</span>
            )}
          </span>
          {selected ? <Check aria-hidden className="size-4 shrink-0" /> : null}
          {count === undefined ? null : (
            <span className="shrink-0 text-muted-foreground tabular-nums">
              <span aria-hidden>{count}</span>
              <span className="sr-only">
                {t({
                  id: 'chapters.language.count',
                  message: plural(count, { one: '# chapter', other: '# chapters' }),
                })}
              </span>
            </span>
          )}
        </button>
      </ListRow>
    </li>
  );
}
