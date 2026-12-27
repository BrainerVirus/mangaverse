/* oxlint-disable shadcn/no-inline-styles -- each filmstrip frame sits at its page's computed offset, which cannot be a static class. */
import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type UIEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { ChevronsLeft, ChevronsRight, Languages, X } from 'lucide-react';
import { GearIcon, cn, useStateReducer } from '@app/design-system';
import type { KeyboardShortcut } from '@app/shared';
import type { ReaderChromeLabels } from './reader-chrome.js';
import { chapterNumberLabel, type ChapterNumberLabel } from './reading-label.js';
import { StageIconButton, StagePlate } from './stage-controls.js';

/** A filmstrip frame (`w-12`), and the frame with its gap, at the default root size. */
const FILM_FRAME_PX = 48;
const FILM_STEP_PX = 54;
/** The gap, and the frame with its gap, in `--spacing` units. */
const FILM_GAP_UNITS = 1.5;
const FILM_STEP_UNITS = 13.5;
/** Pages kept mounted past each edge, so a slow drag never shows an empty frame. */
const FILM_OVERSCAN = 2;
/** The strip's reach before it has a measured width: a phone shows about seven pages. */
const FILM_DEFAULT_WIDTH_PX = 390;

export interface ReaderPhoneDeckProps {
  readonly visible: boolean;
  readonly chapterTitle: string | undefined;
  readonly seriesTitle: string | undefined;
  readonly chapterLanguage: string | undefined;
  readonly currentPage: number;
  readonly totalPages: number;
  readonly showPageNumber: boolean;
  readonly reducedMotion: boolean;
  readonly renderPageThumbnail: ((page: number) => ReactNode) | undefined;
  readonly onPageChange: ((page: number) => void) | undefined;
  readonly onOpenChapters: (() => void) | undefined;
  readonly onOpenSettings: (() => void) | undefined;
  readonly onClose: (() => void) | undefined;
  readonly onPreviousChapter: (() => void) | undefined;
  readonly onNextChapter: (() => void) | undefined;
  readonly shortcuts: readonly KeyboardShortcut[] | undefined;
  readonly settingsButtonRef: Ref<HTMLButtonElement> | undefined;
  readonly chaptersButtonRef: Ref<HTMLButtonElement> | undefined;
  /** Omit the duplicate title and close button when the top-left ReaderBackPill owns them. */
  readonly hideTitleControl?: boolean | undefined;
  readonly labels: ReaderChromeLabels;
}

interface DeckTitleLinesProps {
  readonly chapterTitle: string | undefined;
  readonly seriesTitle: string | undefined;
  readonly chapterLanguage: string | undefined;
  readonly chapterNumber: ChapterNumberLabel;
}

/** What is being read: the series over its chapter and language, or the chapter title alone. */
function DeckTitleLines({
  chapterTitle,
  seriesTitle,
  chapterLanguage,
  chapterNumber,
}: DeckTitleLinesProps) {
  const hasSeries = seriesTitle !== undefined && seriesTitle !== '';
  const heading = hasSeries ? seriesTitle : chapterTitle;
  const chapter = hasSeries
    ? (chapterNumberLabel(chapterTitle, chapterNumber) ?? chapterTitle)
    : undefined;
  const meta = [chapter, chapterLanguage?.toUpperCase()].filter(Boolean).join(' · ');
  return (
    <>
      {heading ? (
        <span className="truncate type-stage-chrome-title text-stage-foreground">{heading}</span>
      ) : null}
      {meta === '' ? null : (
        <span className="truncate type-meta text-stage-muted-foreground">{meta}</span>
      )}
    </>
  );
}

/**
 * The deck's box without its controls, for the loading stage to measure. Its rows match
 * `ReaderPhoneDeck`'s: the top row beside 44px buttons, the filmstrip, then the chapter steps.
 */
