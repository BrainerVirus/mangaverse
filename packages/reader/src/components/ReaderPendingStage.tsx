/* oxlint-disable shadcn/no-inline-styles -- the stage colour is the reader's own setting, a runtime value that cannot be a static class. */
import { withLabelDefaults } from '../ui/label-defaults.js';
import { ReaderPageColor } from './ReaderPageColor.js';
import type { CSSProperties } from 'react';
import {
  ReaderBackPill,
  DEFAULT_READER_BACK_PILL_LABELS,
  type ReaderBackPillLabels,
} from '../ui/reader-back-pill.js';
import {
  chapterNumberLabel,
  DEFAULT_CHAPTER_NUMBER_LABEL,
  type ChapterNumberLabel,
} from '../ui/reading-label.js';
import { ReaderPhoneDeckSpacer } from '../ui/reader-phone-deck.js';
import { resolvePagedFitInput } from '../core/page-fit.js';
import { pendingVisiblePages } from '../core/pending-pages.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import { readerStageTone } from '../stage-tone.js';
import type { ReaderSessionInput, ReaderState } from '../core/types.js';
import type { ReaderChromeInsets } from './use-reader-chrome-insets.js';
import { ReaderPagedLayer } from './ReaderPagedLayer.js';
import { ReaderScrollLayer } from './ReaderScrollLayer.js';

const PENDING_STAGE_TEST_IDS = {
  loading: 'reader-loading',
  hydrating: 'reader-hydrating',
} as const;

export interface ReaderStageHeaderLabels extends ReaderBackPillLabels {
  /** The compact reading label's chapter-number prefix. */
  readonly chapterNumber: ChapterNumberLabel;
}

const DEFAULT_READER_STAGE_HEADER_LABELS: ReaderStageHeaderLabels = {
  ...DEFAULT_READER_BACK_PILL_LABELS,
  chapterNumber: DEFAULT_CHAPTER_NUMBER_LABEL,
};

export interface ReaderPendingStageLabels extends ReaderStageHeaderLabels {
  /** The screen-reader status for the empty loading stage. */
  readonly pendingLoading: string;
  /** The screen-reader status while provider pages hydrate. */
  readonly pendingHydrating: string;
}

export const DEFAULT_READER_PENDING_STAGE_LABELS: ReaderPendingStageLabels = {
  ...DEFAULT_READER_STAGE_HEADER_LABELS,
  pendingLoading: 'Loading chapter…',
  pendingHydrating: 'Loading chapter pages…',
};

/** The chapter's settings and session, known while its pages are still on their way. */
export interface ReaderPendingSession {
  readonly data: ReaderPageData;
  readonly readerState: ReaderState;
  readonly sessionInput: ReaderSessionInput;
  /** The band the loaded page will leave for the chrome. */
  readonly chrome: ReaderChromeInsets;
}

const noop = () => {};

/**
 * The reader stage before the pages arrive. It is the surface the pages will
 * land on: the same box (it reports the viewport the session sizes from), the
 * same stage colour, and the same paged layer or strip, holding placeholder
 * pages sized by the same fit and layout math. Without the chapter's settings
 * (the local read has not returned) the stage stays empty rather than guess a
 * shape that would then change.
 */
export function ReaderPendingStage({
  kind,
  session,
  containerRef,
  reducedMotion,
  onClose,
  labels,
}: {
  readonly kind: keyof typeof PENDING_STAGE_TEST_IDS;
  readonly session: ReaderPendingSession | null;
  readonly containerRef: (node: HTMLDivElement | null) => void;
  readonly reducedMotion: boolean;
  readonly onClose: (() => void) | undefined;
  /** Caller-supplied copy; each key falls back to the English default. */
  readonly labels?: Partial<ReaderPendingStageLabels> | undefined;
}) {
  const copy = withLabelDefaults(DEFAULT_READER_PENDING_STAGE_LABELS, labels);
  const title = session?.data.chapter.title ?? '';
  const backgroundColor = session?.data.settings.backgroundColor;
  return (
    <div
      ref={containerRef}
      className={
        session === null
          ? 'relative h-full w-full overflow-hidden bg-black'
          : 'reader-stage-background relative h-full w-full overflow-hidden'
      }
      style={
        session === null
          ? undefined
          : ({ '--reader-stage-color': session.data.settings.backgroundColor } as CSSProperties)
      }
      data-testid={PENDING_STAGE_TEST_IDS[kind]}
      // Without settings the stage is the default black one.
      data-stage-tone={backgroundColor === undefined ? 'dark' : readerStageTone(backgroundColor)}
      aria-busy="true"
    >
      <ReaderPageColor color={backgroundColor ?? '#000000'} />
      {session === null ? null : <PendingPages session={session} reducedMotion={reducedMotion} />}
      {session?.chrome.deckPinned ? (
        // Laid out but never painted: its measured height is the one the loaded deck will take.
        <div
          ref={session.chrome.deckRef}
          aria-hidden="true"
          data-testid="reader-deck-spacer"
          className="safe-area-x safe-area-bottom pointer-events-none invisible absolute inset-x-0 bottom-0"
        >
          <ReaderPhoneDeckSpacer
            chapterTitle={session.data.chapter.title}
            seriesTitle={session.data.seriesTitle}
            chapterLanguage={session.data.chapterLanguage}
            chapterNumber={copy.chapterNumber}
            hideTitleControl={onClose !== undefined}
          />
        </div>
      ) : null}
      <ReaderStageHeader
        title={title}
        seriesTitle={session?.data.seriesTitle}
        onClose={onClose}
        absolute
        labels={copy}
      />
      <output className="sr-only">
        {kind === 'hydrating' ? copy.pendingHydrating : copy.pendingLoading}
      </output>
    </div>
  );
}

