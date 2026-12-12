import { useRef, useCallback, type ReactNode, type RefObject } from 'react';
import { useGSAP } from '@gsap/react';
import { Maximize2, MoreHorizontal, Settings, SkipBack, SkipForward } from 'lucide-react';
import { Badge, Button, cn, GlassSurface, ToggleGroup, ToggleGroupItem } from '@app/design-system';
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
        // Below the desktop title bar (`--title-bar-height`, 0 on the web and in fullscreen).
        'dark below-title-bar fixed inset-x-0 z-50 flex flex-col opacity-0',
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
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/85 via-black/60 to-transparent"
      />

      {/*
        The chrome floats as stage-glass plates rather than a full-bleed band: one plate carries
        the phone's single control row, and from `md` up the top bar and the rail row each get
        their own inset 24px plate. The safe-area utilities on the wrapper keep both plates clear
        of the notch and the desktop title bar (`below-title-bar`).
      */}
      <div className="safe-area-x safe-area-top relative pb-2 md:pb-0">
        {/* `pr-3`: the phone plate's trailing rail ends inside its rounded edge, not on it. */}
        <div className="relative flex items-center gap-2 pr-3 md:flex-col md:items-stretch md:gap-3 md:pr-0">
          <div
            aria-hidden="true"
            data-testid="reader-chrome-plate-phone"
            className="pointer-events-none absolute inset-0 -z-10 md:hidden"
          >
            <GlassSurface level="stage" tone="reader" className="h-full w-full" />
          </div>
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
            <div className="flex min-w-0 flex-1 items-center gap-2 md:self-start">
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
              {showPageNumber ? (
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

            <div className="flex shrink-0 items-center justify-end gap-2">
              {onOpenChapterActions ? (
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-11 text-stage-foreground hover:bg-glass-plate focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent"
                  aria-label="More reader controls"
                  aria-haspopup="dialog"
                  onClick={onOpenChapterActions}
                  ref={chapterActionsButtonRef}
                >
                  <MoreHorizontal className="size-5" />
                </Button>
              ) : null}
              <Button
                size="icon"
                variant="ghost"
                className="size-11 text-stage-foreground hover:bg-glass-plate focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent"
                aria-label="Settings"
                onClick={onOpenSettings}
                ref={settingsButtonRef}
              >
                <Settings className="size-5" />
              </Button>
              {onToggleFullscreen ? (
                <Button
                  size="icon"
                  variant="ghost"
                  className="hidden size-11 text-stage-foreground hover:bg-glass-plate focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent md:inline-flex"
                  aria-label="Maximize"
                  onClick={onToggleFullscreen}
                >
                  <Maximize2 className="size-5" />
                </Button>
              ) : null}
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
            <Button
              size="icon"
              variant="ghost"
              onClick={handlePrevious}
              disabled={currentPage <= 1}
              className="hidden size-11 shrink-0 text-stage-foreground hover:bg-glass-plate focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent disabled:opacity-30 md:inline-flex"
              aria-label="Previous page"
            >
              <SkipBack className="size-5" />
            </Button>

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

            <div className="flex w-16 min-w-11 shrink-0 items-center md:w-auto md:flex-1 md:gap-4 md:px-4">
              <span className="type-meta hidden text-stage-muted-foreground md:inline">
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
              <span className="type-meta hidden text-stage-muted-foreground md:inline">
                {totalPages}
              </span>
            </div>

            <Button
              size="icon"
              variant="ghost"
              onClick={handleNext}
              disabled={currentPage >= totalPages && !onChapterEnd}
              className="hidden size-11 shrink-0 text-stage-foreground hover:bg-glass-plate focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent disabled:opacity-30 md:inline-flex"
              aria-label="Next page"
            >
              <SkipForward className="size-5" />
            </Button>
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
