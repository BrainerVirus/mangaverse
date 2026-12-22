import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { Check, ChevronDown, LoaderCircle } from 'lucide-react';
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { SheetContent } from '@/components/LocalizedChrome';
import { useChapterLanguageName, useChapterVirtualizer } from '@/features/library';
import {
  cn,
  Sheet,
  SheetBody,
  SheetClose,
  SheetDescription,
  SheetHeader,
  SheetSection,
  SheetTitle,
  useStateReducer,
} from '@app/design-system';
import type { ReaderPageData } from '@app/reader/core';
import type { ReaderChapterPickerSlot } from '@app/reader/react';
import {
  ALL_CONTENT_LANGUAGES,
  normalizeChapterLanguage,
  type Chapter,
  type ChapterId,
  type ContentSelection,
} from '@app/shared';
import { useReaderChapters } from '../hooks/use-reader-chapters.js';

/** The reader's chapter list and the title's chapter language, on the stage (DESIGN.md §7.6). */
export function ReaderChapterPicker({
  slot,
  data,
  db,
  online,
  onOpenChapter,
}: {
  readonly slot: ReaderChapterPickerSlot;
  readonly data: ReaderPageData;
  readonly db: LocalDataHandle | null;
  readonly online: boolean;
  readonly onOpenChapter: (chapterId: ChapterId) => void;
}) {
  const { t } = useLingui();
  const { list, isError, options, language } = useReaderChapters({
    db,
    data,
    open: slot.open,
    online,
  });
  const side = slot.phoneLayout ? 'bottom' : 'right';
  const failure = language.saveFailed
    ? t({ id: 'chapters.language.saveError', message: 'Could not save the chapter language.' })
    : language.loadFailed || isError
      ? t({ id: 'chapters.loadFailedMessage', message: 'Could not load chapters.' })
      : undefined;
  // One language and no choice to undo leaves nothing to pick.
  const showLanguages = list !== undefined && (options.length > 1 || language.title !== undefined);

  return (
    <Sheet open={slot.open} onOpenChange={slot.onOpenChange}>
      <SheetContent
        side={side}
        layout="fixed"
        surface="reader"
        data-testid="reader-chapter-picker"
        className={slot.phoneLayout ? 'max-h-5/6' : 'max-w-md'}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          slot.restoreFocus();
        }}
      >
        <SheetHeader>
          <div className="flex items-center justify-between gap-2 pt-1">
            <SheetTitle>
              {t({ id: 'reader.chrome.chaptersAndLanguage', message: 'Chapters and language' })}
            </SheetTitle>
            <SheetClose label={t({ id: 'chrome.close', message: 'Close' })} className="-me-3" />
          </div>
          {showLanguages ? (
            <SheetDescription>
              {t({
                id: 'chapters.language.description',
                message: 'Only for this title. Your general setting stays the same.',
              })}
            </SheetDescription>
          ) : null}
        </SheetHeader>
        <SheetBody>
          <div className="flex flex-col py-3.5">
            {failure === undefined ? null : (
              <p role="alert" className="pb-3 type-meta text-stage-foreground">
                {failure}
              </p>
            )}
            {showLanguages ? (
              <LanguageSection
                options={options}
                title={language.title}
                isPending={language.isPending}
                offline={!online}
                onChoose={language.choose}
              />
            ) : null}
            {list === undefined ? null : (
              <SheetSection title={t({ id: 'chapters.title', message: 'Chapters' })}>
                <ChapterRows
                  // A new language is a new list: it opens at its own nearest place.
                  key={list.chapters[0]?.id ?? 'none'}
                  chapters={list.chapters}
                  current={data.chapterId}
                  onOpenChapter={(chapterId) => {
                    slot.onOpenChange(false);
                    if (chapterId !== data.chapterId) onOpenChapter(chapterId);
                  }}
                />
              </SheetSection>
            )}
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function LanguageSection({
  options,
  title,
  isPending,
  offline,
  onChoose,
}: {
  readonly options: readonly { readonly tag: string; readonly count?: number }[];
  readonly title: ContentSelection | undefined;
  readonly isPending: boolean;
  readonly offline: boolean;
  readonly onChoose: (selection: ContentSelection | undefined) => void;
}) {
  const { t } = useLingui();
  const nameOf = useChapterLanguageName();
  const chosen = new Set(title?.kind === 'only' ? title.tags : []);
  // A source can offer dozens of languages: the ones without saved chapters wait behind a button,
  // so the chapters stay in view.
  const [showUnsaved, setShowUnsaved] = useStateReducer<boolean, boolean>((_, next) => next, false);
  const near = options.filter((option) => option.count !== undefined || chosen.has(option.tag));
  const shown = showUnsaved ? options : near;
  const heading = t({ id: 'chapters.language.title', message: 'Chapter language' });
  return (
    <SheetSection title={heading}>
      <fieldset
        aria-label={heading}
        aria-busy={isPending}
        className="flex min-w-0 flex-wrap gap-1.5"
      >
        <LanguageChip
          label={t({ id: 'chapters.language.settings', message: 'Same as my settings' })}
          selected={title === undefined}
          busy={isPending && title === undefined}
          onSelect={() => onChoose(undefined)}
        />
        {shown.map((option) => (
          <LanguageChip
            key={option.tag}
            label={nameOf(option.tag)}
            count={option.count}
            selected={chosen.has(option.tag)}
            busy={isPending && chosen.has(option.tag)}
            onSelect={() => onChoose({ kind: 'only', tags: [option.tag] })}
          />
        ))}
        <LanguageChip
          label={t({ id: 'chapters.language.all', message: 'All languages' })}
          selected={title?.kind === 'all'}
          busy={isPending && title?.kind === 'all'}
          onSelect={() => onChoose(ALL_CONTENT_LANGUAGES)}
        />
        {near.length < options.length ? (
          <button
            type="button"
            aria-expanded={showUnsaved}
            onClick={() => setShowUnsaved(!showUnsaved)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-3 type-label text-stage-foreground outline-none hover:bg-stage-foreground/10 focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-inset"
          >
            {t({ id: 'chapters.language.fromSource', message: 'Load from the source' })}
            <ChevronDown aria-hidden className={cn('size-4', showUnsaved && 'rotate-180')} />
          </button>
        ) : null}
      </fieldset>
      {offline ? (
        <p className="type-meta text-stage-muted-foreground">
          {t({
            id: 'chapters.language.offline',
            message: "You're offline, so only saved languages are listed.",
          })}
        </p>
      ) : null}
    </SheetSection>
  );
}

function LanguageChip({
  label,
  count,
  selected,
  busy,
  onSelect,
}: {
  readonly label: string;
  readonly count?: number | undefined;
  readonly selected: boolean;
  readonly busy: boolean;
  readonly onSelect: () => void;
}) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'inline-flex min-h-11 items-center gap-1.5 rounded-control px-3 type-label outline-none focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-inset',
        selected
          ? 'bg-stage-selected text-stage-selected-foreground focus-visible:ring-stage-selected-foreground'
          : 'bg-stage-tile text-stage-foreground hover:bg-stage-foreground/10',
      )}
    >
      {busy ? (
        <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
      ) : null}
      <span className="text-start">{label}</span>
      {count === undefined ? null : (
        <>
          <span aria-hidden="true" className="tabular-nums opacity-70">
            {count}
          </span>
          <span className="sr-only">
            {t({
              id: 'chapters.language.count',
              message: plural(count, { one: '# chapter', other: '# chapters' }),
            })}
          </span>
        </>
      )}
    </button>
  );
}

