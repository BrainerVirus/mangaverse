// Class vocabularies shared by several DS controls, kept beside them the way `button-variants.ts`
// is, so one control cannot drift from another that must match it (proposal N12: "the input
// matches Input; the popup matches SelectContent").
import { cn } from '@design-system/lib/cn.js';

/**
 * The text field box (DESIGN.md §7.4): 40px on a fine pointer and at least 44px on a coarse one,
 * the theme's edge on the raised surface, the shared focus ring. The radius is the caller's
 * (`rounded-control`, or `rounded-badge` for the pill search field).
 */
export const INPUT_FIELD =
  'flex h-10 w-full edge bg-surface px-3 py-2 text-sm pointer-coarse:min-h-11 ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Popup presence (proposal m6, DESIGN.md §5), as on the Menu: a fade plus a scale from .96 about
 * the engine's `--transform-origin`, `quick` in with `settle`, `micro` out with `decisive`. The exit
 * holds its last frame until the engine hides the popup (the #542 lesson). The duration tokens
 * resolve to 0ms under reduced motion (OS or in-app) and `motion-reduce` drops the keyframes, so the
 * popup then appears and leaves at once.
 */
export const POPUP_PRESENCE = cn(
  'origin-(--transform-origin)',
  'data-open:animate-in data-open:fade-in-0 data-open:zoom-in-96 data-open:duration-quick data-open:ease-settle',
  'data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1',
  'data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-96 data-closed:duration-micro data-closed:ease-decisive data-closed:fill-mode-forwards',
  'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
);
