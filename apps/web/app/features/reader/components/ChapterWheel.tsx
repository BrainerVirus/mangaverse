import { useLingui } from '@lingui/react/macro';
import { BookOpen, Check } from '@app/design-system/icons';
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type MouseEvent,
  type PointerEvent,
  type TouchEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { cn, useStateReducer } from '@app/design-system';
import { useReducedMotion } from '@app/design-system/motion';
import { READER_STAGE_FILLED_BUTTON_CLASS } from '@app/reader/ui';
import { normalizeChapterLanguage, type Chapter, type ChapterId } from '@app/shared';
import { useChapterLanguageName } from '@/features/library';
import {
  WHEEL_DRAG_THRESHOLD_PX,
  WHEEL_OVERSCAN,
  WHEEL_SLOT_HEIGHT,
  computeDragCoastIndex,
  computeDragVelocity,
  computeWheelRowProjection,
  computeWheelWindow,
  wheelIndexAtScrollTop,
  wheelKeyboardTarget,
  wheelScrollReducer,
  type WheelDragSample,
} from './chapter-wheel-math.js';

function scrollWheelTo(node: HTMLDivElement, top: number, instant: boolean) {
  if (typeof node.scrollTo === 'function') {
    node.scrollTo({ top, behavior: instant ? 'instant' : 'smooth' });
  } else {
    node.scrollTop = top;
  }
}

function useWheelDrag(
  reduced: boolean,
  count: number,
  onSyncTop: (nextTop: number) => void,
  onCancelKeyboardTarget: () => void,
) {
  const drag = useRef<{
    id: number;
    origin: number;
    top: number;
    samples: WheelDragSample[];
  } | null>(null);
  const suppressClick = useRef(false);

  function finish(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    drag.current = null;
    const node = event.currentTarget;
    if (!node.hasPointerCapture(event.pointerId)) return;
    delete node.dataset.dragging;
    const velocity =
      event.type === 'pointerup' ? computeDragVelocity(start.samples, event.timeStamp) : 0;
    const target = computeDragCoastIndex({
      scrollTop: node.scrollTop,
      velocityPxPerMs: velocity,
      count,
      reducedMotion: reduced,
    });
    const targetTop = target * WHEEL_SLOT_HEIGHT;
    scrollWheelTo(node, targetTop, reduced);
    if (reduced || typeof node.scrollTo !== 'function') {
      onSyncTop(targetTop);
    }
  }

  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      suppressClick.current = false;
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      event.currentTarget.focus({ preventScroll: true });
      drag.current = {
        id: event.pointerId,
        origin: event.clientY,
        top: event.currentTarget.scrollTop,
        samples: [{ y: event.clientY, t: event.timeStamp }],
      };
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const start = drag.current;
      if (start?.id !== event.pointerId || !(event.buttons & 1)) return;
      const node = event.currentTarget;
      const delta = start.origin - event.clientY;
      // Capture only after threshold travel so normal clicks reach their chapter option directly.
      if (!node.hasPointerCapture(event.pointerId)) {
        if (Math.abs(delta) < WHEEL_DRAG_THRESHOLD_PX) return;
        onCancelKeyboardTarget();
        node.setPointerCapture(event.pointerId);
        node.dataset.dragging = 'true';
        suppressClick.current = true;
      }
      const nextTop = Math.max(0, Math.min((count - 1) * WHEEL_SLOT_HEIGHT, start.top + delta));
      node.scrollTop = nextTop;
      onSyncTop(nextTop);
      start.samples.push({ y: event.clientY, t: event.timeStamp });
      if (start.samples.length > 8) start.samples.shift();
    },
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      delete event.currentTarget.dataset.dragging;
      drag.current = null;
    },
    onClickCapture(event: MouseEvent<HTMLDivElement>) {
      if (!suppressClick.current) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}

export function ChapterWheel({
  chapters,
  current,
  startAt = current,
  readIds,
  buttonSlot,
  onOpenChapter,
}: {
  readonly chapters: readonly Chapter[];
  readonly current: ChapterId;
  /** The row the wheel opens on, when the open chapter is not the one. */
  readonly startAt?: ChapterId | undefined;
  readonly readIds: ReadonlySet<ChapterId>;
  /** Where the confirm button goes instead of under the wheel; `null` draws none. */
  readonly buttonSlot?: HTMLElement | null | undefined;
  readonly onOpenChapter: (id: ChapterId) => void;
}) {
  const { t } = useLingui();
  const nameOf = useChapterLanguageName();
  const reduced = useReducedMotion();
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const placedRef = useRef(false);
  const touchingRef = useRef(false);
  const settleTimerRef = useRef<number | undefined>(undefined);
  const count = chapters.length;

  const initial = useMemo(
    () =>
      Math.max(
        0,
        chapters.findIndex((chapter) => chapter.id === startAt),
      ),
    [chapters, startAt],
  );
  const multilingual = useMemo(
    () => new Set(chapters.map((chapter) => normalizeChapterLanguage(chapter.language))).size > 1,
    [chapters],
  );

  const [scrollState, dispatchScroll] = useStateReducer(wheelScrollReducer, () => ({
    top: initial * WHEEL_SLOT_HEIGHT,
    keyTarget: null,
    targetOriginTop: null,
  }));
  const { top, keyTarget } = scrollState;

  const drag = useWheelDrag(
    reduced,
    count,
    (nextTop) => dispatchScroll({ type: 'scroll', top: nextTop }),
    () => dispatchScroll({ type: 'user' }),
  );

  const { active: windowActive, virtual, start, end, totalHeight } = computeWheelWindow(top, count);
  const active =
    keyTarget !== null && keyTarget >= start && keyTarget < end ? keyTarget : windowActive;
  const activeChapter = chapters[active];
  const activeIsCurrent = activeChapter?.id === current;

  const scrollToIndex = (node: HTMLDivElement, target: number) => {
    const targetTop = target * WHEEL_SLOT_HEIGHT;
    const alreadyAtTarget = Math.abs(node.scrollTop - targetTop) < 2;
    const instant =
      alreadyAtTarget ||
      reduced ||
      typeof node.scrollTo !== 'function' ||
      Math.abs(target - windowActive) > WHEEL_OVERSCAN;
    window.clearTimeout(settleTimerRef.current);
    dispatchScroll({ type: 'target', target, instant, fromTop: node.scrollTop });
    scrollWheelTo(node, targetTop, instant);
  };

  const scheduleFallbackSettle = (node: HTMLDivElement) => {
    window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => {
      if (touchingRef.current || node.dataset.dragging === 'true') return;
      dispatchScroll({ type: 'settle', top: node.scrollTop });
      if (!virtual) return;
      const targetTop = wheelIndexAtScrollTop(node.scrollTop, count) * WHEEL_SLOT_HEIGHT;
      if (Math.abs(node.scrollTop - targetTop) > 0.5) {
        scrollWheelTo(node, targetTop, reduced);
      }
    }, 150);
  };

  // Place the open chapter in the center band on mount, reconcile programmatic scroll targets on
  // scrollend, and snap virtualized lists once momentum ends (mandatory snap on virtual rows would
  // cap a fast native flick at the overscan edge).
  useLayoutEffect(() => {
    const node = viewport.current;
    if (node === null) return undefined;
    if (!placedRef.current) {
      placedRef.current = true;
      node.scrollTop = initial * WHEEL_SLOT_HEIGHT;
    }
    const settle = () => {
      if (touchingRef.current || node.dataset.dragging === 'true') return;
      dispatchScroll({ type: 'settle', top: node.scrollTop });
      if (!virtual) return;
      const targetTop = wheelIndexAtScrollTop(node.scrollTop, count) * WHEEL_SLOT_HEIGHT;
      if (Math.abs(node.scrollTop - targetTop) > 0.5) {
        scrollWheelTo(node, targetTop, reduced);
      }
    };
    node.addEventListener('scrollend', settle);
    return () => {
      node.removeEventListener('scrollend', settle);
      window.clearTimeout(settleTimerRef.current);
    };
  }, [count, dispatchScroll, initial, reduced, virtual]);

  const handleTouchStart = () => {
    touchingRef.current = true;
    dispatchScroll({ type: 'user' });
    window.clearTimeout(settleTimerRef.current);
  };

  const handleTouchFinish = (event: TouchEvent<HTMLDivElement>) => {
    touchingRef.current = false;
    if (virtual && !('onscrollend' in event.currentTarget)) {
      scheduleFallbackSettle(event.currentTarget);
    }
  };

  const button =
    activeChapter === undefined ? null : (
      <button
        type="button"
        className={cn(READER_STAGE_FILLED_BUTTON_CLASS, 'w-full')}
        onClick={() => onOpenChapter(activeChapter.id)}
      >
        <span className="truncate">
          {activeIsCurrent
            ? t({ id: 'reader.settings.done', message: 'Done' })
            : t({ id: 'chapters.open', message: `Open ${activeChapter.title}` })}
        </span>
      </button>
    );

  return (
    <div className="flex flex-col gap-3 text-stage-foreground">
      <div className="relative rounded-control has-focus-visible:ring-2 has-focus-visible:ring-stage-foreground">
        <div
          aria-hidden="true"
          data-chapter-wheel-band=""
          data-drum-band=""
          className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-control border-y border-stage-foreground/15 bg-stage-foreground/10"
          style={{ height: WHEEL_SLOT_HEIGHT }}
        />
        <div
          ref={viewport}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ruling: my3wuuee-25b9715127cc (custom 3D virtualized chapter scroll wheel with full ARIA listbox/option and aria-activedescendant semantics; a native <select> cannot provide curved drum scrolling or virtualization)
          role="listbox"
          tabIndex={0}
          aria-label={t({ id: 'chapters.title', message: 'Chapters' })}
          aria-activedescendant={count > 0 ? `${id}-${active}` : undefined}
          data-chapter-wheel=""
          data-drum-tread=""
          className={cn(
            // Vertical pans are the wheel's; a sideways one is left for turning the drum.
            'relative cursor-grab touch-pan-y overflow-y-auto overscroll-contain rounded-control outline-none select-none data-dragging:cursor-grabbing data-dragging:snap-none',
            !virtual && 'snap-y snap-mandatory',
          )}
          {...drag}
          onWheel={() => {
            dispatchScroll({ type: 'user' });
          }}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchFinish}
          onTouchCancel={handleTouchFinish}
          onScroll={(event) => {
            const node = event.currentTarget;
            dispatchScroll({ type: 'scroll', top: node.scrollTop });
            if ((virtual || keyTarget !== null) && !('onscrollend' in node)) {
              scheduleFallbackSettle(node);
            }
          }}
          onKeyDown={(event) => {
            const node = event.currentTarget;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopPropagation();
              const chosen = chapters[active];
              if (chosen !== undefined) onOpenChapter(chosen.id);
              return;
            }
            const target = wheelKeyboardTarget(event.key, active, count);
            if (target === undefined) return;
            event.preventDefault();
            event.stopPropagation();
            if (target === active) return;
            scrollToIndex(node, target);
          }}
        >
          <div className="relative" style={{ height: totalHeight }}>
            {chapters.slice(start, end).map((chapter, offsetIndex) => {
              const index = start + offsetIndex;
              const offset = index - top / WHEEL_SLOT_HEIGHT;
              const projection = computeWheelRowProjection(offset, reduced);
              const isCurrent = chapter.id === current;
              const isRead = readIds.has(chapter.id);
              const isCentered = index === active;
              const languageLabel = multilingual
                ? nameOf(normalizeChapterLanguage(chapter.language))
                : undefined;
              const statusLabel = isRead
                ? t({ id: 'chapters.read', message: 'Read' })
                : t({ id: 'chapters.unread', message: 'Unread' });
              const optionLabel =
                languageLabel === undefined
                  ? `${chapter.title}, ${statusLabel}`
                  : `${chapter.title}, ${languageLabel}, ${statusLabel}`;
              return (
                // oxlint-disable-next-line jsx-a11y/click-events-have-key-events -- ARIA option inside a listbox with aria-activedescendant; keyboard navigation and Enter/Space activation live on the listbox parent.
                <div
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ruling: my3wuuee-25b9715127cc (ARIA option inside the virtualized ChapterWheel listbox)
                  role="option"
                  tabIndex={-1}
                  data-drum-row=""
                  key={chapter.id}
                  id={`${id}-${index}`}
                  aria-label={optionLabel}
                  aria-selected={isCentered}
                  aria-current={isCurrent ? 'true' : undefined}
                  aria-posinset={index + 1}
                  aria-setsize={count}
                  data-chapter-read={isRead ? 'true' : 'false'}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (index === active) {
                      onOpenChapter(chapter.id);
                      return;
                    }
                    const node = viewport.current;
                    if (node !== null) scrollToIndex(node, index);
                  }}
                  className="absolute inset-x-0 flex cursor-pointer snap-center items-center rounded-control px-3 hover:bg-stage-tile"
                  style={{ top: index * WHEEL_SLOT_HEIGHT, height: WHEEL_SLOT_HEIGHT }}
                >
                  <span
                    className="pointer-events-none flex w-full items-center gap-2"
                    style={{
                      transform: projection.transform,
                      opacity: projection.opacity,
                    }}
                  >
                    <span aria-hidden="true" className="grid w-5 shrink-0 place-items-center">
                      {isCurrent ? <BookOpen className="size-4 text-stage-foreground" /> : null}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col items-center text-center">
                      <span
                        className={cn(
                          'w-full truncate text-base tabular-nums',
                          isCentered ? 'font-semibold' : 'font-medium',
                          isRead && !isCurrent
                            ? 'text-stage-muted-foreground'
                            : 'text-stage-foreground',
                        )}
                      >
                        {chapter.title}
                      </span>
                      {languageLabel === undefined ? null : (
                        <span className="w-full truncate type-meta text-stage-muted-foreground">
                          {languageLabel}
                        </span>
                      )}
                    </span>
                    <span aria-hidden="true" className="grid w-5 shrink-0 place-items-center">
                      {isRead ? (
                        <Check className="size-4 text-stage-muted-foreground" />
                      ) : (
                        <span className="size-1.5 rounded-full bg-stage-foreground/70" />
                      )}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {buttonSlot === undefined
        ? button
        : buttonSlot === null
          ? null
          : createPortal(button, buttonSlot)}
    </div>
  );
}
