import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/** Resting diameter of the collapsed round exit (`h-11 w-11` = 44px). */
const COLLAPSED_WIDTH_PX = 44;
/** Horizontal inset of the text slot inside the button (`pl-3` 12px + `size-5` 20px + `gap-2` 8px). */
const CONTENT_LEFT_PX = 40;
/** Subtle horizontal travel as the title enters or leaves inside the clipped pill. */
const CONTENT_SLIDE_PX = 6;

/** Times in seconds, from the shared duration scale (DESIGN.md §5). */
export const READER_BACK_PILL_TIMING = {
  expand: DURATION.standard / 1000,
  collapse: DURATION.readerRail / 1000,
  contentFadeOut: DURATION.micro / 1000,
  surfaceFadeOut: DURATION.quick / 1000,
  surfaceFadeIn: DURATION.micro / 1000,
} as const;

export interface ReaderBackPillMotionFrame {
  /** True when the pill shows the title/chapter lines; false for the round chevron. */
  readonly expanded: boolean;
  /** Identity of the visible text lines; changes while expanded morph width cleanly. */
  readonly contentKey: string;
  /** True when the pill sits over a stage plate without its own floating glass shell. */
  readonly bare?: boolean;
}

export interface ReaderBackPillMotionParts {
  readonly button: HTMLElement;
  /** Read on each frame: absent when collapsed. */
  readonly content: () => HTMLElement | null;
  /** Optional non-blurring stage backdrop inside the button for calm `bare` crossfades. */
  readonly backdrop?: () => HTMLElement | null;
  /** Optional glass surface layers (`[data-glass-plate]`, `[data-refraction]`) to fade in on exit. */
  readonly surfaceLayers?: () => readonly HTMLElement[];
}

export interface ReaderBackPillMotionOptions {
  readonly reducedMotion: boolean;
}

export interface ReaderBackPillMotion {
  /** Set the initial frame at rest, or smoothly morph from the previous frame to this one. */
  to: (frame: ReaderBackPillMotionFrame, options: ReaderBackPillMotionOptions) => void;
  /** Stop active tweens and remove any temporary collapse ghost. */
  dispose: () => void;
}

interface ContentSnapshot {
  readonly node: HTMLElement;
  readonly width: number;
}

/**
 * Reader-safe width/opacity morph for the single persistent `ReaderBackPill`.
 * Expanding grows width from the 44px round button and fades/slides in the two-line title;
 * collapsing shrinks width back down to 44px while fading a clipped `aria-hidden` ghost of the
 * outgoing text so the button's accessible name switches immediately on commit. When `bare`
 * toggles on desktop, a non-blurring stage backdrop and the glass surface layers crossfade with
 * the top plate so the pill never flashes bare text or pops a sharp glass hairline. Reduced motion
 * snaps to the end state with zero lingering tweens.
 */