function ChapterRows({
  chapters,
  current,
  onOpenChapter,
}: {
  readonly chapters: readonly Chapter[];
  readonly current: ChapterId;
  readonly onOpenChapter: (chapterId: ChapterId) => void;
}) {
  const { t } = useLingui();
  const nameOf = useChapterLanguageName();
  const { containerRef, isVirtualized, rows, scrollMargin, scrollToRow, totalSize, measureRow } =
    useChapterVirtualizer(chapters.length);
  const currentIndex = chapters.findIndex((chapter) => chapter.id === current);
  const placedRef = useRef(false);
  const languages = new Set(chapters.map((chapter) => normalizeChapterLanguage(chapter.language)));

  // The open chapter is in view when the list appears; scrolling is the reader's after that.
  useLayoutEffect(() => {
    if (!isVirtualized || placedRef.current || currentIndex < 0) return;
    placedRef.current = true;
    scrollToRow(Math.max(0, currentIndex - 2));
  }, [currentIndex, isVirtualized, scrollToRow]);

  if (chapters.length === 0) {
    return (
      <p className="type-meta text-stage-muted-foreground">
        {t({
          id: 'reader.chapters.noneInLanguage',
          message: 'No saved chapters in this language.',
        })}
      </p>
    );
  }

  const row = (chapter: Chapter, placement?: { index: number; style: CSSProperties }) => {
    const isCurrent = chapter.id === current;
    return (
      <li
        key={chapter.id}
        {...(placement === undefined
          ? {}
          : { ref: measureRow, 'data-index': placement.index, style: placement.style })}
      >
        <button
          type="button"
          aria-current={isCurrent ? 'true' : undefined}
          onClick={() => onOpenChapter(chapter.id)}
          className={cn(
            'flex min-h-12 w-full items-center gap-3 rounded-control px-3 py-2 text-start text-sm font-medium text-stage-foreground hover:bg-stage-foreground/10 outline-none focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-inset',
            isCurrent && 'bg-stage-tile',
          )}
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="wrap-break-word">{chapter.title}</span>
            {languages.size > 1 ? (
              <span className="type-meta text-stage-muted-foreground">
                {nameOf(normalizeChapterLanguage(chapter.language))}
              </span>
            ) : null}
          </span>
          {isCurrent ? <Check aria-hidden className="size-4 shrink-0" /> : null}
        </button>
      </li>
    );
  };

  return (
    <ol
      ref={containerRef}
      aria-label={t({ id: 'chapters.title', message: 'Chapters' })}
      className={cn('flex flex-col', isVirtualized && 'relative')}
      {...(isVirtualized ? { style: { height: totalSize } } : {})}
    >
      {isVirtualized
        ? rows.map((item) =>
            row(chapters[item.index]!, {
              index: item.index,
              style: {
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${item.start - scrollMargin}px)`,
              },
            }),
          )
        : chapters.map((chapter) => row(chapter))}
    </ol>
  );
}
