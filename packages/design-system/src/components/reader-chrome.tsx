import { useRef, useCallback, type ReactNode } from 'react';
import { useGSAP } from '@gsap/react';
import { Maximize2, MoreHorizontal, Settings, SkipBack, SkipForward } from 'lucide-react';
import { cn } from '../lib/cn.js';
import { chromeShow, chromeHide, readerModePill } from '../motion/index.js';
import { useReducedMotion } from '../motion/index.js';
import { Button } from './ui/button.js';
import { ReaderProgressRail } from './reader-progress-rail.js';
import { Badge } from './ui/badge.js';
import { GlassSurface } from './glass-surface.js';
import { ReaderBackPill } from './reader-back-pill.js';
import { readingLabel } from './reading-label.js';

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
  onClose?: (() => void) | undefined;
  onChapterEnd?: (() => void) | undefined;
}

const readerModes: { value: ReaderMode; label: string }[] = [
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
  onClose,
  onChapterEnd,
}: ReaderChromeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const modeBarRef = useRef<HTMLDivElement>(null);
  const modeHighlightRef = useRef<HTMLDivElement>(null);
  const modeButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const reducedMotion = useReducedMotion();

  // The active-mode pill morphs between options instead of blinking: one
  // highlight element is tweened to the active button's box (transform + width).
  useGSAP(
    () => {
      const highlight = modeHighlightRef.current;
      const active = mode ? modeButtonRefs.current[mode] : null;
      const bar = modeBarRef.current;
      if (!highlight || !active || !bar) return;
      const barRect = bar.getBoundingClientRect();
      const rect = active.getBoundingClientRect();
      const x = rect.left - barRect.left;
      readerModePill(highlight, { x, width: rect.width, reducedMotion });
    },
    { scope: modeBarRef, dependencies: [mode, reducedMotion] },
  );

  useGSAP(
    () => {
      if (!ref.current) return;

      if (visible) {
        chromeShow(ref.current, { reducedMotion });
      } else {
        chromeHide(ref.current, { reducedMotion });
      }
    },
    { scope: ref, dependencies: [visible, reducedMotion] },
  );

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
      <GlassSurface
        level="stage"
        tone="reader"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-none"
        data-testid="reader-chrome-stage"
      />
      <div
        aria-hidden="true"
        data-testid="reader-chrome-gradient"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/85 via-black/60 to-transparent"
      />

      <div
        data-reader-chrome-row="top"
        className="safe-area-x safe-area-top relative isolate flex items-center justify-between gap-2 pb-3"
      >
        <div
          aria-hidden="true"
          data-glass-plate=""
          className="glass-plate pointer-events-none absolute inset-0 -z-10"
        />
        {/*
          The back pill carries what is being read; without a way out the title stands alone. It
          sits at the top of the row, where the pending header and the hidden-chrome exit put it,
          so it never moves when the chrome toggles.
        */}
        <div className="flex min-w-0 flex-1 items-center gap-2 self-start">
          {onClose ? (
            <ReaderBackPill label={readingLabel(seriesTitle, chapterTitle)} onClick={onClose} />
          ) : chapterTitle ? (
            <span className="min-w-0 truncate text-sm font-medium text-stage-foreground">
              {chapterTitle}
            </span>
          ) : null}
          {sourceName ? (
            <span
              className="type-meta hidden min-w-0 truncate text-stage-muted-foreground sm:inline"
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
              className="text-stage-foreground hover:bg-primary/20"
              aria-label="Chapter actions"
              onClick={onOpenChapterActions}
            >
              <MoreHorizontal className="size-5" />
            </Button>
          ) : null}
          <Button
            size="icon"
            variant="ghost"
            className="text-stage-foreground hover:bg-primary/20"
            aria-label="Settings"
            onClick={onOpenSettings}
            ref={settingsButtonRef}
          >
            <Settings className="size-5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="text-stage-foreground hover:bg-primary/20"
            aria-label="Maximize"
            onClick={onToggleFullscreen}
          >
            <Maximize2 className="size-5" />
          </Button>
        </div>
      </div>

      <div
        data-reader-chrome-row="rail"
        className="safe-area-x relative isolate flex items-center justify-between gap-1 py-2 sm:gap-2"
      >
        <div
          aria-hidden="true"
          data-glass-plate=""
          className="glass-plate pointer-events-none absolute inset-0 -z-10"
        />
        <Button
          size="icon"
          variant="ghost"
          onClick={handlePrevious}
          disabled={currentPage <= 1}
          className="shrink-0 text-stage-foreground hover:bg-primary/20 disabled:opacity-30"
          aria-label="Previous page"
        >
          <SkipBack className="size-5" />
        </Button>

        {/*
          On phones the mode switch shares the rail row with the page slider, so
          the top row stays one line. The rail's duplicate page numbers give up
          their space there; the top-row badge already carries the count.
        */}
        {mode && onModeChange && (
          <div ref={modeBarRef} className="relative shrink-0">
            <GlassSurface
              level="thin"
              plate
              className="rounded-full p-1"
              data-testid="reader-mode-switcher"
            >
              <fieldset
                aria-label="Page layout"
                className="m-0 flex min-w-0 items-center gap-1 border-0 p-0"
              >
                <div
                  ref={modeHighlightRef}
                  aria-hidden
                  data-testid="reader-mode-highlight"
                  className="pointer-events-none absolute top-1 bottom-1 left-0 w-0 rounded-full border border-glass-specular bg-stage-selected opacity-0"
                />
                {readerModes.map((m) => (
                  <button
                    key={m.value}
                    ref={(node) => {
                      modeButtonRefs.current[m.value] = node;
                    }}
                    onClick={() => onModeChange(m.value)}
                    aria-pressed={mode === m.value}
                    className={cn(
                      // 24px keeps the segment on the WCAG 2.5.8 target floor;
                      // the old 21px pill was shorter than the minimum.
                      'relative z-10 flex min-h-6 items-center rounded-full px-2 py-1 type-micro transition-colors sm:px-3',
                      mode === m.value ? 'text-stage-selected-foreground' : 'text-stage-foreground',
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </fieldset>
            </GlassSurface>
          </div>
        )}

        <div className="flex min-w-0 flex-1 items-center gap-2 px-1 sm:gap-4 sm:px-4">
          <span className="type-meta hidden text-stage-muted-foreground sm:inline">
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
          <span className="type-meta hidden text-stage-muted-foreground sm:inline">
            {totalPages}
          </span>
        </div>

        <Button
          size="icon"
          variant="ghost"
          onClick={handleNext}
          disabled={currentPage >= totalPages && !onChapterEnd}
          className="shrink-0 text-stage-foreground hover:bg-primary/20 disabled:opacity-30"
          aria-label="Next page"
        >
          <SkipForward className="size-5" />
        </Button>
      </div>
    </div>
  );
}
