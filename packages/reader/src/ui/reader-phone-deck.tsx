import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type Ref,
  type UIEvent,
} from 'react';
import { ChevronsLeft, ChevronsRight, Languages, Settings, X } from 'lucide-react';
import { cn, useStateReducer } from '@app/design-system';
import type { KeyboardShortcut } from '@app/shared';
import type { ReaderChromeLabels } from './reader-chrome.js';
import { chapterNumberLabel } from './reading-label.js';
import { StageIconButton, StagePlate } from './stage-controls.js';

/** One filmstrip page and its gap (`w-12` + `gap-1.5`), in CSS pixels. */
const FILM_STEP_PX = 54;
/** Pages kept drawn past each edge, so a slow drag never shows an empty frame. */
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
  readonly labels: ReaderChromeLabels;
}

/**
 * Phones (§7.6): every control in thumb reach, on one stage plate. What is being read with
 * chapters, settings and the way out; the pages as a filmstrip; then the chapter steps around the
 * page count.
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
  labels: copy,
}: ReaderPhoneDeckProps) {
  const hasSeries = seriesTitle !== undefined && seriesTitle !== '';
  const heading = hasSeries ? seriesTitle : chapterTitle;
  const chapter = hasSeries
    ? (chapterNumberLabel(chapterTitle, copy.chapterNumber) ?? chapterTitle)
    : undefined;
  const meta = [chapter, chapterLanguage?.toUpperCase()].filter(Boolean).join(' · ');
  return (
    <div className="pb-3">
      <div
        data-testid="reader-chrome-plate-phone-deck"
        className="relative isolate flex flex-col gap-1 p-1.5"
      >
        <StagePlate />
        <div data-reader-chrome-row="title" className="flex items-center">
          <div data-testid="reader-deck-title" className="flex min-w-0 flex-1 flex-col ps-2.5">
            {heading ? (
              <span className="truncate type-stage-chrome-title text-stage-foreground">
                {heading}
              </span>
            ) : null}
            {meta === '' ? null : (
              <span className="truncate type-meta text-stage-muted-foreground">{meta}</span>
            )}
          </div>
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
            <Settings className="size-5" />
          </StageIconButton>
          {onClose ? (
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

/** The pages whose thumbnails are drawn for a scroll position (1-based, inclusive). */
function filmWindow(scrollLeft: number, width: number): FilmWindow {
  const reach = width > 0 ? width : FILM_DEFAULT_WIDTH_PX;
  return {
    first: Math.floor(scrollLeft / FILM_STEP_PX) + 1 - FILM_OVERSCAN,
    last: Math.ceil((scrollLeft + reach) / FILM_STEP_PX) + FILM_OVERSCAN,
  };
}

/**
 * The chapter as numbered frames. Every page has a button; only frames near the visible stretch
 * draw a picture, so a 300-page chapter decodes a dozen thumbnails, not 300.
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
    () => filmWindow(Math.max(0, (currentPage - 4) * FILM_STEP_PX), 0),
  );
  const shownRef = useRef(false);

  // The current page sits in the middle: at once when the deck opens, gliding while it is open.
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (strip === null || !visible) {
      shownRef.current = false;
      return;
    }
    const left = Math.max(0, (currentPage - 0.5) * FILM_STEP_PX - strip.clientWidth / 2);
    const glide = shownRef.current && !reducedMotion;
    shownRef.current = true;
    strip.scrollTo?.({ left, behavior: glide ? 'smooth' : 'instant' });
    if (!glide) setRange(filmWindow(left, strip.clientWidth));
  }, [currentPage, reducedMotion, setRange, visible]);

  const handleScroll = useCallback(
    (event: UIEvent<HTMLFieldSetElement>) => {
      setRange(filmWindow(event.currentTarget.scrollLeft, event.currentTarget.clientWidth));
    },
    [setRange],
  );

  return (
    <fieldset
      ref={stripRef}
      aria-label={copy.pages}
      data-testid="reader-filmstrip"
      onScroll={handleScroll}
      className="scrollbar-none -mx-1.5 flex min-w-0 gap-1.5 overflow-x-auto overscroll-x-contain px-3 py-1"
    >
      {Array.from({ length: totalPages }, (_, index) => {
        const page = index + 1;
        const drawn = visible && page >= range.first && page <= range.last;
        return (
          <FilmFrame
            key={page}
            page={page}
            label={copy.pageNumber(page)}
            current={page === currentPage}
            renderThumbnail={drawn ? renderPageThumbnail : undefined}
            onSelect={onPageChange}
          />
        );
      })}
    </fieldset>
  );
}

const FilmFrame = memo(function FilmFrame({
  page,
  label,
  current,
  renderThumbnail,
  onSelect,
}: {
  readonly page: number;
  readonly label: string;
  readonly current: boolean;
  readonly renderThumbnail: ((page: number) => ReactNode) | undefined;
  readonly onSelect: ((page: number) => void) | undefined;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      onClick={() => onSelect?.(page)}
      className={cn(
        'relative h-17 w-12 shrink-0 overflow-hidden rounded-control bg-stage-tile transition-transform hover:bg-stage-foreground/10 active:scale-96 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-stage-foreground',
        // Set off from the picture: most pages are as white as the outline.
        current ? 'outline-2 outline-offset-2 outline-stage-foreground' : 'outline-none',
      )}
    >
      {renderThumbnail?.(page)}
      <span
        aria-hidden="true"
        className={cn(
          'absolute right-0.5 bottom-0.5 rounded-badge px-1.5 type-micro tabular-nums',
          current
            ? 'bg-stage-selected text-stage-selected-foreground'
            : 'bg-glass-stage text-stage-foreground',
        )}
      >
        {page}
      </span>
    </button>
  );
});
