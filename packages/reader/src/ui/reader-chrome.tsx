import { forwardRef, useCallback, useId, useRef, type ReactNode, type RefObject } from 'react';
import { withLabelDefaults } from './label-defaults.js';
import { useGSAP } from '@gsap/react';
import {
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Columns2,
  Keyboard,
  List,
  Maximize2,
  MoreHorizontal,
  RectangleVertical,
  Rows3,
  Settings,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import {
  Button,
  cn,
  GlassSurface,
  Kbd,
  Separator,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
} from '@app/design-system';
import {
  formatKeyboardShortcut,
  type KeyboardShortcut,
  type KeyboardShortcutAction,
} from '@app/shared';
import {
  chromeShow,
  chromeHide,
  DURATION,
  EASING,
  useReducedMotion,
} from '@app/design-system/motion';
import {
  ReaderProgressRail,
  DEFAULT_READER_PROGRESS_RAIL_LABELS,
  type ReaderProgressRailLabels,
} from './reader-progress-rail.js';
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
  readonly chapters: string;
  readonly moreControls: string;
  readonly keyboardShortcuts: string;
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
}

export const DEFAULT_READER_CHROME_LABELS: ReaderChromeLabels = {
  ...DEFAULT_READER_BACK_PILL_LABELS,
  ...DEFAULT_READER_PROGRESS_RAIL_LABELS,
  controls: 'Reader controls',
  previousChapter: 'Previous chapter',
  settings: 'Settings',
  chapters: 'Chapters',
  moreControls: 'More reader controls',
  keyboardShortcuts: 'Keyboard shortcuts',
  maximize: 'Maximize',
  nextChapter: 'Next chapter',
  previousPage: 'Previous page',
  nextPage: 'Next page',
  view: 'View',
  modes: { single: 'Single', double: 'Double', scroll: 'Strip' },
  chapterNumber: DEFAULT_CHAPTER_NUMBER_LABEL,
  offlineDownloaded: 'Downloaded · Offline',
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
  currentPage: number;
  totalPages: number;
  /** The "3 / 20" counter in the title metadata (the phone rail counter below `md`). */
  showPageNumber?: boolean;
  onPageChange?: (page: number) => void;
  mode?: ReaderMode;
  onModeChange?: (mode: ReaderMode) => void;
  onOpenSettings?: () => void;
  onOpenChapterActions?: () => void;
  onToggleFullscreen?: () => void;
  /** Jump to the previous chapter; disabled when absent. */
  onPreviousChapter?: (() => void) | undefined;
  /** Jump to the next chapter; disabled when absent. */
  onNextChapter?: (() => void) | undefined;
  /** Desktop top bar: open the keyboard shortcuts help (`?`). */
  onOpenShortcuts?: (() => void) | undefined;
  /** The configured bindings (defaults filled in) behind the Kbd hints. */
  shortcuts?: readonly KeyboardShortcut[];
  /**
   * The phone class (< `md`) from the host's measured viewport. It picks the layout: the
   * two-row bottom band on phones, the single split plate from `md` up. The CSS anchors the
   * toolbar on the same `md` split, so exactly one layout (and one counter) exists at any width.
   */
  phoneLayout?: boolean;
  /** Small page thumbnail for the rail's hover/drag preview. */
  renderPagePreview?: (page: number) => ReactNode;
  /** Ref for the settings button so sheets can restore focus to it on close. */
  settingsButtonRef?: React.Ref<HTMLButtonElement>;
  chapterActionsButtonRef?: React.Ref<HTMLButtonElement>;
  onClose?: (() => void) | undefined;
  onChapterEnd?: (() => void) | undefined;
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
 * Flat stage chrome buttons (§7.6): stage ink, a white-tint plate fill on hover, the stage ink
 * focus ring, and a `scale .96` press only, never a translate, so tap geometry never shifts.
 */
const STAGE_BUTTON =
  'size-11 text-stage-foreground transition-transform [&_svg]:size-5 hover:bg-stage-foreground/10 hover:text-stage-foreground active:scale-96 focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent disabled:opacity-30 motion-reduce:active:scale-100';

/**
 * One view toggle item: the same flat stage button, the pressed mode a brighter plate fill plus
 * `aria-pressed` (no trough, no pill-in-pill, no morphing highlight). Icons on tablets, icon and
 * label from `desktop` (1100px).
 */
const READER_VIEW_ITEM =
  'inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-control px-2.5 type-label text-stage-foreground outline-none transition-transform hover:bg-stage-foreground/10 focus-visible:ring-2 focus-visible:ring-stage-foreground active:scale-96 data-[pressed]:bg-stage-foreground/20 motion-reduce:active:scale-100';

function shortcutFor(
  shortcuts: readonly KeyboardShortcut[] | undefined,
  action: KeyboardShortcutAction,
): KeyboardShortcut | undefined {
  return shortcuts?.find((shortcut) => shortcut.action === action);
}

/** `Shift+ArrowRight` for `aria-keyshortcuts`; absent when the action has no binding. */
function ariaKeyShortcuts(shortcut: KeyboardShortcut | undefined): string | undefined {
  if (shortcut === undefined) return undefined;
  return [...(shortcut.modifiers ?? []), shortcut.key].join('+');
}

/** A stage tooltip face: the label plus its key hint as a `Kbd`. */
function stageTooltipLabel(label: string, hint: string | undefined): ReactNode {
  if (hint === undefined) return label;
  return (
    <span className="flex items-center gap-2">
      {label}
      <Kbd tone="stage">{hint}</Kbd>
    </span>
  );
}

interface StageIconButtonProps {
  readonly label: string;
  /** The bound action whose key the tooltip and `aria-keyshortcuts` carry. */
  readonly action?: KeyboardShortcutAction | undefined;
  /** A literal key hint (the `?` help button); wins over `action`. */
  readonly hint?: string | undefined;
  readonly shortcuts?: readonly KeyboardShortcut[] | undefined;
  readonly side?: 'top' | 'bottom' | undefined;
  readonly disabled?: boolean | undefined;
  readonly hasPopup?: boolean | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly children: ReactNode;
}

/** One chrome icon button: stage tooltip (fine pointers) with its Kbd hint, scale press. */
const StageIconButton = forwardRef<HTMLButtonElement, StageIconButtonProps>(
  function StageIconButton(
    { label, action, hint, shortcuts, side, disabled, hasPopup, onClick, children },
    ref,
  ) {
    const shortcut = action === undefined ? undefined : shortcutFor(shortcuts, action);
    const hintText =
      hint ?? (shortcut === undefined ? undefined : formatKeyboardShortcut(shortcut));
    return (
      <Tooltip side={side ?? 'top'} tone="reader" content={stageTooltipLabel(label, hintText)}>
        <Button
          ref={ref}
          size="icon"
          variant="ghost"
          className={STAGE_BUTTON}
          aria-label={label}
          aria-keyshortcuts={ariaKeyShortcuts(shortcut)}
          {...(hasPopup ? { 'aria-haspopup': 'dialog' as const } : {})}
          {...(disabled !== undefined ? { disabled } : {})}
          onClick={onClick}
        >
          {children}
        </Button>
      </Tooltip>
    );
  },
);

/**
 * The stage plate behind a chrome block; content sits beside it, never inside a second glass.
 * `bleed` pulls the plate 4px past its content on every side (the split plates), so a hover or
 * pressed fill never touches the plate's rounded edge while the controls keep their anchors.
 */
function StagePlate({
  bleed = false,
  alignTop = false,
}: {
  readonly bleed?: boolean;
  /** The top plate keeps its row's own equal top and bottom padding, with 4px side overhang. */
  readonly alignTop?: boolean;
}) {
  return (
    <GlassSurface
      level="stage"
      tone="reader"
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute -z-10',
        alignTop ? 'inset-y-0 -inset-x-1' : bleed ? '-inset-1' : 'inset-0',
      )}
    />
  );
}