export function createReaderBackPillMotion(parts: ReaderBackPillMotionParts): ReaderBackPillMotion {
  const { button } = parts;
  let last: ReaderBackPillMotionFrame | null = null;
  let lastWidth = 0;
  let lastContentSnapshot: ContentSnapshot | null = null;
  let timeline: gsap.core.Timeline | null = null;

  function removeGhosts(): void {
    for (const ghost of button.querySelectorAll('[data-back-pill-ghost]')) ghost.remove();
  }

  function snapshotContent(): void {
    const content = parts.content();
    if (content === null) {
      lastContentSnapshot = null;
      return;
    }
    const clone = content.cloneNode(true);
    if (!(clone instanceof HTMLElement)) {
      lastContentSnapshot = null;
      return;
    }
    lastContentSnapshot = {
      node: clone,
      width: content.getBoundingClientRect().width,
    };
  }

  function slideStartX(): number {
    const rtl =
      typeof getComputedStyle === 'function' && getComputedStyle(button).direction === 'rtl';
    return rtl ? CONTENT_SLIDE_PX : -CONTENT_SLIDE_PX;
  }

  function availableContainerWidth(): number {
    let ancestor = button.parentElement;
    while (
      ancestor !== null &&
      ancestor !== document.body &&
      ancestor !== document.documentElement
    ) {
      if (!ancestor.hasAttribute('data-glass-tier')) {
        const width = ancestor.getBoundingClientRect().width;
        if (width > 0) return width;
      }
      ancestor = ancestor.parentElement;
    }
    return 0;
  }

  function surfaceTargets(): HTMLElement[] {
    const targets: HTMLElement[] = [];
    const backdrop = parts.backdrop?.() ?? null;
    if (backdrop !== null) targets.push(backdrop);
    for (const layer of parts.surfaceLayers?.() ?? []) targets.push(layer);
    return targets;
  }

  function clearSurfaceProps(): void {
    const targets = surfaceTargets();
    if (targets.length > 0) gsap.set(targets, { clearProps: 'opacity' });
  }

  function killActive(): void {
    timeline?.kill();
    timeline = null;
    const targets: HTMLElement[] = [button, ...surfaceTargets()];
    const content = parts.content();
    if (content !== null) targets.push(content);
    gsap.killTweensOf(targets);
    removeGhosts();
  }

  function rest(frame: ReaderBackPillMotionFrame): void {
    killActive();
    gsap.set(button, { clearProps: 'width' });
    const content = parts.content();
    if (content !== null) {
      gsap.set(content, { clearProps: 'opacity,transform' });
    }
    clearSurfaceProps();
    const measured = button.getBoundingClientRect().width;
    lastWidth = measured > 0 ? measured : frame.expanded ? 0 : COLLAPSED_WIDTH_PX;
    if (frame.expanded) snapshotContent();
    else lastContentSnapshot = null;
  }

  function currentStartWidth(previousExpanded: boolean): number {
    if (button.style.width !== '') {
      const inflight = button.getBoundingClientRect().width;
      if (inflight > 0) return inflight;
    }
    if (lastWidth > 0) return lastWidth;
    return previousExpanded ? 0 : COLLAPSED_WIDTH_PX;
  }

  function mountGhost(): HTMLElement | null {
    if (lastContentSnapshot === null) return null;
    const ghost = lastContentSnapshot.node.cloneNode(true);
    if (!(ghost instanceof HTMLElement)) return null;
    ghost.removeAttribute('data-back-pill-content');
    ghost.setAttribute('data-back-pill-ghost', '');
    ghost.setAttribute('aria-hidden', 'true');
    // Strip test ids from decorative fading clones so selectors only ever match live nodes.
    for (const node of ghost.querySelectorAll('[data-testid]')) {
      node.removeAttribute('data-testid');
    }
    Object.assign(ghost.style, {
      position: 'absolute',
      insetInlineStart: `${CONTENT_LEFT_PX}px`,
      top: '50%',
      pointerEvents: 'none',
      overflow: 'hidden',
      ...(lastContentSnapshot.width > 0 ? { width: `${lastContentSnapshot.width}px` } : {}),
    });
    button.append(ghost);
    return ghost;
  }

  function addSurfaceCrossfade(
    tl: gsap.core.Timeline,
    previousBare: boolean,
    nextBare: boolean,
  ): void {
    clearSurfaceProps();
    if (previousBare === nextBare) return;
    if (nextBare) {
      // Entering the desktop top plate: hold a non-blurring stage fill and fade it out as the
      // top plate fades in behind it, avoiding both a bare-text flash and double-blurring.
      const backdrop = parts.backdrop?.() ?? null;
      if (backdrop === null) return;
      gsap.set(backdrop, { opacity: 1 });
      tl.to(
        backdrop,
        {
          opacity: 0,
          duration: READER_BACK_PILL_TIMING.surfaceFadeOut,
          ease: EASING.softEntrance,
          clearProps: 'opacity',
        },
        0,
      );
      return;
    }
    // Leaving the desktop top plate: fade the floating glass layers in as the plate fades out so
    // the glass hairline and plate fill never pop sharply over the outgoing top plate.
    const layers = parts.surfaceLayers?.() ?? [];
    if (layers.length === 0) return;
    gsap.set(layers, { opacity: 0 });
    tl.to(
      layers,
      {
        opacity: 1,
        duration: READER_BACK_PILL_TIMING.surfaceFadeIn,
        ease: EASING.standardOut,
        clearProps: 'opacity',
      },
      0,
    );
  }

  function animateExpand(fromWidth: number, previousBare: boolean, nextBare: boolean): void {
    gsap.set(button, { width: 'auto' });
    const targetWidth = button.getBoundingClientRect().width;
    lastWidth = targetWidth;
    const content = parts.content();
    snapshotContent();

    const tl = gsap.timeline({
      onComplete: () => {
        if (timeline === tl) timeline = null;
      },
    });
    addSurfaceCrossfade(tl, previousBare, nextBare);
    if (targetWidth > fromWidth + 0.5) {
      // Set the starting width synchronously before paint so frame 0 never flashes `width: auto`.
      gsap.set(button, { width: fromWidth });
      tl.to(
        button,
        {
          width: targetWidth,
          duration: READER_BACK_PILL_TIMING.expand,
          ease: EASING.emphasizedOut,
          clearProps: 'width',
        },
        0,
      );
    } else {
      gsap.set(button, { clearProps: 'width' });
    }
    if (content !== null) {
      gsap.set(content, { opacity: 0, x: slideStartX() });
      tl.to(
        content,
        {
          opacity: 1,
          x: 0,
          duration: READER_BACK_PILL_TIMING.expand,
          ease: EASING.emphasizedOut,
          clearProps: 'opacity,transform',
        },
        0.04,
      );
    }
    timeline = tl;
  }

  function animateCollapse(fromWidth: number, previousBare: boolean, nextBare: boolean): void {
    gsap.set(button, { clearProps: 'width' });
    const measuredTarget = button.getBoundingClientRect().width;
    const targetWidth = measuredTarget > 0 ? measuredTarget : COLLAPSED_WIDTH_PX;
    lastWidth = targetWidth;
    const containerWidth = availableContainerWidth();
    const clampedFrom =
      containerWidth > targetWidth ? Math.min(fromWidth, containerWidth) : fromWidth;

    const ghost = mountGhost();
    lastContentSnapshot = null;

    const tl = gsap.timeline({
      onComplete: () => {
        ghost?.remove();
        if (timeline === tl) timeline = null;
      },
    });
    addSurfaceCrossfade(tl, previousBare, nextBare);
    if (clampedFrom > targetWidth + 0.5) {
      // Hold the previous expanded width synchronously before paint so collapse starts smoothly.
      gsap.set(button, { width: clampedFrom });
      tl.to(
        button,
        {
          width: targetWidth,
          duration: READER_BACK_PILL_TIMING.collapse,
          ease: EASING.standardOut,
          clearProps: 'width',
        },
        0,
      );
    }
    if (ghost !== null) {
      gsap.set(ghost, { opacity: 1, x: 0, yPercent: -50 });
      tl.to(
        ghost,
        {
          opacity: 0,
          x: slideStartX(),
          yPercent: -50,
          duration: READER_BACK_PILL_TIMING.contentFadeOut,
          ease: EASING.standardOut,
          onComplete: () => ghost.remove(),
        },
        0,
      );
    }
    timeline = tl;
  }

  function animateWidthUpdate(fromWidth: number, previousBare: boolean, nextBare: boolean): void {
    gsap.set(button, { width: 'auto' });
    const targetWidth = button.getBoundingClientRect().width;
    lastWidth = targetWidth;
    snapshotContent();

    const widthChanged =
      fromWidth > 0 && targetWidth > 0 && Math.abs(targetWidth - fromWidth) >= 0.5;
    if (!widthChanged && previousBare === nextBare) {
      gsap.set(button, { clearProps: 'width' });
      return;
    }
    const tl = gsap.timeline({
      onComplete: () => {
        if (timeline === tl) timeline = null;
      },
    });
    addSurfaceCrossfade(tl, previousBare, nextBare);
    if (widthChanged) {
      gsap.set(button, { width: fromWidth });
      tl.to(
        button,
        {
          width: targetWidth,
          duration: READER_BACK_PILL_TIMING.expand,
          ease: EASING.emphasizedOut,
          clearProps: 'width',
        },
        0,
      );
    } else {
      gsap.set(button, { clearProps: 'width' });
    }
    timeline = tl;
  }

  return {
    to(frame, { reducedMotion }) {
      const previous = last;
      last = frame;
      if (reducedMotion || previous === null) {
        rest(frame);
        return;
      }
      const previousBare = previous.bare ?? false;
      const nextBare = frame.bare ?? false;
      if (
        previous.expanded === frame.expanded &&
        previous.contentKey === frame.contentKey &&
        previousBare === nextBare
      ) {
        if (frame.expanded) snapshotContent();
        return;
      }
      const fromWidth = currentStartWidth(previous.expanded);
      killActive();
      if (!previous.expanded && frame.expanded) {
        animateExpand(fromWidth, previousBare, nextBare);
      } else if (previous.expanded && !frame.expanded) {
        animateCollapse(fromWidth, previousBare, nextBare);
      } else if (frame.expanded) {
        animateWidthUpdate(fromWidth, previousBare, nextBare);
      } else if (previousBare !== nextBare) {
        const tl = gsap.timeline({
          onComplete: () => {
            if (timeline === tl) timeline = null;
          },
        });
        addSurfaceCrossfade(tl, previousBare, nextBare);
        timeline = tl;
      }
    },

    dispose() {
      killActive();
      gsap.set(button, { clearProps: 'width' });
      const content = parts.content();
      if (content !== null) {
        gsap.set(content, { clearProps: 'opacity,transform' });
      }
      clearSurfaceProps();
      last = null;
      lastWidth = 0;
      lastContentSnapshot = null;
    },
  };
}
