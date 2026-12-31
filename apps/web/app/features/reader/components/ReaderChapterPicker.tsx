import { useLingui } from '@lingui/react/macro';
import { LoaderCircle } from '@app/design-system/icons';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { SheetContent } from '@/components/LocalizedChrome';
import { useChapterLanguageName } from '@/features/library';
import { ChapterDrum } from './ChapterDrum.js';
import { ChapterWheel } from './ChapterWheel.js';
import { chaptersOfLanguage, closestChapter, readerLanguageFaces } from './language-faces.js';
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetHeader,
  SheetTitle,
  useStateReducer,
} from '@app/design-system';
import type { ReaderPageData } from '@app/reader/core';
import type { ReaderChapterPickerSlot } from '@app/reader/react';
import { READER_STAGE_OUTLINE_BUTTON_CLASS } from '@app/reader/ui';
import {
  chapterLanguageAllowed,
  normalizeChapterLanguage,
  normalizeDeclaredLanguages,
  UNKNOWN_LANGUAGE_TAG,
  type ChapterId,
} from '@app/shared';
import type { ReaderChapterList } from '../data/fetch-reader-page.js';
import {
  useChooseChapterLanguage,
  useLanguageChapters,
  useReaderChapters,
} from '../hooks/use-reader-chapters.js';

interface PickerProps {
  readonly slot: ReaderChapterPickerSlot;
  readonly data: ReaderPageData;
  readonly db: LocalDataHandle | null;
  readonly online: boolean;
  readonly onOpenChapter: (chapterId: ChapterId) => void;
}

