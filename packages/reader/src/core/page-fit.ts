import type { ResolvedFitMode } from './resolve-reader-settings.js';
import type { ReaderOverlayInsets, ReaderViewport } from './types.js';

/**
 * The room the reader chrome claims from the paged view and from the tap zones
 * (DESIGN.md §6.1). It is the same whether or not the chrome shows: a centre
 * tap toggles the chrome, and it must never resize the page under the finger.
 */
export const READER_CHROME_INSETS: ReaderOverlayInsets = { top: 96, right: 0, bottom: 48, left: 0 };

/**
 * The phone class (< `md`, DESIGN.md §7.6). The thumb deck overlays the page while
 * a tap can hide it, so this band stays the same whether or not it shows. A deck
 * that never hides reserves its real height instead (`pinnedDeckHeight`).
 */
export const READER_PHONE_CHROME_INSETS: ReaderOverlayInsets = {
  top: 64,
  right: 0,
  bottom: 112,
  left: 0,
};

/** The thumb deck's height at the default text size and no safe inset, until it is measured. */
export const READER_PHONE_DECK_HEIGHT_PX = 196;

/** The chrome's `md` split: below this width the phone bottom chrome applies. */
const READER_PHONE_MAX_WIDTH_PX = 768;

/** Whether a viewport width gets the phone bottom chrome (DESIGN.md §7.6). */
export function isPhoneViewportWidth(viewportWidth: number): boolean {
  return viewportWidth < READER_PHONE_MAX_WIDTH_PX;
}

/**
 * The overlay insets for a viewport width; the boundary is the chrome's `md` split.
 * `pinnedDeckHeight` is the phone deck's height when it is always visible.
 */
export function resolveReaderChromeInsets(
  viewportWidth: number,
  pinnedDeckHeight?: number,
): ReaderOverlayInsets {
  if (!isPhoneViewportWidth(viewportWidth)) return READER_CHROME_INSETS;
  return pinnedDeckHeight === undefined
    ? READER_PHONE_CHROME_INSETS
    : { ...READER_PHONE_CHROME_INSETS, bottom: pinnedDeckHeight };
}

/**
 * The paged view's fit input for a surface. Loaded pages and the placeholder
 * shown before they arrive both size from it, so the two boxes are one.
 */
export function resolvePagedFitInput(input: {
  readonly viewport: Pick<ReaderViewport, 'width' | 'height'>;
  readonly fitMode: ResolvedFitMode;
  readonly pageCount: number;
  readonly naturalSize?: { readonly width: number; readonly height: number } | undefined;
  /** The chrome band for this viewport; the `md` geometry when absent. */
  readonly insets?: ReaderOverlayInsets;
}): PageFitInput {
  const insets = input.insets ?? READER_CHROME_INSETS;
  return {
    fitMode: input.fitMode,
    availableWidth: input.viewport.width - insets.left - insets.right,
    availableHeight: input.viewport.height - insets.top - insets.bottom,
    pageCount: input.pageCount,
    naturalSize: input.naturalSize,
  };
}

export interface PageFitInput {
  readonly fitMode: ResolvedFitMode;
  /** Area the paged view may use, in CSS pixels (viewport minus chrome insets). */
  readonly availableWidth: number;
  readonly availableHeight: number;
  /** Pages rendered side by side (a spread); each gets a share of the width. */
  readonly pageCount: number;
  /** Intrinsic page size (CSS pixels) when the source reports it. */
  readonly naturalSize?: { readonly width: number; readonly height: number } | undefined;
}

/** The strip's per-page box and the object-fit that fills it. */
export interface StripPageFit {
  readonly box: {
    readonly width: number;
    readonly height: number;
  };
  readonly objectFit: 'contain' | 'cover' | 'none';
}

export interface StripFitInput {
  readonly fitMode: ResolvedFitMode;
  /** The rendered strip column width, in CSS pixels. */
  readonly stripWidth: number;
  /** The strip viewport height, in CSS pixels; the height-limited modes use it. */
  readonly viewportHeight: number;
  /** Width / height of the page (or the best known fallback). */
  readonly aspectRatio: number;
  /** Intrinsic page size when the source reports it; Original size uses it. */
  readonly naturalSize?: { readonly width: number; readonly height: number } | undefined;
}