export function ReaderPhoneDeckSpacer({
  hideTitleControl = false,
  ...props
}: DeckTitleLinesProps & { readonly hideTitleControl?: boolean }) {
  return (
    <div className="pb-3">
      <div className="flex flex-col gap-1 p-1.5">
        <div className="flex min-h-11 items-center">
          {hideTitleControl ? (
            <div className="flex min-w-0 flex-1 items-center ps-2.5">
              {props.chapterLanguage ? (
                <span className="rounded-badge bg-stage-tile px-2 py-0.5 type-meta text-stage-foreground uppercase">
                  {props.chapterLanguage}
                </span>
              ) : null}
            </div>
          ) : (
            <div className="flex min-w-0 flex-1 flex-col ps-2.5">
              <DeckTitleLines {...props} />
            </div>
          )}
        </div>
        <div className="h-19" />
        <div className="h-11" />
      </div>
    </div>
  );
}

/**
 * Phones (§7.6): thumb-reach controls on one stage plate complementing the persistent top-left
 * back pill. Chapters, settings (and chapter language when known); the pages as a filmstrip;
 * then the chapter steps around the page count. When rendered standalone without the top-left
 * back pill (`hideTitleControl = false`), row one also carries the title and exit button.
 */
export function ReaderPhoneDeck({
  visible,
  chapterTitle,
  seriesTitle,
  chapterLanguage,
  currentPage,
  totalPages,
  showPageNumber,
  reducedMotion,
  renderPageThumbnail,
  onPageChange,
  onOpenChapters,
  onOpenSettings,
  onClose,
  onPreviousChapter,
  onNextChapter,
  shortcuts,
  settingsButtonRef,
  chaptersButtonRef,
  hideTitleControl = false,
  labels: copy,
}: ReaderPhoneDeckProps) {
  return (
    <div className="pb-3">
      <div
        data-testid="reader-chrome-plate-phone-deck"
        className="relative isolate flex flex-col gap-1 p-1.5"
      >
        <StagePlate />
        <div
          data-reader-chrome-row={hideTitleControl ? 'actions' : 'title'}
          className="flex min-h-11 items-center"
        >
          {hideTitleControl ? (
            <div className="flex min-w-0 flex-1 items-center ps-2.5">
              {chapterLanguage ? (
                <span
                  data-testid="reader-deck-language"
                  className="rounded-badge bg-stage-tile px-2 py-0.5 type-meta text-stage-foreground uppercase"
                >
                  {chapterLanguage}
                </span>
              ) : null}
            </div>
          ) : (
            <div data-testid="reader-deck-title" className="flex min-w-0 flex-1 flex-col ps-2.5">
              <DeckTitleLines
                chapterTitle={chapterTitle}
                seriesTitle={seriesTitle}
                chapterLanguage={chapterLanguage}
                chapterNumber={copy.chapterNumber}
              />
            </div>
          )}
          {onOpenChapters ? (
            <StageIconButton
              label={copy.chapters}
              hasPopup
              onClick={onOpenChapters}
              ref={chaptersButtonRef}
            >
              <Languages className="size-5" />
            </StageIconButton>
          ) : null}
          <StageIconButton
            label={copy.settings}
            hasPopup
            onClick={onOpenSettings}
            ref={settingsButtonRef}
          >
            <GearIcon className="size-5" />
          </StageIconButton>
          {!hideTitleControl && onClose ? (
            <StageIconButton label={copy.closeReader} onClick={onClose}>
              <X className="size-5" />
            </StageIconButton>
          ) : null}
        </div>
        <ReaderFilmstrip
          visible={visible}
          currentPage={currentPage}
          totalPages={totalPages}
          reducedMotion={reducedMotion}
          renderPageThumbnail={renderPageThumbnail}
          onPageChange={onPageChange}
          labels={copy}
        />
        <div data-reader-chrome-row="chapters" className="flex items-center justify-between">
          <StageIconButton
            label={copy.previousChapter}
            action="prevChapter"
            shortcuts={shortcuts}
            disabled={!onPreviousChapter}
            onClick={onPreviousChapter}
          >
            <ChevronsLeft className="size-5" />
          </StageIconButton>
          {showPageNumber && visible ? (
            <span
              className="type-label text-stage-foreground tabular-nums"
              data-testid="reader-phone-page-count"
            >
              {currentPage} / {totalPages}
            </span>
          ) : null}
          <StageIconButton
            label={copy.nextChapter}
            action="nextChapter"
            shortcuts={shortcuts}
            disabled={!onNextChapter}
            onClick={onNextChapter}
          >
            <ChevronsRight className="size-5" />
          </StageIconButton>
        </div>
      </div>
    </div>
  );
}

