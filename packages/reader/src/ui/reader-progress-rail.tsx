import * as React from 'react';
import { withLabelDefaults } from './label-defaults.js';
import { cn, GlassSurface, useStateReducer } from '@app/design-system';
import { DURATION, CSS_EASING } from '@app/design-system/motion';

type ReaderProgressStyle = React.CSSProperties & {
  [variable: `--${string}`]: string | number | undefined;
};

export interface ReaderProgressRailLabels {
  /** The slider's accessible name. */
  readonly slider: string;
  /** The slider's value text, such as "Page 3 of 20". */
  readonly pageOf: (value: number, max: number) => string;
}

export const DEFAULT_READER_PROGRESS_RAIL_LABELS: ReaderProgressRailLabels = {
  slider: 'Page slider',
  pageOf: (value, max) => `Page ${value} of ${max}`,
};

export interface ReaderProgressRailProps {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly onChange: (value: number) => void;
  /** Called when a drag starts/ends so callers can pause auto-follow. */
  readonly onScrubStart?: () => void;
  readonly onScrubEnd?: () => void;
  /** Small preview (page thumbnail) rendered above the rail while hovering/dragging. */
  readonly renderPreview?: (value: number) => React.ReactNode;
  readonly reducedMotion?: boolean;
  readonly className?: string;
  /** The slider's accessible name; wins over `labels.slider`. */
  readonly ariaLabel?: string;
  /** Caller-supplied copy; each key falls back to the English default. */
  readonly labels?: Partial<ReaderProgressRailLabels> | undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface RailPointerState {
  readonly scrubbing: boolean;
  readonly hovering: boolean;
  readonly hoverValue: number;
  readonly hoverX: number;
}

type RailPointerEvent =
  | { readonly type: 'move' | 'start'; readonly value: number; readonly x: number }
  | { readonly type: 'hover'; readonly hovering: boolean }
  | { readonly type: 'end' };

function reduceRailPointer(state: RailPointerState, event: RailPointerEvent): RailPointerState {
  switch (event.type) {
    case 'start':
      return { ...state, scrubbing: true, hoverValue: event.value, hoverX: event.x };
    case 'move':
      return state.hoverValue === event.value && state.hoverX === event.x
        ? state
        : { ...state, hoverValue: event.value, hoverX: event.x };
    case 'hover':
      return state.hovering === event.hovering ? state : { ...state, hovering: event.hovering };
    case 'end':
      return { ...state, scrubbing: false };
    default:
      return state;
  }
}

/**
 * Reader progress rail: a filled, rounded track with a draggable thumb and an
 * optional hover/drag preview (YouTube-style scrubber). The fill and thumb move
 * with transforms only, so scrubbing stays on the compositor.
 */
export function ReaderProgressRail({
  value,
  min,
  max,
  onChange,
  onScrubStart,
  onScrubEnd,
  renderPreview,
  reducedMotion = false,
  className,
  ariaLabel,
  labels,
}: ReaderProgressRailProps) {
  const copy = withLabelDefaults(DEFAULT_READER_PROGRESS_RAIL_LABELS, labels);
  const sliderLabel = ariaLabel ?? copy.slider;
  const trackRef = React.useRef<HTMLDivElement>(null);
  const [{ scrubbing, hovering, hoverValue, hoverX }, dispatchPointer] = useStateReducer(
    reduceRailPointer,
    { scrubbing: false, hovering: false, hoverValue: value, hoverX: 0 },
  );
  // Pointer moves fire faster than frames; one preview/commit per frame is
  // everything the reader can show, so moves queue and the frame loops over
  // the latest position only.
  const pendingRef = React.useRef<{ clientX: number; commit: boolean } | null>(null);
  const frameRef = React.useRef<number | null>(null);
  const committedRef = React.useRef<number | null>(null);
  // Track box measured once per hover/drag: the rail does not move beneath the
  // pointer, and re-measuring per move is a layout read per pointer sample.
  // shortcut: a resize mid-drag keeps the start width until release; upgrade only if the rail can resize while captured.
  const rectRef = React.useRef<DOMRect | null>(null);

  const span = Math.max(1, max - min);
  const percent = clamp(((value - min) / span) * 100, 0, 100);

  const commit = React.useCallback(
    (next: number) => {
      if (next === committedRef.current || next === value) return;
      committedRef.current = next;
      onChange(next);
    },
    [onChange, value],
  );

  const valueFromClientX = React.useCallback(
    (clientX: number): { next: number; x: number } => {
      const track = trackRef.current;
      if (track === null) return { next: value, x: 0 };
      const rect = rectRef.current ?? track.getBoundingClientRect();
      const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      return { next: Math.round(min + ratio * span), x: ratio * rect.width };
    },
    [min, span, value],
  );

  const flushPending = React.useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending === null) return;
    const { next, x } = valueFromClientX(pending.clientX);
    dispatchPointer({ type: 'move', value: next, x });
    if (pending.commit) commit(next);
  }, [commit, dispatchPointer, valueFromClientX]);

  const queuePointer = React.useCallback(
    (clientX: number, commitValue: boolean) => {
      const previous = pendingRef.current;
      pendingRef.current = { clientX, commit: commitValue || previous?.commit === true };
      frameRef.current ??= requestAnimationFrame(flushPending);
    },
    // oxlint-disable-next-line react/memo-dependencies -- flushPending runs from the deferred frame callback, not in this body; the rule cannot see that use
    [flushPending],
  );

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: a pending frame belongs to the browser frame loop and must not commit after the rail unmounts
  React.useEffect(() => {
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    };
  }, []);

  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.currentTarget.setPointerCapture?.(event.pointerId);
      rectRef.current = event.currentTarget.getBoundingClientRect();
      // Each drag dedupes from the page the reader actually shows, so a page
      // turned elsewhere (keyboard, tap, scroll) can be scrubbed back to.
      committedRef.current = value;
      const { next, x } = valueFromClientX(event.clientX);
      dispatchPointer({ type: 'start', value: next, x });
      onScrubStart?.();
      commit(next);
    },
    [commit, dispatchPointer, onScrubStart, value, valueFromClientX],
  );

  const handlePointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      queuePointer(event.clientX, scrubbing);
    },
    [queuePointer, scrubbing],
  );

  const endScrub = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!scrubbing) return;
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }
      // The release position always wins, even if its frame never ran.
      flushPending();
      rectRef.current = null;
      dispatchPointer({ type: 'end' });
      onScrubEnd?.();
    },
    [dispatchPointer, flushPending, onScrubEnd, scrubbing],
  );

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      let next: number | null = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = value + 1;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = value - 1;
      else if (event.key === 'Home') next = min;
      else if (event.key === 'End') next = max;
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      onChange(clamp(next, min, max));
    },
    [max, min, onChange, value],
  );

  const showPreview = renderPreview !== undefined && (hovering || scrubbing);
  const transition = reducedMotion
    ? 'none'
    : `transform ${DURATION.readerRail}ms ${CSS_EASING.readerRail}`;

  return (
    <div className={cn('relative flex-1', className)}>
      {showPreview ? (
        <div
          className="reader-progress-preview pointer-events-none absolute bottom-full z-10"
          // The preview follows the measured pointer position, which no static class can carry.
          // `reader-progress-preview` already centres it on that position (translateX(-50%)); a second
          // centring class doubled the shift and put the preview half its width left of the pointer.
          style={{ '--reader-progress-x': `${hoverX}px` } as ReaderProgressStyle}
          data-testid="reader-rail-preview"
        >
          <GlassSurface
            level="stage"
            tone="reader"
            elevation={3}
            className="overflow-hidden"
            data-testid="reader-rail-preview-surface"
          >
            {renderPreview(hoverValue)}
            <div className="type-meta px-2 py-1 text-center tabular-nums text-stage-foreground">
              {hoverValue}
            </div>
          </GlassSurface>
        </div>
      ) : null}

      <div
        ref={trackRef}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the scrubber is a custom widget (pointer capture, transform fill, hover preview); <input type="range"> would replace the whole track/thumb markup, its CSS and the E2E handles for no a11y gain (the ARIA slider contract below is already complete)
        role="slider"
        tabIndex={0}
        aria-label={sliderLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={copy.pageOf(value, max)}
        className="relative h-11 w-full cursor-pointer touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-stage-foreground/70"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
        onPointerEnter={(event) => {
          rectRef.current = event.currentTarget.getBoundingClientRect();
          dispatchPointer({ type: 'hover', hovering: true });
        }}
        onPointerLeave={() => {
          rectRef.current = null;
          dispatchPointer({ type: 'hover', hovering: false });
        }}
        onKeyDown={handleKeyDown}
      >
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-stage-foreground/25">
          <div
            className="reader-progress-fill absolute inset-y-0 left-0 w-full rounded-full bg-stage-foreground"
            // Progress and reduced-motion transition are computed from reader state.
            style={
              {
                '--reader-progress-scale': percent / 100,
                '--reader-progress-transition': transition,
              } as ReaderProgressStyle
            }
            data-testid="reader-rail-fill"
          />
          <div
            className="reader-progress-thumb absolute top-1/2 size-4 rounded-full bg-stage-foreground shadow-sm"
            // The thumb position and reduced-motion transition are computed from reader state.
            style={
              {
                '--reader-progress-position': `${percent}%`,
                '--reader-progress-transition': transition,
              } as ReaderProgressStyle
            }
            data-testid="reader-rail-thumb"
          />
        </div>
      </div>
    </div>
  );
}
