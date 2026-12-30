// Class vocabularies shared by several DS controls, kept beside them the way `button-variants.ts`
// is, so one control cannot drift from another that must match it (proposal N12: "the input
// matches Input; the popup matches SelectContent").
import { cn } from '@design-system/lib/cn.js';

/**
 * The text field box (DESIGN.md §7.4): 40px on a fine pointer and at least 44px on a coarse one,
 * the theme's edge on the raised surface, a focus ring that thickens that edge (no gap: an edge,
 * a gap and a ring read as three outlines), and 16px text (`text-base`) on
 * mobile viewports and coarse pointers (`14px` on `md:pointer-fine`) so iOS Safari never
 * auto-zooms on focus. The radius is the caller's (`rounded-control`, or `rounded-badge` for the
 * pill search field).
 */
export const INPUT_FIELD =
  'flex h-10 w-full edge bg-surface px-3 py-2 text-base md:pointer-fine:text-sm pointer-coarse:min-h-11 file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Popup presence (owner control-performance contract, DESIGN.md §5/§7.4): a fade plus a
 * small 4px translate from the trigger's side, ~120ms in with `settle` and ~80ms out with
 * `decisive` (no zoom, blur, filter, shadow or size animation). The exit holds its last frame
 * until the engine hides the popup (the #542 lesson). The duration tokens resolve to 0ms under
 * reduced motion (OS or in-app) and `motion-reduce` drops the keyframes, so the popup then
 * appears and leaves at once.
 */
export const POPUP_PRESENCE = cn(
  'origin-(--transform-origin)',
  'data-open:animate-in data-open:fade-in-0 data-open:duration-popup-in data-open:ease-settle',
  // Side-aware entry direction: a popup below the trigger comes from above (near the trigger),
  // one above comes from below, and side popups slide in from the trigger's edge.
  'data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1',
  'data-closed:animate-out data-closed:fade-out-0 data-closed:duration-popup-out data-closed:ease-decisive data-closed:fill-mode-forwards',
  'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
);

/**
 * A 52px row of a bottom sheet: a 20px icon, 12px of air, then plain text. Rows that follow each
 * other sit in a `divide-y divide-border` list.
 */
export const sheetRowClass =
  'flex min-h-13 w-full min-w-0 items-center gap-3 rounded-control px-1 py-2 text-start type-body text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&>svg]:size-5 [&>svg]:shrink-0';