interface FilmWindow {
  readonly first: number;
  readonly last: number;
}

/** The pages mounted for a scroll position (1-based, inclusive). */
function filmWindow(scrollLeft: number, width: number, step: number): FilmWindow {
  const reach = width > 0 ? width : FILM_DEFAULT_WIDTH_PX;
  return {
    first: Math.floor(scrollLeft / step) + 1 - FILM_OVERSCAN,
    last: Math.ceil((scrollLeft + reach) / step) + FILM_OVERSCAN,
  };
}

/** The strip's step in real pixels: the frames are sized in rem, so they follow the root size. */
function filmStep(strip: HTMLElement): number {
  const frame = strip.querySelector('button')?.offsetWidth ?? 0;
  return frame > 0 ? (frame * FILM_STEP_PX) / FILM_FRAME_PX : FILM_STEP_PX;
}

/** The page a key moves to from a focused frame; undefined leaves the key to the reader. */
function filmKeyTarget(key: string, page: number, totalPages: number): number | undefined {
  switch (key) {
    case 'ArrowRight':
      return Math.min(totalPages, page + 1);
    case 'ArrowLeft':
      return Math.max(1, page - 1);
    case 'Home':
      return 1;
    case 'End':
      return totalPages;
    default:
      return undefined;
  }
}

/**
 * The chapter as numbered frames. Only the frames near the visible stretch exist, so a 300-page
 * chapter mounts a dozen buttons, not 300. The strip is one tab stop, on the current page; the
 * arrow keys, Home and End move between frames.
 */
