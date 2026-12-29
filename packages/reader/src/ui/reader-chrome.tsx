import { useCallback, useId, useRef, type ReactNode, type RefObject } from 'react';
import { withLabelDefaults } from './label-defaults.js';
import { useGSAP } from '@gsap/react';
import {
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Columns2,
  List,
  Maximize2,
  MoreHorizontal,
  RectangleVertical,
  Rows3,
  Settings,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { cn, Separator, ToggleGroup, ToggleGroupItem, Tooltip } from '@app/design-system';
import type { KeyboardShortcut } from '@app/shared';
import {
  chromeShow,
  chromeHide,
  createReaderDeckMotion,
  DURATION,
  EASING,
  useGsapContext,
  useReducedMotion,
  type ReaderDeckMotion,
} from '@app/design-system/motion';
import {
  ReaderProgressRail,
  DEFAULT_READER_PROGRESS_RAIL_LABELS,
  type ReaderProgressRailLabels,
} from './reader-progress-rail.js';
import { ReaderPhoneDeck } from './reader-phone-deck.js';
import { StageIconButton, StagePlate } from './stage-controls.js';
import { DEFAULT_READER_BACK_PILL_LABELS, type ReaderBackPillLabels } from './reader-back-pill.js';
import {
  chapterNumberLabel,
  DEFAULT_CHAPTER_NUMBER_LABEL,
  type ChapterNumberLabel,
} from './reading-label.js';

export type ReaderMode = 'single' | 'double' | 'scroll' | 'webtoon';

type ReaderChromeMode = Exclude<ReaderMode, 'webtoon'>;

export interface ReaderChromeModeLabels {
  readonly single: string;
  readonly double: string;
  /** The continuous vertical strip (the `scroll` mode). */
  readonly scroll: string;
}

export interface ReaderChromeLabels extends ReaderBackPillLabels, ReaderProgressRailLabels {
  /** The toolbar's accessible name. */
  readonly controls: string;
  readonly previousChapter: string;
  readonly settings: string;
  /** Opens the chapter list and the title's chapter language. */
  readonly chapters: string;
  readonly moreControls: string;
  /** The phone filmstrip's group name. */
  readonly pages: string;
  readonly pageNumber: (page: number) => string;
  readonly maximize: string;
  readonly nextChapter: string;
  readonly previousPage: string;
  readonly nextPage: string;
  /** The view toggle's accessible group name. */
  readonly view: string;
  readonly modes: ReaderChromeModeLabels;
  /** The title control's chapter-number prefix. */
  readonly chapterNumber: ChapterNumberLabel;
  /** Metadata wording when the open chapter is fully saved and the connection is offline. */
  readonly offlineDownloaded: string;
  /** Quiet metadata indicator shown while Incognito mode is active. */
  readonly incognitoActive: string;
}

export const DEFAULT_READER_CHROME_LABELS: ReaderChromeLabels = {
  ...DEFAULT_READER_BACK_PILL_LABELS,
  ...DEFAULT_READER_PROGRESS_RAIL_LABELS,
  controls: 'Reader controls',
  previousChapter: 'Previous chapter',
  settings: 'Settings',
  chapters: 'Chapters and language',
  moreControls: 'More reader controls',
  pages: 'Pages',
  pageNumber: (page) => `Page ${page}`,
  maximize: 'Maximize',
  nextChapter: 'Next chapter',
  previousPage: 'Previous page',
  nextPage: 'Next page',
  view: 'View',
  modes: { single: 'Single', double: 'Double', scroll: 'Strip' },
  chapterNumber: DEFAULT_CHAPTER_NUMBER_LABEL,
  offlineDownloaded: 'Downloaded · Offline',
  incognitoActive: 'Incognito',
};

export interface ReaderChromeProps {
  visible: boolean;
  chapterTitle?: string;
  /** The series, the title control's first line. */
  seriesTitle?: string | undefined;
  /** Provider display name, quiet attribution in the title control's metadata line. */
  sourceName?: string;
  /** The chapter is fully saved and the connection is offline. */
  offline?: boolean;
  /** Private reading mode is active (progress and history paused). */
  incognito?: boolean;
  currentPage: number;
  totalPages: number;
  /** The "3 / 20" counter in the title metadata (the phone deck counter below `md`). */
  showPageNumber?: boolean;
  onPageChange?: (page: number) => void;
  mode?: ReaderMode;
  onModeChange?: (mode: ReaderMode) => void;
  onOpenSettings?: () => void;
  onOpenChapterActions?: (() => void) | undefined;
  onToggleFullscreen?: () => void;
  /** Jump to the previous chapter; disabled when absent. */
  onPreviousChapter?: (() => void) | undefined;
  /** Jump to the next chapter; disabled when absent. */
  onNextChapter?: (() => void) | undefined;
  /** Open the chapter list and language picker; its button is absent without one. */
  onOpenChapters?: (() => void) | undefined;
  /** The open chapter's language tag, shown beside its number on phones. */
  chapterLanguage?: string | undefined;
  /** A page's filmstrip thumbnail; nothing for a page that is not on this device yet. */
  renderPageThumbnail?: ((page: number) => ReactNode) | undefined;
  /** The configured bindings (defaults filled in) behind the Kbd hints. */
  shortcuts?: readonly KeyboardShortcut[];
  /**
   * The phone class (< `md`) from the host's measured viewport. It picks the layout: the
   * thumb deck on phones, the single split plate from `md` up. The CSS anchors the
   * toolbar on the same `md` split, so exactly one layout (and one counter) exists at any width.
   */
  phoneLayout?: boolean;
  /** The phone deck's box down to the screen edge, safe inset included. */
  phoneDeckRef?: React.Ref<HTMLDivElement> | undefined;
  /** Small page thumbnail for the rail's hover/drag preview. */
  renderPagePreview?: (page: number) => ReactNode;
  /** Ref for the settings button so sheets can restore focus to it on close. */
  settingsButtonRef?: React.Ref<HTMLButtonElement>;
  chapterActionsButtonRef?: React.Ref<HTMLButtonElement>;
  chaptersButtonRef?: React.Ref<HTMLButtonElement> | undefined;
  onClose?: (() => void) | undefined;
  onChapterEnd?: (() => void) | undefined;
  /** Omit the top bar's own title/exit control when a persistent ReaderBackPill owns that slot. */
  hideTitleControl?: boolean | undefined;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ReaderChromeLabels> | undefined;
}

const READER_VIEW_MODES: readonly ReaderChromeMode[] = ['single', 'double', 'scroll'];

const MODE_ICONS: Readonly<Record<ReaderChromeMode, typeof RectangleVertical>> = {
  single: RectangleVertical,
  double: Columns2,
  scroll: Rows3,
};

/** The view toggle's glyph for a mode: one page, a spread, or the vertical strip. */
function ReaderModeIcon({ mode }: { readonly mode: ReaderChromeMode }) {
  const Icon = MODE_ICONS[mode];
  return <Icon className="size-5 shrink-0" aria-hidden="true" />;
}

/**
 * One view toggle item: the same flat stage button, the pressed mode a brighter plate fill plus
 * `aria-pressed` (no trough, no pill-in-pill, no morphing highlight). Icons on tablets, icon and
 * label from `desktop` (1100px).
 */
const READER_VIEW_ITEM =
  'inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-control px-2.5 type-label text-stage-foreground outline-none transition-transform hover:bg-stage-foreground/10 focus-visible:ring-2 focus-visible:ring-stage-foreground active:scale-96 data-[pressed]:bg-stage-foreground/20 motion-reduce:active:scale-100';

export function ReaderChrome({
  visible,
  chapterTitle,
  seriesTitle,
  sourceName,
  offline,
  incognito,
  currentPage,
  totalPages,
  showPageNumber = true,
  onPageChange,
  mode = 'single',
  onModeChange,
  onOpenSettings,
  onOpenChapterActions,
  onToggleFullscreen,
  onPreviousChapter,
  onNextChapter,
  onOpenChapters,
  chapterLanguage,
  renderPageThumbnail,
  shortcuts,
  phoneLayout = false,
  phoneDeckRef,
  renderPagePreview,
  settingsButtonRef,
  chapterActionsButtonRef,
  chaptersButtonRef,
  onClose,
  onChapterEnd,
  hideTitleControl = false,
  labels,
}: ReaderChromeProps) {
  const copy = withLabelDefaults(DEFAULT_READER_CHROME_LABELS, labels);
  const reducedMotion = useReducedMotion();

  const rail = {
    currentPage,
    totalPages,
    onPageChange,
    onChapterEnd,
    renderPagePreview,
    reducedMotion,
    labels: copy,
  };
  const actions = {
    onClose,
    onOpenSettings,
    onOpenChapterActions,
    onOpenChapters,
    onPreviousChapter,
    onNextChapter,
    shortcuts,
    settingsButtonRef,
    chapterActionsButtonRef,
    chaptersButtonRef,
    labels: copy,
  };

  return (
    <>
      <div
        className={cn(
          // Phones anchor the thumb deck to the bottom (§7.6). From `md` up the toolbar
          // spans the stage below the desktop title bar (`--title-bar-height`, 0 on the web and
          // in fullscreen) and passes pointers through: only its two plates (top plate, bottom
          // plate) take them, so the page tap zones between stay live. `z-40` keeps the toolbar
          // above the earlier-in-DOM stage while letting the persistent `z-50` `ReaderExitPill`
          // stay first in Tab order and still paint/hit-test above the top plate.
          'dark below-title-bar fixed inset-x-0 bottom-0 z-40 flex flex-col max-md:top-auto',
          visible ? 'max-md:pointer-events-auto md:pointer-events-none' : 'pointer-events-none',
        )}
        role="toolbar"
        aria-label={copy.controls}
        inert={!visible}
        aria-hidden={!visible}
      >
        {/*
          Stage plates guarantee the contrast (§7.6): no gradient band under them. The safe-area
          utilities keep every plate clear of the notch, the home indicator and the desktop title
          bar, with the same inset on both sides.
        */}
        {phoneLayout ? (
          <ReaderDeckMotionSurface
            deckRef={phoneDeckRef}
            visible={visible}
            reducedMotion={reducedMotion}
            className="safe-area-x safe-area-bottom"
          >
            <ReaderPhoneDeck
              visible={visible}
              chapterTitle={chapterTitle}
              seriesTitle={seriesTitle}
              chapterLanguage={chapterLanguage}
              currentPage={currentPage}
              totalPages={totalPages}
              showPageNumber={showPageNumber}
              reducedMotion={reducedMotion}
              renderPageThumbnail={renderPageThumbnail}
              onPageChange={onPageChange}
              onOpenChapters={onOpenChapters}
              onOpenSettings={onOpenSettings}
              onClose={onClose}
              onPreviousChapter={onPreviousChapter}
              onNextChapter={onNextChapter}
              shortcuts={shortcuts}
              settingsButtonRef={settingsButtonRef}
              chaptersButtonRef={chaptersButtonRef}
              hideTitleControl={hideTitleControl}
              labels={copy}
            />
          </ReaderDeckMotionSurface>
        ) : (
          <SplitPlateChrome
            {...rail}
            {...actions}
            visible={visible}
            chapterTitle={chapterTitle}
            seriesTitle={seriesTitle}
            sourceName={sourceName}
            offline={offline}
            incognito={incognito}
            showPageNumber={showPageNumber}
            mode={mode}
            onModeChange={onModeChange}
            onToggleFullscreen={onToggleFullscreen}
            hideTitleControl={hideTitleControl}
          />
        )}
      </div>
      {!visible && showPageNumber ? (
        // Hidden chrome keeps a quiet page count at the bottom-right (Split Plates); it is
        // decorative for the eye only, so assistive tech still gets the chrome when reopened.
        // The wrapper keeps it clear of the home indicator and a landscape notch.
        <div className="dark pointer-events-none fixed right-0 bottom-3.5 z-50 flex safe-area-x safe-area-bottom">
          <span
            aria-hidden="true"
            data-testid="reader-hidden-page-count"
            className="rounded-badge bg-glass-stage px-2.5 py-1 type-meta leading-none text-stage-foreground tabular-nums"
          >
            {currentPage} / {totalPages}
          </span>
        </div>
      ) : null}
    </>
  );
}

interface RailProps {
  readonly currentPage: number;
  readonly totalPages: number;
  readonly onPageChange: ((page: number) => void) | undefined;
  readonly onChapterEnd: (() => void) | undefined;
  readonly renderPagePreview: ((page: number) => ReactNode) | undefined;
  readonly reducedMotion: boolean;
  readonly labels: ReaderChromeLabels;
}

interface ActionProps {
  readonly onClose: (() => void) | undefined;
  readonly onOpenSettings: (() => void) | undefined;
  readonly onOpenChapterActions: (() => void) | undefined;
  readonly onOpenChapters: (() => void) | undefined;
  readonly onPreviousChapter: (() => void) | undefined;
  readonly onNextChapter: (() => void) | undefined;
  readonly shortcuts: readonly KeyboardShortcut[] | undefined;
  readonly settingsButtonRef: React.Ref<HTMLButtonElement> | undefined;
  readonly chapterActionsButtonRef: React.Ref<HTMLButtonElement> | undefined;
  readonly chaptersButtonRef: React.Ref<HTMLButtonElement> | undefined;
  readonly labels: ReaderChromeLabels;
}

function ProgressRail({
  currentPage,
  totalPages,
  onPageChange,
  renderPagePreview,
  reducedMotion,
  labels: copy,
}: RailProps) {
  return (
    <ReaderProgressRail
      value={currentPage}
      min={1}
      max={totalPages}
      onChange={(next) => onPageChange?.(next)}
      reducedMotion={reducedMotion}
      labels={copy}
      {...(renderPagePreview !== undefined ? { renderPreview: renderPagePreview } : {})}
    />
  );
}

interface SplitPlateChromeProps extends RailProps, ActionProps {
  readonly visible: boolean;
  readonly chapterTitle: string | undefined;
  readonly seriesTitle: string | undefined;
  readonly sourceName: string | undefined;
  readonly offline: boolean | undefined;
  readonly incognito: boolean | undefined;
  readonly showPageNumber: boolean;
  readonly mode: ReaderMode;
  readonly onModeChange: ((mode: ReaderMode) => void) | undefined;
  readonly onToggleFullscreen: (() => void) | undefined;
  readonly hideTitleControl: boolean;
}

/**
 * `md` and up (§7.6, Split Plates): one stage plate per bar. The top plate sits under the title
 * bar with the title control, the view toggle, a hairline, then settings, chapters, more and
 * fullscreen. A separate bottom plate sits at the bottom edge with the chapter
 * and page steps around the slider and its end counters. Nothing joins them: the stage between
 * stays clear for the tap zones.
 */
function SplitPlateChrome(props: SplitPlateChromeProps) {
  const {
    visible,
    chapterTitle,
    seriesTitle,
    sourceName,
    offline,
    incognito,
    showPageNumber,
    currentPage,
    totalPages,
    mode,
    onModeChange,
    onClose,
    onOpenSettings,
    onOpenChapterActions,
    onOpenChapters,
    onToggleFullscreen,
    hideTitleControl,
    shortcuts,
    settingsButtonRef,
    chapterActionsButtonRef,
    chaptersButtonRef,
    reducedMotion,
    labels: copy,
  } = props;
  const topPlateRef = useRef<HTMLDivElement>(null);
  useChromeVisibilityMotion(topPlateRef, visible, reducedMotion);

  return (
    <>
      <div
        ref={topPlateRef}
        className={cn(
          'absolute inset-x-0 top-0 opacity-0 safe-area-x safe-area-top',
          visible ? 'pointer-events-auto' : 'pointer-events-none',
        )}
      >
        <div data-testid="reader-chrome-plate-top" className="relative isolate">
          <StagePlate alignTop />
          <div
            data-reader-chrome-row="top"
            className="mx-auto flex min-h-11 w-full max-w-page items-center gap-2 py-1.5"
          >
            {/*
          The round hidden-chrome exit takes the title's corner in the same commit that hides the
          chrome: the title goes at once instead of fading with the bar, so the two never paint
          together. When a persistent ReaderBackPill owns the top-left slot, this spacer keeps the
          right-hand controls aligned without duplicating the title button.
        */}
            <div className={cn('flex min-w-0 flex-1', !visible && 'invisible')}>
              {hideTitleControl ? null : (
                <ReaderTitleControl
                  chapterTitle={chapterTitle}
                  seriesTitle={seriesTitle}
                  sourceName={sourceName}
                  offline={offline}
                  incognito={incognito}
                  page={showPageNumber && visible ? `${currentPage} / ${totalPages}` : undefined}
                  onClose={onClose}
                  labels={copy}
                />
              )}
            </div>
            {onModeChange ? (
              <ReaderViewToggle
                mode={mode}
                onModeChange={onModeChange}
                labels={copy}
                data-testid="reader-mode-switcher"
              />
            ) : null}
            <div aria-hidden="true" className="flex h-7 px-1">
              <Separator
                orientation="vertical"
                tone="stage"
                decorative
                className="bg-stage-foreground/18"
              />
            </div>
            <div className="flex shrink-0 items-center">
              <StageIconButton
                label={copy.settings}
                side="bottom"
                onClick={onOpenSettings}
                ref={settingsButtonRef}
              >
                <Settings className="size-5" />
              </StageIconButton>
              {onOpenChapters ? (
                <StageIconButton
                  label={copy.chapters}
                  side="bottom"
                  hasPopup
                  onClick={onOpenChapters}
                  ref={chaptersButtonRef}
                >
                  <List className="size-5" />
                </StageIconButton>
              ) : null}
              {onOpenChapterActions ? (
                <StageIconButton
                  label={copy.moreControls}
                  side="bottom"
                  hasPopup
                  onClick={onOpenChapterActions}
                  ref={chapterActionsButtonRef}
                >
                  <MoreHorizontal className="size-5" />
                </StageIconButton>
              ) : null}
              {onToggleFullscreen ? (
                <StageIconButton
                  label={copy.maximize}
                  action="toggleFullscreen"
                  shortcuts={shortcuts}
                  side="bottom"
                  onClick={onToggleFullscreen}
                >
                  <Maximize2 className="size-5" />
                </StageIconButton>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      <ReaderDeckMotionSurface
        visible={visible}
        reducedMotion={reducedMotion}
        className={cn(
          'absolute inset-x-0 bottom-0 safe-area-x safe-area-bottom',
          visible ? 'pointer-events-auto' : 'pointer-events-none',
        )}
      >
        <div className="mx-auto max-w-3xl pb-3 desktop:max-w-none">
          <div data-testid="reader-chrome-plate-bottom" className="relative isolate">
            <StagePlate bleed />
            <SplitPlateRail {...props} />
          </div>
        </div>
      </ReaderDeckMotionSurface>
    </>
  );
}

function SplitPlateRail(props: SplitPlateChromeProps) {
  const {
    currentPage,
    totalPages,
    onPageChange,
    onChapterEnd,
    onPreviousChapter,
    onNextChapter,
    shortcuts,
    labels: copy,
  } = props;
  const handlePrevious = useCallback(() => {
    if (currentPage > 1 && onPageChange) onPageChange(currentPage - 1);
  }, [currentPage, onPageChange]);
  const handleNext = useCallback(() => {
    if (currentPage < totalPages && onPageChange) {
      onPageChange(currentPage + 1);
    } else if (currentPage >= totalPages) {
      onChapterEnd?.();
    }
  }, [currentPage, totalPages, onPageChange, onChapterEnd]);
  return (
    <div
      data-reader-chrome-row="rail"
      className="mx-auto flex w-full max-w-page items-center gap-1"
    >
      <StageIconButton
        label={copy.previousChapter}
        action="prevChapter"
        shortcuts={shortcuts}
        disabled={!onPreviousChapter}
        onClick={onPreviousChapter}
      >
        <ChevronsLeft className="size-5" />
      </StageIconButton>
      <StageIconButton
        label={copy.previousPage}
        action="prevPage"
        shortcuts={shortcuts}
        disabled={currentPage <= 1}
        onClick={handlePrevious}
      >
        <SkipBack className="size-5" />
      </StageIconButton>
      {/* The current and total counts sit at the rail's two ends. */}
      <div className="flex min-w-0 flex-1 items-center gap-4 px-3">
        <span className="type-meta text-stage-muted-foreground tabular-nums">{currentPage}</span>
        <ProgressRail {...props} />
        <span className="type-meta text-stage-muted-foreground tabular-nums">{totalPages}</span>
      </div>
      <StageIconButton
        label={copy.nextPage}
        action="nextPage"
        shortcuts={shortcuts}
        disabled={currentPage >= totalPages && !onChapterEnd}
        onClick={handleNext}
      >
        <SkipForward className="size-5" />
      </StageIconButton>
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
  );
}

/**
 * The view toggle: Single, Double and Strip as flat stage buttons in one group (one tab stop,
 * arrow keys between items, `aria-pressed` on each). Picking one maps to the reader's mode; the
 * gestures and the page layer stay the reader's own.
 */
function ReaderViewToggle({
  mode,
  onModeChange,
  labels,
  showLabels = 'desktop',
  'data-testid': testId,
}: {
  readonly mode: ReaderMode;
  readonly onModeChange: (mode: ReaderMode) => void;
  readonly labels: Pick<ReaderChromeLabels, 'view' | 'modes'>;
  /** `desktop` shows the labels from 1100px (icons and tooltips below); `always` always. */
  readonly showLabels?: 'desktop' | 'always';
  readonly 'data-testid'?: string;
}) {
  return (
    <div data-testid={testId} className="flex shrink-0">
      <ToggleGroup label={labels.view} value={mode} onChange={onModeChange} spacing="tight">
        {READER_VIEW_MODES.map((value) => {
          const label = labels.modes[value];
          const item = (
            <ToggleGroupItem
              key={value}
              value={value}
              aria-label={label}
              className={READER_VIEW_ITEM}
            >
              <ReaderModeIcon mode={value} />
              <span className={showLabels === 'always' ? undefined : 'hidden desktop:inline'}>
                {label}
              </span>
            </ToggleGroupItem>
          );
          return showLabels === 'always' ? (
            item
          ) : (
            <Tooltip key={value} side="bottom" tone="reader" content={label}>
              {item}
            </Tooltip>
          );
        })}
      </ToggleGroup>
    </div>
  );
}

/**
 * The bar's way out (§7.6, Split Plates): a plain chevron control with what is being read, the
 * series over a `Ch. N · p / total · Source` metadata line. Its name is that visible text (WCAG
 * 2.5.3) and its description says what it does. No glass of its own: it sits on the bar's plate.
 */
export function buildReaderTitleMeta({
  chapter,
  page,
  sourceName,
  offline,
  incognito,
  copy,
}: {
  readonly chapter: string | undefined;
  readonly page: string | undefined;
  readonly sourceName: string | undefined;
  readonly offline: boolean | undefined;
  readonly incognito: boolean | undefined;
  readonly copy: Pick<ReaderChromeLabels, 'offlineDownloaded' | 'incognitoActive'>;
}): { readonly nodes: readonly ReactNode[]; readonly summary: string } {
  const nodes: ReactNode[] = [];
  if (chapter !== undefined && chapter !== '') nodes.push(<span key="chapter">{chapter}</span>);
  if (page !== undefined) {
    nodes.push(
      <span key="page" data-testid="reader-page-number">
        {page}
      </span>,
    );
  }
  if (sourceName) {
    nodes.push(
      <span key="source" data-testid="reader-source" title={sourceName} className="truncate">
        {sourceName}
      </span>,
    );
  }
  if (offline) {
    nodes.push(
      <span
        key="offline"
        data-testid="reader-offline-metadata"
        className="shrink-0 whitespace-nowrap"
      >
        {copy.offlineDownloaded}
      </span>,
    );
  }
  if (incognito) {
    nodes.push(
      <span
        key="incognito"
        data-testid="reader-incognito-metadata"
        className="shrink-0 whitespace-nowrap"
      >
        {copy.incognitoActive}
      </span>,
    );
  }
  const summary = [
    chapter,
    page,
    sourceName,
    offline ? copy.offlineDownloaded : undefined,
    incognito ? copy.incognitoActive : undefined,
  ]
    .filter((part) => part !== undefined && part !== '')
    .join(' · ');
  return { nodes, summary };
}

function ReaderTitleControl({
  chapterTitle,
  seriesTitle,
  sourceName,
  offline,
  incognito,
  page,
  onClose,
  labels: copy,
}: {
  readonly chapterTitle: string | undefined;
  readonly seriesTitle: string | undefined;
  readonly sourceName: string | undefined;
  readonly offline: boolean | undefined;
  readonly incognito: boolean | undefined;
  readonly page: string | undefined;
  readonly onClose: (() => void) | undefined;
  readonly labels: ReaderChromeLabels;
}) {
  const descriptionId = useId();
  const hasSeries = seriesTitle !== undefined && seriesTitle !== '';
  const heading = hasSeries ? seriesTitle : chapterTitle;
  const chapter = hasSeries
    ? (chapterNumberLabel(chapterTitle, copy.chapterNumber) ?? chapterTitle)
    : undefined;
  const { nodes: meta, summary } = buildReaderTitleMeta({
    chapter,
    page,
    sourceName,
    offline,
    incognito,
    copy,
  });
  const text = (
    <span className="flex min-w-0 flex-col text-left">
      {heading ? (
        <span className="truncate type-stage-chrome-title text-stage-foreground">{heading}</span>
      ) : null}
      {meta.length > 0 ? (
        <span className="type-meta flex min-w-0 items-center gap-1.5 text-stage-muted-foreground tabular-nums">
          {meta.flatMap((part, index) =>
            index === 0
              ? [part]
              : [
                  <span key={`sep-${index}`} aria-hidden="true">
                    ·
                  </span>,
                  part,
                ],
          )}
        </span>
      ) : null}
    </span>
  );
  if (onClose === undefined) {
    return <div className="flex h-11 min-w-0 items-center px-2">{text}</div>;
  }
  // The name is the visible text, read as the two lines show it (WCAG 2.5.3).
  const name = [heading, summary].filter((part) => part !== undefined && part !== '').join(' ');
  return (
    <>
      <button
        type="button"
        data-reader-title=""
        aria-label={name === '' ? copy.closeReader : name}
        aria-describedby={descriptionId}
        onClick={onClose}
        className="flex h-11 min-w-0 max-w-md items-center gap-2 rounded-control pr-3 pl-1.5 text-stage-foreground outline-none transition-transform hover:bg-stage-foreground/10 focus-visible:ring-2 focus-visible:ring-stage-foreground active:scale-96 motion-reduce:active:scale-100"
      >
        <ChevronLeft className="size-5 shrink-0" aria-hidden="true" />
        {text}
      </button>
      <span id={descriptionId} className="sr-only">
        {copy.closesReader}
      </span>
    </>
  );
}

/** Attaches a node to an optional ref (object or React 19 cleanup callback) and returns its detach cleanup. */
function attachRef<T>(ref: React.Ref<T> | undefined, node: T | null): (() => void) | undefined {
  if (typeof ref === 'function') {
    const cleanup = ref(node);
    if (typeof cleanup === 'function') return cleanup;
    return () => {
      ref(null);
    };
  }
  if (ref !== null && ref !== undefined) {
    ref.current = node;
    return () => {
      ref.current = null;
    };
  }
  return undefined;
}

/** GPU-composited bottom deck enter/exit wrapper synced with `visible` and reduced motion. */
function ReaderDeckMotionSurface({
  visible,
  reducedMotion,
  deckRef: externalRef,
  className,
  children,
}: {
  readonly visible: boolean;
  readonly reducedMotion: boolean;
  readonly deckRef?: React.Ref<HTMLDivElement> | undefined;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const motionRef = useRef<ReaderDeckMotion | null>(null);

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      internalRef.current = node;
      const detachExternal = attachRef(externalRef, node);
      return () => {
        detachExternal?.();
        internalRef.current = null;
      };
    },
    [externalRef],
  );

  useGsapContext(
    internalRef,
    () => {
      const deck = internalRef.current;
      if (deck === null) return undefined;
      const created = motionRef.current === null;
      if (motionRef.current === null) {
        motionRef.current = createReaderDeckMotion({ deck });
      }
      motionRef.current.to({ visible }, { reducedMotion });
      if (!created) return undefined;
      return () => {
        motionRef.current?.dispose();
        motionRef.current = null;
      };
    },
    [visible, reducedMotion],
    { revertOnUpdate: false },
  );

  return (
    <div
      ref={setRef}
      data-reader-deck-motion=""
      data-deck-state={visible ? 'visible' : 'hidden'}
      className={cn(!visible && 'pointer-events-none opacity-0', className)}
    >
      {children}
    </div>
  );
}

/** Fades the top plate in and out with its `visible` state. */
function useChromeVisibilityMotion(
  ref: RefObject<HTMLDivElement | null>,
  visible: boolean,
  reducedMotion: boolean,
) {
  useGSAP(
    () => {
      const chrome = ref.current;
      if (!chrome) return;
      // A toggle can land mid-tween (two quick taps): the new tween takes over
      // (`overwrite`), so a show still finishing never repaints a hidden bar.
      // Reduced motion runs the same tweens at zero duration: the helpers'
      // reduced path sets `visibility: hidden`, which no animated show clears.
      const motion = { overwrite: true, ...(reducedMotion ? { duration: 0 } : {}) };
      if (!visible) {
        chromeHide(chrome, motion);
      } else if (!reducedMotion && Number(getComputedStyle(chrome).opacity) > 0) {
        // Reopened while the hide is still fading: carry on from where it is.
        // `chromeShow` restarts from transparent, which blinks the bar out first.
        chromeHide(chrome, {
          ...motion,
          opacity: 1,
          y: 0,
          duration: DURATION.quick / 1000,
          ease: EASING.softEntrance,
        });
      } else {
        chromeShow(chrome, motion);
      }
    },
    { scope: ref, dependencies: [visible, reducedMotion] },
  );
}