/** The reader's chapters, one wheel per language, on the stage (DESIGN.md §7.6). */
export function ReaderChapterPicker(props: PickerProps) {
  const { slot, data, db } = props;
  const { t } = useLingui();
  const list = useReaderChapters({ db, data, open: slot.open });
  const side = slot.phoneLayout ? 'bottom' : 'right';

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
            <SheetTitle>{t({ id: 'reader.chrome.chapters', message: 'Chapters' })}</SheetTitle>
            <SheetClose label={t({ id: 'chrome.close', message: 'Close' })} className="-me-3" />
          </div>
        </SheetHeader>
        <SheetBody>
          <div className="flex flex-col py-3.5">
            {list.isError ? (
              <p role="alert" className="pb-3 type-meta text-stage-foreground">
                {t({ id: 'chapters.loadFailedMessage', message: 'Could not load chapters.' })}
              </p>
            ) : null}
            {/* Inside the sheet, so a closed one forgets the face it was turned to. */}
            {list.data === undefined ? null : <LanguageWheels {...props} list={list.data} />}
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function LanguageWheels({
  slot,
  data,
  db,
  online,
  list,
  onOpenChapter,
}: PickerProps & { readonly list: ReaderChapterList }) {
  const { t, i18n } = useLingui();
  const nameOf = useChapterLanguageName();
  const openChapter = list.saved.find((chapter) => chapter.id === data.chapterId);
  const openLanguage =
    openChapter === undefined
      ? (data.chapterLanguage ?? UNKNOWN_LANGUAGE_TAG)
      : normalizeChapterLanguage(openChapter.language);
  const languages = readerLanguageFaces({
    saved: list.saved,
    offered: list.canFetch
      ? normalizeDeclaredLanguages(list.mapping?.availableLanguages ?? [])
      : [],
    settings: list.settings,
    title: list.title,
    open: openLanguage,
    appLocale: i18n.locale,
  });
  // Turning only previews: the face is kept here and nothing is saved.
  const [turnedTo, turnTo] = useStateReducer<string | undefined, string | undefined>(
    (_, next) => next,
    undefined,
  );
  const index = Math.max(
    0,
    languages.indexOf(
      turnedTo !== undefined && languages.includes(turnedTo) ? turnedTo : openLanguage,
    ),
  );
  const front = languages[index];
  const unsaved =
    front !== undefined && chaptersOfLanguage(list.saved, front).length === 0 && list.canFetch;
  const fetch = useLanguageChapters({
    db,
    data,
    mapping: list.mapping,
    language: unsaved && online ? front : undefined,
  });
  const choose = useChooseChapterLanguage({ db, data });
  const [buttonSlot, setButtonSlot] = useStateReducer<HTMLElement | null, HTMLElement | null>(
    (_, next) => next,
    null,
  );

  const leaveFor = (chapterId: ChapterId) => {
    slot.onOpenChange(false);
    if (chapterId !== data.chapterId) onOpenChapter(chapterId);
  };
  const open = (chapterId: ChapterId, language: string) => {
    if (choose.isPending) return;
    // A language the title already lets through needs no choice: Next stays in it by itself.
    if (chapterId === data.chapterId || chapterLanguageAllowed(list.languages, language)) {
      leaveFor(chapterId);
      return;
    }
    choose.mutate(language, { onSuccess: () => leaveFor(chapterId) });
  };

  return (
    <div className="flex flex-col gap-3" aria-busy={choose.isPending}>
      {choose.isError ? (
        <p role="alert" className="type-meta text-stage-foreground">
          {t({
            id: 'chapters.language.saveError',
            message: 'Could not save the chapter language.',
          })}
        </p>
      ) : null}
      <ChapterDrum
        languages={languages.map((tag) => ({ tag, name: nameOf(tag) }))}
        index={index}
        onSelect={(next) => turnTo(languages[next])}
        renderFace={(language, isFront) => {
          const chapters = chaptersOfLanguage(list.saved, language);
          if (chapters.length === 0) {
            return (
              <FaceNote
                language={language}
                state={
                  isFront && fetch.isError && !fetch.isFetching
                    ? 'failed'
                    : !online
                      ? 'offline'
                      : !list.canFetch || (isFront && fetch.isSuccess)
                        ? 'empty'
                        : 'loading'
                }
                onRetry={() => void fetch.refetch()}
              />
            );
          }
          return (
            <ChapterWheel
              // Another chapter is another wheel: it opens centered on it.
              key={data.chapterId}
              readIds={list.readIds}
              chapters={chapters}
              current={data.chapterId}
              startAt={
                language === openLanguage
                  ? data.chapterId
                  : closestChapter(chapters, openChapter?.index ?? 0)?.id
              }
              buttonSlot={isFront ? buttonSlot : null}
              onOpenChapter={(chapterId) => open(chapterId, language)}
            />
          );
        }}
      />
      {/* The confirm button stays put while the drum turns, and names the face in front. */}
      <div ref={setButtonSlot} data-chapter-confirm="" className="min-h-11" />
    </div>
  );
}

/** A face without chapters yet, the size of a wheel so nothing moves when they arrive. */
function FaceNote({
  language,
  state,
  onRetry,
}: {
  readonly language: string;
  readonly state: 'loading' | 'failed' | 'offline' | 'empty';
  readonly onRetry: () => void;
}) {
  const { t } = useLingui();
  const name = useChapterLanguageName('inline')(language);
  const message = {
    loading: t({ id: 'chapters.face.loading', message: `Loading the chapters in ${name}…` }),
    failed: t({ id: 'chapters.face.failed', message: `Could not load the chapters in ${name}.` }),
    offline: t({
      id: 'chapters.face.offline',
      message: `You're offline. Connect to load the chapters in ${name}.`,
    }),
    empty: t({ id: 'chapters.face.empty', message: `No chapters in ${name} at this shop.` }),
  }[state];
  return (
    <div className="relative text-stage-foreground">
      {/* The wheel's own height, whatever the screen. */}
      <div aria-hidden="true" data-chapter-wheel="" data-drum-tread="" />
      <div
        data-drum-note=""
        className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center"
      >
        {state === 'loading' ? (
          <LoaderCircle aria-hidden className="size-6 animate-spin motion-reduce:animate-none" />
        ) : null}
        <p
          role={state === 'failed' ? 'alert' : 'status'}
          className="type-meta text-stage-foreground"
        >
          {message}
        </p>
        {state === 'failed' ? (
          <button
            type="button"
            onClick={(event) => {
              // The button goes away while it loads; the wheel's own box takes the focus.
              event.currentTarget
                .closest<HTMLElement>('[data-drum-face]')
                ?.focus({ preventScroll: true });
              onRetry();
            }}
            className={READER_STAGE_OUTLINE_BUTTON_CLASS}
          >
            {t({ id: 'state.error.retry', message: 'Retry' })}
          </button>
        ) : null}
      </div>
    </div>
  );
}
