import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@design-system/lib/cn.js';
import { GlassPanel } from '../glass-panel.js';
import { buttonSizes, buttonVariants } from './button-variants.js';
import {
  BehaviorSheet,
  BehaviorSheetBackdrop,
  BehaviorSheetClose,
  BehaviorSheetDescription,
  BehaviorSheetPopup,
  BehaviorSheetTitle,
  type BehaviorSheetBackdropProps,
  type BehaviorSheetDescriptionProps,
  type BehaviorSheetPopupProps,
  type BehaviorSheetProps,
  type BehaviorSheetTitleProps,
} from '../../behaviors/sheet.js';

/**
 * shadcn-style sheet on the UI SDK Dialog (see `behaviors/sheet.tsx` for why
 * not the Drawer): focus trap, Escape, outside press, scroll lock and focus
 * return come from the engine, and open/close are animated (slide from the side
 * with a fading overlay) through tw-animate-css classes. Popup and backdrop sit
 * in the browser's top layer, so `z-50` only orders them against the page when
 * the top layer is unavailable. Reduced motion drops the animations: the sheet
 * opens and closes at once.
 */
function Sheet(props: BehaviorSheetProps) {
  return <BehaviorSheet {...props} />;
}

const SheetOverlay = React.forwardRef<HTMLDivElement, Omit<BehaviorSheetBackdropProps, 'ref'>>(
  ({ className, ...props }, ref) => (
    <BehaviorSheetBackdrop
      ref={ref}
      className={cn(
        'fixed inset-0 z-50 glass-scrim',
        'data-open:animate-in data-open:fade-in-0',
        // tw-animate's `animate-out` keeps `fill-mode: none`: an exit that ends before
        // the engine unmounts the part repaints it at rest, the scrim at full dim and
        // the panel at its open edge, which read as the sheet reopening for a frame
        // before it vanished. Both exits hold their last keyframe, and the scrim
        // fades exactly as long as the panel slides.
        'data-closed:animate-out data-closed:fade-out-0 data-closed:duration-200 data-closed:fill-mode-forwards',
        'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
        className,
      )}
      {...props}
    />
  ),
);
SheetOverlay.displayName = 'SheetOverlay';

/**
 * Top and side sheets start below the desktop title bar (`below-title-bar`, 0 on the web and in
 * fullscreen), so they never paint over the window's drag strip and controls.
 */
const sideClasses = {
  top: 'below-title-bar inset-x-0 h-auto max-h-svh data-open:slide-in-from-top data-closed:slide-out-to-top',
  bottom:
    'inset-x-0 bottom-0 h-auto max-h-svh data-open:slide-in-from-bottom data-closed:slide-out-to-bottom',
  left: 'below-title-bar bottom-0 left-0 w-3/4 max-w-sm data-open:slide-in-from-left data-closed:slide-out-to-left',
  right:
    'below-title-bar right-0 bottom-0 w-3/4 max-w-sm data-open:slide-in-from-right data-closed:slide-out-to-right',
} as const;

const sideGlassRadii = {
  top: 'rounded-b-glass rounded-t-none',
  bottom: 'rounded-t-glass rounded-b-none',
  left: 'rounded-r-glass rounded-l-none',
  right: 'rounded-l-glass rounded-r-none',
} as const;

interface SheetContentProps extends Omit<
  BehaviorSheetPopupProps,
  'ref' | 'onCloseAutoFocus' | 'onEscapeKeyDown'
> {
  side?: keyof typeof sideClasses;
  surface?: 'default' | 'glass';
  /**
   * Radix's close-focus hook, kept for the public API: `preventDefault` means
   * "leave focus where it is" (or where the handler put it); otherwise focus
   * returns to the element that opened the sheet.
   */
  onCloseAutoFocus?: (event: { preventDefault: () => void }) => void;
  /**
   * Radix's Escape hook, kept for the public API. It runs before the sheet
   * closes, and only for an Escape the sheet itself takes (not one a nested
   * select or popover consumes); `preventDefault` keeps the sheet open.
   */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
}

const SheetContent = React.forwardRef<HTMLDivElement, SheetContentProps>(
  (
    {
      className,
      children,
      side = 'right',
      surface = 'default',
      onCloseAutoFocus,
      onEscapeKeyDown,
      ...props
    },
    ref,
  ) => {
    return (
      <>
        <SheetOverlay />
        <BehaviorSheetPopup
          ref={ref}
          className={cn(
            'fixed z-50 flex flex-col overflow-y-auto bg-transparent p-0 shadow-none',
            'data-open:animate-in data-closed:animate-out',
            'data-open:duration-300 data-closed:duration-200 data-closed:fill-mode-forwards',
            'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
            sideClasses[side],
            surface === 'glass' &&
              // GSAP drives this path: the duration utilities above leave a
              // 300ms transition-all that would chase every tween frame.
              'border-0 bg-transparent p-0 shadow-none transition-none data-open:animate-none data-closed:animate-none',
            className,
          )}
          // The modal attribute Radix emitted, kept explicit (the reader's
          // window key listener looks for it); override it for a non-modal sheet.
          aria-modal="true"
          {...props}
          // The reader layout also listens for Escape (chrome toggle) on window:
          // the engine prevents the Escape it takes, and that listener skips a
          // prevented key. The caller's handler runs first.
          {...(onCloseAutoFocus !== undefined ? { onCloseAutoFocus } : {})}
          {...(onEscapeKeyDown !== undefined ? { onEscapeKeyDown } : {})}
        >
          {surface === 'glass' ? (
            <GlassPanel
              level="thick"
              padding="md"
              className="min-h-full w-full shrink-0 rounded-none"
            >
              {children}
              <div aria-hidden="true" className="safe-area-bottom" />
            </GlassPanel>
          ) : (
            <GlassPanel
              level="thick"
              padding="md"
              className={cn('flex min-h-full w-full shrink-0 flex-col gap-4', sideGlassRadii[side])}
            >
              {children}
              <div aria-hidden="true" className="safe-area-bottom -mt-4" />
            </GlassPanel>
          )}
          <div className="sticky top-0 z-10 order-first h-0 w-full shrink-0">
            <BehaviorSheetClose
              className={cn(
                buttonVariants.ghost,
                buttonSizes.icon,
                'absolute top-4 right-4 text-muted-foreground',
                surface === 'glass' && 'text-foreground',
              )}
              aria-label="Close"
            >
              <X />
            </BehaviorSheetClose>
          </div>
        </BehaviorSheetPopup>
      </>
    );
  },
);
SheetContent.displayName = 'SheetContent';

const SheetHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex flex-col gap-1.5', className)} {...props} />
  ),
);
SheetHeader.displayName = 'SheetHeader';

const SheetTitle = React.forwardRef<HTMLHeadingElement, Omit<BehaviorSheetTitleProps, 'ref'>>(
  ({ className, ...props }, ref) => (
    <BehaviorSheetTitle ref={ref} className={cn('type-title', className)} {...props} />
  ),
);
SheetTitle.displayName = 'SheetTitle';

const SheetDescription = React.forwardRef<
  HTMLParagraphElement,
  Omit<BehaviorSheetDescriptionProps, 'ref'>
>(({ className, ...props }, ref) => (
  <BehaviorSheetDescription
    ref={ref}
    className={cn('type-body text-muted-foreground', className)}
    {...props}
  />
));
SheetDescription.displayName = 'SheetDescription';

export { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription };
