import { useRef } from 'react';
import { useGSAP } from '@gsap/react';
import { ChevronLeft } from '@app/design-system/icons';
import { Button, GlassSurface, PageHeader, useStateReducer } from '@app/design-system';
import {
  stickyHeaderEnter,
  stickyHeaderExit,
  stickyHeaderHide,
  useReducedMotion,
} from '@app/design-system/motion';

/** The shell's page scroller, which the compact sticky bar sticks to (null falls back to viewport). */
function pageScroller(node: Element): Element | null {
  return node.closest('main');
}

/** Whether the observed full header left through the top edge of the scroller. */
function isPastTop(entry: IntersectionObserverEntry): boolean {
  return !entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0);
}

export interface DiscoverExpandedSectionHeaderProps {
  readonly title: string;
  readonly backLabel: string;
  readonly onBack: () => void;
}

/**
 * Header for an expanded Discover section view (issue #949).
 *
 * At scroll top, renders the full editorial `PageHeader` with the round Back button in normal flow
 * (zero CLS). Once that header scrolls past the top of `<main id="main-content">`, a compact
 * floating `GlassSurface` bar glides in at `sticky top-0` so Back and the truncated section title
 * stay reachable without shifting layout or cluttering the manga grid.
 */
export function DiscoverExpandedSectionHeader({
  title,
  backLabel,
  onBack,
}: DiscoverExpandedSectionHeaderProps) {
  const [compact, setCompact] = useStateReducer<boolean, boolean>((_, next) => next, false);
  const [headerNode, setHeaderNode] = useStateReducer<HTMLDivElement | null, HTMLDivElement | null>(
    (_, next) => next,
    null,
  );
  const barRef = useRef<HTMLDivElement | null>(null);
  const placedRef = useRef(false);
  const reducedMotion = useReducedMotion();

  // `useGSAP` owns the IntersectionObserver lifecycle, matching DetailTopBar: no `useEffect`.
  useGSAP(
    () => {
      if (headerNode === null || typeof IntersectionObserver === 'undefined') return undefined;
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry === undefined || !headerNode.isConnected) return;
          setCompact(isPastTop(entry));
        },
        { root: pageScroller(headerNode) },
      );
      observer.observe(headerNode);
      return () => observer.disconnect();
    },
    { dependencies: [headerNode], revertOnUpdate: true },
  );

  // GSAP owns the compact bar's transform, opacity and visibility; no CSS transition touches them.
  useGSAP(
    () => {
      const bar = barRef.current;
      if (bar === null) return;
      if (!placedRef.current) {
        placedRef.current = true;
        if (!compact) {
          stickyHeaderHide(bar, { reducedMotion });
          return;
        }
      }
      if (compact) stickyHeaderEnter(bar, { reducedMotion });
      else stickyHeaderExit(bar, { reducedMotion });
    },
    { dependencies: [compact, reducedMotion], scope: barRef, revertOnUpdate: false },
  );

  return (
    <>
      <div
        data-discover-sticky-header=""
        data-state={compact ? 'open' : 'closed'}
        // The page's top shadow would stand in the margins beside the pill.
        data-no-top-fade={compact ? '' : undefined}
        className="pointer-events-none sticky top-0 z-30 -mb-4 h-0"
      >
        <div
          ref={barRef}
          inert={!compact}
          aria-hidden={!compact || undefined}
          className="invisible pt-2 opacity-0 tablet:pt-3"
        >
          <div
            className={
              compact
                ? 'pointer-events-auto inline-flex max-w-full'
                : 'pointer-events-none inline-flex max-w-full'
            }
          >
            <GlassSurface
              level="regular"
              plate
              data-discover-sticky-surface=""
              className="min-w-0 max-w-full"
            >
              <div className="flex min-w-0 items-center gap-1.5 p-1 pe-4">
                <Button
                  type="button"
                  variant="ghost"
                  size="title"
                  data-discover-sticky-back=""
                  className="shrink-0"
                  onClick={onBack}
                >
                  <ChevronLeft aria-hidden="true" className="rtl:-scale-x-100" />
                  <span className="sr-only">{backLabel}</span>
                </Button>
                <p
                  aria-hidden="true"
                  data-discover-sticky-title=""
                  className="type-heading min-w-0 truncate text-foreground"
                >
                  {title}
                </p>
              </div>
            </GlassSurface>
          </div>
        </div>
      </div>

      <div ref={setHeaderNode}>
        <PageHeader
          title={title}
          back={{
            label: backLabel,
            onClick: onBack,
            ...(compact ? { className: 'invisible pointer-events-none' } : {}),
          }}
        />
      </div>
    </>
  );
}