/**
 * The strip's documented fit semantics. Auto resolves to `width` before this
 * runs (spec R6), so an explicit choice always changes the row geometry:
 * width spans the column, height spans the viewport, contain fits both,
 * cover fills both and crops, and original keeps the natural size. A page
 * narrower than the column stays centred.
 */
export function resolveStripPageFit(input: StripFitInput): StripPageFit {
  const stripWidth = Math.max(0, input.stripWidth);
  const viewportHeight = Math.max(0, input.viewportHeight);
  const aspectRatio = normalizeAspectRatio(input.aspectRatio);
  const natural = normalizeNaturalSize(input.naturalSize);

  switch (input.fitMode) {
    case 'height':
      return {
        box: { width: viewportHeight * aspectRatio, height: viewportHeight },
        objectFit: 'contain',
      };
    case 'contain': {
      const width = Math.min(stripWidth, viewportHeight * aspectRatio);
      return { box: { width, height: width / aspectRatio }, objectFit: 'contain' };
    }
    case 'cover':
      return {
        box: { width: stripWidth, height: viewportHeight },
        objectFit: 'cover',
      };
    case 'original': {
      const width = natural?.width ?? stripWidth;
      const height = natural?.height ?? width / aspectRatio;
      return { box: { width, height }, objectFit: 'none' };
    }
    case 'width':
    default:
      return {
        box: { width: stripWidth, height: stripWidth / aspectRatio },
        objectFit: 'contain',
      };
  }
}

function normalizeAspectRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return DEFAULT_ASPECT_RATIO;
  return ratio;
}

export interface PageFit {
  /** Inline box for one page wrapper, in CSS pixels. */
  readonly box: {
    readonly width: number;
    readonly height: number;
  };
  /** How the image scales inside the box. */
  readonly objectFit: 'contain' | 'cover' | 'none';
}

/** Portrait fallback for pages whose intrinsic size the provider did not report. */
const DEFAULT_ASPECT_RATIO = 2 / 3;

/**
 * Maps a fit mode to the page box in the paged view. The box is what the
 * settings control claims to change, so each mode yields a distinct size:
 * width/height stretch one axis and let the page ratio drive the other, contain
 * fits inside the area, cover fills it, and original stops at the natural size.
 */
export function resolvePageFit(input: PageFitInput): PageFit {
  const pages = Math.max(1, input.pageCount);
  const availableWidth = Math.max(0, input.availableWidth) / pages;
  const availableHeight = Math.max(0, input.availableHeight);
  const natural = normalizeNaturalSize(input.naturalSize);
  const aspectRatio = natural !== undefined ? natural.width / natural.height : DEFAULT_ASPECT_RATIO;

  switch (input.fitMode) {
    case 'height':
      return {
        box: { width: availableHeight * aspectRatio, height: availableHeight },
        objectFit: 'contain',
      };
    case 'contain': {
      const width = Math.min(availableWidth, availableHeight * aspectRatio);
      return { box: { width, height: width / aspectRatio }, objectFit: 'contain' };
    }
    case 'cover':
      return { box: { width: availableWidth, height: availableHeight }, objectFit: 'cover' };
    case 'original': {
      const naturalWidth = natural?.width ?? availableWidth;
      const naturalHeight = natural?.height ?? naturalWidth / aspectRatio;
      return {
        box: { width: naturalWidth, height: naturalHeight },
        objectFit: 'none',
      };
    }
    case 'width':
    default:
      return {
        box: { width: availableWidth, height: availableWidth / aspectRatio },
        objectFit: 'contain',
      };
  }
}

function normalizeNaturalSize(
  size: { readonly width: number; readonly height: number } | undefined,
): { readonly width: number; readonly height: number } | undefined {
  if (size === undefined) return undefined;
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height)) return undefined;
  if (size.width <= 0 || size.height <= 0) return undefined;
  return size;
}