/**
 * The stage's top row before the pages arrive: the back pill, carrying what is
 * being read and truncating at any width (the title alone when there is no way
 * out). It sits where the reader chrome's own pill will, inside the reader's
 * surface, which already starts below the desktop title bar.
 */
export function ReaderStageHeader({
  title,
  seriesTitle,
  onClose,
  absolute = false,
  labels,
}: {
  readonly title: string;
  readonly seriesTitle?: string | undefined;
  readonly onClose: (() => void) | undefined;
  /** Float over the stage instead of taking a row of its own. */
  readonly absolute?: boolean;
  /** Caller-supplied copy; each key falls back to the English default. */
  readonly labels?: Partial<ReaderStageHeaderLabels> | undefined;
}) {
  const copy = withLabelDefaults(DEFAULT_READER_STAGE_HEADER_LABELS, labels);
  const hasSeries = seriesTitle !== undefined && seriesTitle !== '';
  const hasTitle = title !== undefined && title !== '';
  const label = hasSeries ? seriesTitle : hasTitle ? title : undefined;
  // The same series-over-chapter two-line control the chrome title uses: the chapter metadata is
  // the parsed chapter number when the title names one, else the full chapter title.
  const meta =
    hasSeries && hasTitle ? (chapterNumberLabel(title, copy.chapterNumber) ?? title) : '';
  const accessibleLabel = [label, meta]
    .filter((part) => part !== undefined && part !== '')
    .join(' ');
  if (label === undefined && onClose === undefined) return null;
  return (
    <div
      data-testid="reader-stage-header"
      className={
        absolute
          ? 'safe-area-x safe-area-top absolute inset-x-0 top-0 z-10 mt-1.5 pb-3'
          : 'safe-area-x safe-area-top mt-1.5 pb-3'
      }
    >
      <div className="mx-auto flex w-full max-w-page items-center">
        {onClose === undefined ? (
          <span className="min-w-0 truncate text-white">{accessibleLabel}</span>
        ) : (
          <ReaderBackPill
            label={label ?? ''}
            meta={meta}
            animate={false}
            onClick={onClose}
            labels={copy}
          />
        )}
      </div>
    </div>
  );
}

/** The first page slot(s) the loaded chapter will show, through the loaded layers. */
function PendingPages({
  session: { data, readerState, sessionInput, chrome },
  reducedMotion,
}: {
  readonly session: ReaderPendingSession;
  readonly reducedMotion: boolean;
}) {
  const pages = pendingVisiblePages(sessionInput);
  if (readerState.mode === 'scroll') {
    return (
      <ReaderScrollLayer
        data={{ ...data, chapter: { ...data.chapter, pages, pageCount: pages.length } }}
        readerState={readerState}
        cacheContext={null}
        reducedMotion={reducedMotion}
        onActivePageChange={noop}
        onHandle={noop}
        onBack={undefined}
        onChapterEnd={undefined}
        onPageMetric={noop}
      />
    );
  }
  return (
    <ReaderPagedLayer
      readerState={readerState}
      visiblePages={pages}
      data={data}
      fitInput={resolvePagedFitInput({
        viewport: sessionInput.viewport,
        fitMode: readerState.settings.fitMode,
        pageCount: pages.length,
        insets: chrome.insets,
      })}
      reservedInsets={chrome.deckPinned ? chrome.insets : undefined}
      cacheContext={null}
      imageSmoothing={data.engineSettings.imageSmoothing !== false}
      setPagedLayer={noop}
      setPageTransitionLayer={noop}
      onPointerDown={noop}
      onPointerMove={noop}
      onPointerUp={noop}
      onSkip={noop}
      onBack={undefined}
      onPageMetric={noop}
    />
  );
}