export function ReaderChrome({
  visible,
  chapterTitle,
  seriesTitle,
  sourceName,
  offline,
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
  onOpenShortcuts,
  shortcuts,
  phoneLayout = false,
  renderPagePreview,
  settingsButtonRef,
  chapterActionsButtonRef,
  onClose,
  onChapterEnd,
  labels,
}: ReaderChromeProps) {
  const copy = withLabelDefaults(DEFAULT_READER_CHROME_LABELS, labels);
  const ref = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  useChromeVisibilityMotion(ref, visible, reducedMotion);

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
    onPreviousChapter,
    onNextChapter,
    shortcuts,
    settingsButtonRef,
    chapterActionsButtonRef,
    labels: copy,
  };

  return (
    <>
      <div
        ref={ref}
        className={cn(
          // Phones anchor the two-row chrome to the bottom (§7.6, O5). From `md` up the toolbar
          // spans the stage below the desktop title bar (`--title-bar-height`, 0 on the web and
          // in fullscreen) and passes pointers through: only its two plates (top plate, bottom
          // plate) take them, so the page tap zones between stay live.
          'dark below-title-bar fixed inset-x-0 bottom-0 z-50 flex flex-col opacity-0 max-md:top-auto',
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
          <div className="safe-area-x safe-area-bottom">
            <PhoneChrome {...rail} {...actions} visible={visible} showPageNumber={showPageNumber} />
          </div>
        ) : (
          <SplitPlateChrome
            {...rail}
            {...actions}
            visible={visible}
            chapterTitle={chapterTitle}
            seriesTitle={seriesTitle}
            sourceName={sourceName}
            offline={offline}
            showPageNumber={showPageNumber}
            mode={mode}
            onModeChange={onModeChange}
            onOpenShortcuts={onOpenShortcuts}
            onToggleFullscreen={onToggleFullscreen}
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
  readonly onPreviousChapter: (() => void) | undefined;
  readonly onNextChapter: (() => void) | undefined;
  readonly shortcuts: readonly KeyboardShortcut[] | undefined;
  readonly settingsButtonRef: React.Ref<HTMLButtonElement> | undefined;
  readonly chapterActionsButtonRef: React.Ref<HTMLButtonElement> | undefined;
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

/**
 * Phones (§7.6, O5): two bottom rows on two inset stage plates, 112px plus the safe inset. Row 1
 * is the full-width rail with its page counter; row 2 the five 44px controls. The way out is the
 * floating round exit at the top, not a bar.
 */
function PhoneChrome({
  visible,
  showPageNumber,
  ...props
}: RailProps & ActionProps & { readonly visible: boolean; readonly showPageNumber: boolean }) {
  const {
    currentPage,
    totalPages,
    onClose,
    onOpenSettings,
    onOpenChapterActions,
    onPreviousChapter,
    onNextChapter,
    shortcuts,
    settingsButtonRef,
    chapterActionsButtonRef,
    labels: copy,
  } = props;
  return (
    <div className="flex flex-col gap-2 pb-2">
      <div
        data-testid="reader-chrome-plate-phone-rail"
        data-reader-chrome-row="rail"
        className="relative isolate flex items-center gap-3 px-4 py-1"
      >
        <StagePlate />
        <ProgressRail {...props} />
        {showPageNumber && visible ? (
          <span
            className="type-meta shrink-0 text-stage-muted-foreground tabular-nums"
            data-testid="reader-phone-page-count"
          >
            {currentPage} / {totalPages}
          </span>
        ) : null}
      </div>
      <div
        data-testid="reader-chrome-plate-phone-actions"
        data-reader-chrome-row="actions"
        className="relative isolate flex items-center justify-between px-2 py-1"
      >
        <StagePlate />
        <StageIconButton
          label={copy.previousChapter}
          action="prevChapter"
          shortcuts={shortcuts}
          disabled={!onPreviousChapter}
          onClick={onPreviousChapter}
        >
          <ChevronsLeft className="size-5" />
        </StageIconButton>
        <StageIconButton label={copy.settings} onClick={onOpenSettings} ref={settingsButtonRef}>
          <Settings className="size-5" />
        </StageIconButton>
        <StageIconButton label={copy.chapters} disabled={!onClose} onClick={onClose}>
          <List className="size-5" />
        </StageIconButton>
        <StageIconButton
          label={copy.moreControls}
          hasPopup
          disabled={!onOpenChapterActions}
          onClick={onOpenChapterActions}
          ref={chapterActionsButtonRef}
        >
          <MoreHorizontal className="size-5" />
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
    </div>
  );
}

interface SplitPlateChromeProps extends RailProps, ActionProps {
  readonly visible: boolean;
  readonly chapterTitle: string | undefined;
  readonly seriesTitle: string | undefined;
  readonly sourceName: string | undefined;
  readonly offline: boolean | undefined;
  readonly showPageNumber: boolean;
  readonly mode: ReaderMode;
  readonly onModeChange: ((mode: ReaderMode) => void) | undefined;
  readonly onOpenShortcuts: (() => void) | undefined;
  readonly onToggleFullscreen: (() => void) | undefined;
}

/**
 * `md` and up (§7.6, Split Plates): one stage plate per bar. The top plate sits under the title
 * bar with the title control, the view toggle, a hairline, then settings, chapters, more,
 * shortcuts and fullscreen. A separate bottom plate sits at the bottom edge with the chapter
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
    showPageNumber,
    currentPage,
    totalPages,
    mode,
    onModeChange,
    onClose,
    onOpenSettings,
    onOpenChapterActions,
    onOpenShortcuts,
    onToggleFullscreen,
    shortcuts,
    settingsButtonRef,
    chapterActionsButtonRef,
    labels: copy,
  } = props;
  return (
    <>
      <div className="pointer-events-auto absolute inset-x-0 top-0 safe-area-x safe-area-top">
        <div data-testid="reader-chrome-plate-top" className="relative isolate">
          <StagePlate alignTop />
          <div data-reader-chrome-row="top" className="flex items-center gap-2 py-1.5">
            {/*
          The round hidden-chrome exit takes the title's corner in the same commit that hides the
          chrome: the title goes at once instead of fading with the bar, so the two never paint
          together.
        */}
            <div className={cn('flex min-w-0 flex-1', !visible && 'invisible')}>
              <ReaderTitleControl
                chapterTitle={chapterTitle}
                seriesTitle={seriesTitle}
                sourceName={sourceName}
                offline={offline}
                page={showPageNumber && visible ? `${currentPage} / ${totalPages}` : undefined}
                onClose={onClose}
                labels={copy}
              />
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
              <StageIconButton
                label={copy.chapters}
                side="bottom"
                disabled={!onClose}
                onClick={onClose}
              >
                <List className="size-5" />
              </StageIconButton>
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
              {onOpenShortcuts ? (
                <StageIconButton
                  label={copy.keyboardShortcuts}
                  hint="?"
                  side="bottom"
                  onClick={onOpenShortcuts}
                >
                  <Keyboard className="size-5" />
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
      <div className="pointer-events-auto absolute inset-x-0 bottom-0 safe-area-x safe-area-bottom">
        <div className="mx-auto max-w-3xl pb-3">
          <div data-testid="reader-chrome-plate-bottom" className="relative isolate">
            <StagePlate bleed />
            <SplitPlateRail {...props} />
          </div>
        </div>
      </div>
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
    <div data-reader-chrome-row="rail" className="flex items-center gap-1">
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
function ReaderTitleControl({
  chapterTitle,
  seriesTitle,
  sourceName,
  offline,
  page,
  onClose,
  labels: copy,
}: {
  readonly chapterTitle: string | undefined;
  readonly seriesTitle: string | undefined;
  readonly sourceName: string | undefined;
  readonly offline: boolean | undefined;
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
  const meta: ReactNode[] = [];
  if (chapter !== undefined && chapter !== '') meta.push(<span key="chapter">{chapter}</span>);
  if (page !== undefined) {
    meta.push(
      <span key="page" data-testid="reader-page-number">
        {page}
      </span>,
    );
  }
  if (sourceName) {
    meta.push(
      <span key="source" data-testid="reader-source" title={sourceName} className="truncate">
        {sourceName}
      </span>,
    );
  }
  if (offline) {
    meta.push(
      <span
        key="offline"
        data-testid="reader-offline-metadata"
        className="shrink-0 whitespace-nowrap"
      >
        {copy.offlineDownloaded}
      </span>,
    );
  }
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
  const name = [
    heading,
    [chapter, page, sourceName, offline ? copy.offlineDownloaded : undefined]
      .filter((part) => part !== undefined && part !== '')
      .join(' · '),
  ]
    .filter((part) => part !== undefined && part !== '')
    .join(' ');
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

/** Fades the chrome in and out with its `visible` state. */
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
