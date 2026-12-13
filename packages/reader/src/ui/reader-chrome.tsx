import { useRef, useCallback, type ReactNode, type RefObject } from 'react';
import { useGSAP } from '@gsap/react';
import {
  ChevronsLeft,
  ChevronsRight,
  Keyboard,
  List,
  Maximize2,
  MoreHorizontal,
  Settings,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import {
  Badge,
  Button,
  cn,
  GlassSurface,
  Kbd,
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
  readerModePill,
  useReducedMotion,
} from '@app/design-system/motion';
import { ReaderProgressRail } from './reader-progress-rail.js';
import { ReaderBackPill } from './reader-back-pill.js';
import { compactReadingLabel, readingLabel } from './reading-label.js';

export type ReaderMode = 'single' | 'double' | 'scroll' | 'webtoon';

export interface ReaderChromeProps {
  visible: boolean;
  chapterTitle?: string;
  /** The series, shown before the chapter in the back pill. */
  seriesTitle?: string | undefined;
  /** Provider display name shown as quiet attribution beside the chapter title. */
  sourceName?: string;
  currentPage: number;
  totalPages: number;
  /** The "3 / 20" page badge beside the title; the rail and its numbers stay. */
  showPageNumber?: boolean;
  onPageChange?: (page: number) => void;
  mode?: ReaderMode;
  onModeChange?: (mode: ReaderMode) => void;
  onOpenSettings?: () => void;
  onOpenChapterActions?: () => void;
  onToggleFullscreen?: () => void;
  /** Phone row: jump to the previous chapter; disabled when absent. */
  onPreviousChapter?: (() => void) | undefined;
  /** Phone row: jump to the next chapter; disabled when absent. */
  onNextChapter?: (() => void) | undefined;
  /** Desktop top bar: open the keyboard shortcuts help (`?`). */
  onOpenShortcuts?: (() => void) | undefined;
  /** The configured bindings (defaults filled in) behind the Kbd hints. */
  shortcuts?: readonly KeyboardShortcut[];
  /**
   * The phone class (< `md`) from the host's measured viewport. The page
   * counter is one node whose home moves with the breakpoint (badge in the
   * top bar, text by the rail), so exactly one counter exists at any width.
   */
  phoneLayout?: boolean;
  /** Small page thumbnail for the rail's hover/drag preview. */
  renderPagePreview?: (page: number) => ReactNode;
  /** Ref for the settings button so sheets can restore focus to it on close. */
  settingsButtonRef?: React.Ref<HTMLButtonElement>;
  chapterActionsButtonRef?: React.Ref<HTMLButtonElement>;
  onClose?: (() => void) | undefined;
  onChapterEnd?: (() => void) | undefined;
}

export const readerModes: readonly { value: ReaderMode; label: string }[] = [
  { value: 'single', label: 'Single' },
  { value: 'double', label: 'Double' },
  { value: 'scroll', label: 'Scroll' },
];

/**
 * Stage chrome buttons (§7.6, m21): colour change plus a `scale .95` press only,
 * never a translate, so tap geometry never shifts while reading.
 */
const STAGE_BUTTON =
  'size-11 text-stage-foreground transition-transform hover:bg-glass-plate active:scale-95 focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent motion-reduce:active:scale-100';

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

/** The configured key for an action as a `Kbd` hint, or `undefined` when unbound. */
function shortcutHint(
  shortcuts: readonly KeyboardShortcut[] | undefined,
  action: KeyboardShortcutAction,
): string | undefined {
  const shortcut = shortcutFor(shortcuts, action);
  return shortcut === undefined ? undefined : formatKeyboardShortcut(shortcut);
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

export function ReaderChrome({
  visible,
  chapterTitle,
  seriesTitle,
  sourceName,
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
}: ReaderChromeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const modeBarRef = useRef<HTMLDivElement>(null);
  const modeHighlightRef = useRef<HTMLDivElement>(null);
  const modeButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const reducedMotion = useReducedMotion();

  useModePillMotion({ modeBarRef, modeHighlightRef, modeButtonRefs, mode, reducedMotion, visible });
  useChromeVisibilityMotion(ref, visible, reducedMotion);

  const handlePrevious = useCallback(() => {
    if (currentPage > 1 && onPageChange) {
      onPageChange(currentPage - 1);
    }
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
      ref={ref}
      className={cn(
        // Phones anchor the two-row chrome to the bottom (§7.6, O5); from `md` up
        // the chrome sits below the desktop title bar (`--title-bar-height`, 0 on
        // the web and in fullscreen), where the mouse page-turn buttons live.
        'dark below-title-bar fixed inset-x-0 bottom-0 z-50 flex flex-col opacity-0 max-md:top-auto md:bottom-auto',
        visible ? 'pointer-events-auto' : 'pointer-events-none',
      )}
      role="toolbar"
      aria-label="Reader controls"
      inert={!visible}
      aria-hidden={!visible}
    >
      <div
        aria-hidden="true"
        data-testid="reader-chrome-gradient"
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/60 to-transparent md:bg-gradient-to-b"
      />

      {/*
        The chrome floats as stage-glass plates rather than a full-bleed band. On phones
        (§7.6, O5) the bottom chrome is two rows, each on its own plate: the progress rail
        with its page counter, then previous chapter, settings, chapters, actions and next
        chapter. From `md` up the top bar and the rail row each keep their own inset plate.
        The safe-area utilities keep every plate clear of the notch, the home indicator
        and the desktop title bar.
      */}
      <div className="safe-area-x safe-area-bottom relative pb-2 md:safe-area-top md:pb-0">
        {/* `pr-3`: each phone plate's trailing control ends inside its rounded edge, not on it. */}
        <div className="relative flex flex-col gap-2 pr-3 md:items-stretch md:gap-3 md:pr-0">
          <div
            data-reader-chrome-row="top"
            className="contents md:relative md:isolate md:flex md:items-center md:justify-between md:gap-2 md:pr-3 md:pb-1.5"
          >
            <div
              aria-hidden="true"
              data-testid="reader-chrome-stage"
              className="pointer-events-none absolute -top-1.5 inset-x-0 bottom-0 -z-10 hidden md:block"
            >
              <GlassSurface level="stage" tone="reader" className="h-full w-full" />
            </div>
            {/*
              The back pill carries what is being read; without a way out the title stands alone. It
              sits at the top of the row, where the pending header and the hidden-chrome exit put it,
              so it never moves when the chrome toggles.
            */}
            <div className="hidden min-w-0 flex-1 items-center gap-2 md:flex md:self-start">
              {onClose ? (
                // The round hidden-chrome exit takes this spot in the same commit that hides the
                // chrome: the pill goes at once instead of fading with the bar, so the two never
                // paint together.
                <div className={cn('contents', !visible && 'invisible')}>
                  <ReaderBackPill
                    label={readingLabel(seriesTitle, chapterTitle)}
                    compactLabel={compactReadingLabel(seriesTitle, chapterTitle)}
                    onClick={onClose}
                  />
                </div>
              ) : chapterTitle ? (
                <span className="min-w-0 truncate text-sm font-medium text-stage-foreground">
                  {chapterTitle}
                </span>
              ) : null}
              {sourceName ? (
                <span
                  className="type-meta hidden min-w-0 truncate text-stage-muted-foreground md:inline"
                  title={sourceName}
                  data-testid="reader-source"
                >
                  {sourceName}
                </span>
              ) : null}
              {showPageNumber && !phoneLayout ? (
                <Badge
                  size="meta"
                  variant="secondary"
                  className="shrink-0 whitespace-nowrap border border-glass-edge bg-glass-plate text-stage-foreground"
                  data-testid="reader-page-number"
                >
                  {currentPage} / {totalPages}
                </Badge>
              ) : null}
            </div>

            <div className="relative flex shrink-0 items-center justify-between gap-2 py-1 md:justify-end md:py-0">
              <div
                aria-hidden="true"
                data-testid="reader-chrome-plate-phone-actions"
                className="pointer-events-none absolute inset-0 -z-10 md:hidden"
              >
                <GlassSurface level="stage" tone="reader" className="h-full w-full" />
              </div>
              {/* Phone row 2 (§7.6): previous chapter, settings, chapters, actions, next chapter. */}
              <Tooltip
                side="top"
                tone="reader"
                content={stageTooltipLabel(
                  'Previous chapter',
                  shortcutHint(shortcuts, 'prevChapter'),
                )}
              >
                <Button
                  size="icon"
                  variant="ghost"
                  className={cn(STAGE_BUTTON, 'md:hidden')}
                  aria-label="Previous chapter"
                  aria-keyshortcuts={ariaKeyShortcuts(shortcutFor(shortcuts, 'prevChapter'))}
                  disabled={!onPreviousChapter}
                  onClick={onPreviousChapter}
                >
                  <ChevronsLeft className="size-5" />
                </Button>
              </Tooltip>
              <Tooltip side="top" tone="reader" content="Settings">
                <Button
                  size="icon"
                  variant="ghost"
                  className={STAGE_BUTTON}
                  aria-label="Settings"
                  onClick={onOpenSettings}
                  ref={settingsButtonRef}
                >
                  <Settings className="size-5" />
                </Button>
              </Tooltip>
              <Tooltip side="top" tone="reader" content="Chapters">
                <Button
                  size="icon"
                  variant="ghost"
                  className={cn(STAGE_BUTTON, 'md:hidden')}
                  aria-label="Chapters"
                  disabled={!onClose}
                  onClick={onClose}
                >
                  <List className="size-5" />
                </Button>
              </Tooltip>
              {onOpenChapterActions ? (
                <Tooltip side="top" tone="reader" content="More reader controls">
                  <Button
                    size="icon"
                    variant="ghost"
                    className={STAGE_BUTTON}
                    aria-label="More reader controls"
                    aria-haspopup="dialog"
                    onClick={onOpenChapterActions}
                    ref={chapterActionsButtonRef}
                  >
                    <MoreHorizontal className="size-5" />
                  </Button>
                </Tooltip>
              ) : null}
              {onOpenShortcuts ? (
                <Tooltip
                  side="bottom"
                  tone="reader"
                  className="max-md:hidden"
                  content={stageTooltipLabel('Keyboard shortcuts', '?')}
                >
                  <Button
                    size="icon"
                    variant="ghost"
                    className={cn(STAGE_BUTTON, 'hidden md:inline-flex')}
                    aria-label="Keyboard shortcuts"
                    onClick={onOpenShortcuts}
                  >
                    <Keyboard className="size-5" />
                  </Button>
                </Tooltip>
              ) : null}
              {onToggleFullscreen ? (
                <Tooltip
                  side="bottom"
                  tone="reader"
                  className="max-md:hidden"
                  content={stageTooltipLabel(
                    'Maximize',
                    shortcutHint(shortcuts, 'toggleFullscreen'),
                  )}
                >
                  <Button
                    size="icon"
                    variant="ghost"
                    className={cn(STAGE_BUTTON, 'hidden md:inline-flex')}
                    aria-label="Maximize"
                    aria-keyshortcuts={ariaKeyShortcuts(shortcutFor(shortcuts, 'toggleFullscreen'))}
                    onClick={onToggleFullscreen}
                  >
                    <Maximize2 className="size-5" />
                  </Button>
                </Tooltip>
              ) : null}
              <Tooltip
                side="top"
                tone="reader"
                content={stageTooltipLabel('Next chapter', shortcutHint(shortcuts, 'nextChapter'))}
              >
                <Button
                  size="icon"
                  variant="ghost"
                  className={cn(STAGE_BUTTON, 'md:hidden')}
                  aria-label="Next chapter"
                  aria-keyshortcuts={ariaKeyShortcuts(shortcutFor(shortcuts, 'nextChapter'))}
                  disabled={!onNextChapter}
                  onClick={onNextChapter}
                >
                  <ChevronsRight className="size-5" />
                </Button>
              </Tooltip>
            </div>
          </div>

          <div
            data-reader-chrome-row="rail"
            className="contents md:relative md:isolate md:flex md:items-center md:justify-between md:gap-2 md:px-3 md:py-1.5"
          >
            <div
              aria-hidden="true"
              data-testid="reader-chrome-plate-rail"
              className="pointer-events-none absolute inset-0 -z-10 hidden md:block"
            >
              <GlassSurface level="stage" tone="reader" className="h-full w-full" />
            </div>
            <Tooltip
              side="top"
              tone="reader"
              className="max-md:hidden"
              content={stageTooltipLabel('Previous page', shortcutHint(shortcuts, 'prevPage'))}
            >
              <Button
                size="icon"
                variant="ghost"
                onClick={handlePrevious}
                disabled={currentPage <= 1}
                className={cn(STAGE_BUTTON, 'hidden shrink-0 disabled:opacity-30 md:inline-flex')}
                aria-label="Previous page"
                aria-keyshortcuts={ariaKeyShortcuts(shortcutFor(shortcuts, 'prevPage'))}
              >
                <SkipBack className="size-5" />
              </Button>
            </Tooltip>

            {onModeChange && (
              <div ref={modeBarRef} className="invisible absolute shrink-0 md:visible md:relative">
                <GlassSurface
                  level="thin"
                  plate
                  className="rounded-full p-1"
                  data-testid="reader-mode-switcher"
                >
                  <ToggleGroup
                    label="Page layout"
                    value={mode}
                    onChange={onModeChange}
                    className="m-0 flex min-w-0 items-center"
                  >
                    <div
                      ref={modeHighlightRef}
                      aria-hidden
                      data-testid="reader-mode-highlight"
                      className="pointer-events-none absolute top-1 bottom-1 left-0 w-0 rounded-full border border-glass-specular bg-stage-selected opacity-0"
                    />
                    {readerModes.map((m) => (
                      <ToggleGroupItem
                        key={m.value}
                        ref={(node) => {
                          modeButtonRefs.current[m.value] = node;
                        }}
                        value={m.value}
                        className={cn(
                          // `type-label`: a control name over artwork, never `type-micro` (§4). The
                          // focus ring sits 2px off the pill (a transparent offset) so it reads on
                          // the white highlight and on the dark trough alike, in stage ink rather
                          // than the theme ring. A ring, not an outline: `transition-colors` would
                          // fade the outline colour in, and focus does not animate (§5).
                          'relative z-10 flex min-h-11 min-w-11 items-center justify-center rounded-full px-3 py-1 type-label outline-none transition-colors focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-transparent',
                          mode === m.value
                            ? 'text-stage-selected-foreground'
                            : 'text-stage-foreground',
                        )}
                      >
                        {m.label}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </GlassSurface>
              </div>
            )}

            {/*
              Phone row 1 (§7.6): the full-width rail with its page counter on its own
              plate, ordered first so it sits above the actions row. From `md` up the
              rail keeps its place between the page-turn buttons, with the current and
              total counts at its ends.
            */}
            <div className="relative order-first flex flex-1 items-center gap-3 py-1 md:order-none md:w-auto md:gap-4 md:px-4 md:py-0">
              <div
                aria-hidden="true"
                data-testid="reader-chrome-plate-phone-rail"
                className="pointer-events-none absolute inset-0 -z-10 md:hidden"
              >
                <GlassSurface level="stage" tone="reader" className="h-full w-full" />
              </div>
              <span className="type-meta hidden text-stage-muted-foreground tabular-nums md:inline">
                {currentPage}
              </span>
              <ReaderProgressRail
                value={currentPage}
                min={1}
                max={totalPages}
                onChange={(next) => onPageChange?.(next)}
                reducedMotion={reducedMotion}
                {...(renderPagePreview !== undefined ? { renderPreview: renderPagePreview } : {})}
              />
              <span className="type-meta hidden text-stage-muted-foreground tabular-nums md:inline">
                {totalPages}
              </span>
              {showPageNumber && phoneLayout ? (
                <span
                  className="type-meta shrink-0 text-stage-muted-foreground tabular-nums"
                  data-testid="reader-phone-page-count"
                >
                  {currentPage} / {totalPages}
                </span>
              ) : null}
            </div>

            <Tooltip
              side="top"
              tone="reader"
              className="max-md:hidden"
              content={stageTooltipLabel('Next page', shortcutHint(shortcuts, 'nextPage'))}
            >
              <Button
                size="icon"
                variant="ghost"
                onClick={handleNext}
                disabled={currentPage >= totalPages && !onChapterEnd}
                className={cn(STAGE_BUTTON, 'hidden shrink-0 disabled:opacity-30 md:inline-flex')}
                aria-label="Next page"
                aria-keyshortcuts={ariaKeyShortcuts(shortcutFor(shortcuts, 'nextPage'))}
              >
                <SkipForward className="size-5" />
              </Button>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The active-mode pill morphs between options instead of blinking: one highlight element is
 * tweened to the active button's box (transform + width).
 */
function useModePillMotion({
  modeBarRef,
  modeHighlightRef,
  modeButtonRefs,
  mode,
  reducedMotion,
  visible,
}: {
  readonly modeBarRef: RefObject<HTMLDivElement | null>;
  readonly modeHighlightRef: RefObject<HTMLDivElement | null>;
  readonly modeButtonRefs: RefObject<Record<string, HTMLButtonElement | null>>;
  readonly mode: ReaderMode;
  readonly reducedMotion: boolean;
  readonly visible: boolean;
}) {
  useGSAP(
    () => {
      const highlight = modeHighlightRef.current;
      const active = modeButtonRefs.current[mode];
      const bar = modeBarRef.current;
      if (!highlight || !active || !bar) return;
      const barRect = bar.getBoundingClientRect();
      const rect = active.getBoundingClientRect();
      const x = rect.left - barRect.left;
      readerModePill(highlight, { x, width: rect.width, reducedMotion });
    },
    { scope: modeBarRef, dependencies: [mode, reducedMotion, visible] },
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