function ReaderFilmstrip({
  visible,
  currentPage,
  totalPages,
  reducedMotion,
  renderPageThumbnail,
  onPageChange,
  labels: copy,
}: Pick<
  ReaderPhoneDeckProps,
  | 'visible'
  | 'currentPage'
  | 'totalPages'
  | 'reducedMotion'
  | 'renderPageThumbnail'
  | 'onPageChange'
  | 'labels'
>) {
  const stripRef = useRef<HTMLFieldSetElement>(null);
  const [range, setRange] = useStateReducer<FilmWindow, FilmWindow>(
    (current, next) =>
      current.first === next.first && current.last === next.last ? current : next,
    () => filmWindow(Math.max(0, (currentPage - 4) * FILM_STEP_PX), 0, FILM_STEP_PX),
  );
  const [focusedPage, setFocusedPage] = useStateReducer<number | null, number | null>(
    (_current, next) => next,
    null,
  );
  const shownRef = useRef(false);

  // The current page sits in the middle: at once when the deck opens, gliding while it is open.
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (strip === null || !visible) {
      shownRef.current = false;
      return;
    }
    const step = filmStep(strip);
    const left = Math.max(0, (currentPage - 0.5) * step - strip.clientWidth / 2);
    const glide = shownRef.current && !reducedMotion;
    shownRef.current = true;
    strip.scrollTo?.({ left, behavior: glide ? 'smooth' : 'instant' });
    if (!glide) setRange(filmWindow(left, strip.clientWidth, step));
  }, [currentPage, reducedMotion, setRange, visible]);

  const handleScroll = useCallback(
    (event: UIEvent<HTMLFieldSetElement>) => {
      const strip = event.currentTarget;
      setRange(filmWindow(strip.scrollLeft, strip.clientWidth, filmStep(strip)));
    },
    [setRange],
  );

  const handleFrameKey = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, page: number) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = filmKeyTarget(event.key, page, totalPages);
      if (target === undefined) return;
      // The key moves along the strip; it must not turn the page as well.
      event.preventDefault();
      event.stopPropagation();
      // The target may be outside the mounted stretch: mount it, then focus it.
      flushSync(() => setFocusedPage(target));
      stripRef.current?.querySelector<HTMLElement>(`[data-film-page="${target}"]`)?.focus();
    },
    [setFocusedPage, totalPages],
  );

  // Focus that leaves the strip hands the tab stop back to the page being read.
  const handleFrameBlur = useCallback(
    (event: FocusEvent<HTMLButtonElement>) => {
      if (stripRef.current?.contains(event.relatedTarget) !== true) setFocusedPage(null);
    },
    [setFocusedPage],
  );

  // The tab stop stays mounted wherever the strip is scrolled, so focus is never dropped.
  const tabStop = Math.min(focusedPage ?? currentPage, totalPages);
  const pages = Array.from({ length: totalPages }, (_, index) => index + 1).filter(
    (page) => page === tabStop || (page >= range.first && page <= range.last),
  );

  return (
    <fieldset
      ref={stripRef}
      aria-label={copy.pages}
      data-testid="reader-filmstrip"
      onScroll={handleScroll}
      className="scrollbar-none -mx-1.5 flex min-w-0 overflow-x-auto overscroll-x-contain px-3 py-1"
    >
      <div
        className="relative h-17 shrink-0"
        style={{ width: `calc(var(--spacing) * ${totalPages * FILM_STEP_UNITS - FILM_GAP_UNITS})` }}
      >
        {pages.map((page) => (
          <FilmFrame
            key={page}
            page={page}
            label={copy.pageNumber(page)}
            current={page === currentPage}
            tabStop={page === tabStop}
            renderThumbnail={visible ? renderPageThumbnail : undefined}
            onSelect={onPageChange}
            onFocusPage={setFocusedPage}
            onBlur={handleFrameBlur}
            onKey={handleFrameKey}
          />
        ))}
      </div>
    </fieldset>
  );
}

const FilmFrame = memo(function FilmFrame({
  page,
  label,
  current,
  tabStop,
  renderThumbnail,
  onSelect,
  onFocusPage,
  onBlur,
  onKey,
}: {
  readonly page: number;
  readonly label: string;
  readonly current: boolean;
  readonly tabStop: boolean;
  readonly renderThumbnail: ((page: number) => ReactNode) | undefined;
  readonly onSelect: ((page: number) => void) | undefined;
  readonly onFocusPage: (page: number) => void;
  readonly onBlur: (event: FocusEvent<HTMLButtonElement>) => void;
  readonly onKey: (event: KeyboardEvent<HTMLButtonElement>, page: number) => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      tabIndex={tabStop ? 0 : -1}
      data-film-page={page}
      onClick={() => onSelect?.(page)}
      onFocus={() => onFocusPage(page)}
      onBlur={onBlur}
      onKeyDown={(event) => onKey(event, page)}
      style={{ left: `calc(var(--spacing) * ${(page - 1) * FILM_STEP_UNITS})` }}
      className={cn(
        'absolute top-0 h-17 w-12 overflow-hidden rounded-control bg-stage-tile transition-transform hover:bg-stage-foreground/10 active:scale-96 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-stage-foreground',
        // The theme's own primary; focus turns it white, as the ring would sit hidden under it.
        current
          ? 'outline-3 outline-app-primary focus-visible:outline-stage-foreground'
          : 'outline-none',
      )}
    >
      {renderThumbnail?.(page)}
      <span
        aria-hidden="true"
        className="absolute right-0.5 bottom-0.5 rounded-badge bg-glass-stage px-1.5 type-micro text-stage-foreground tabular-nums"
      >
        {page}
      </span>
    </button>
  );
});
