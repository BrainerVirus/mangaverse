import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@design-system/lib/cn.js';
import { GlassPanel } from '../glass-panel.js';
import { OverlayTexture } from './dialog.js';
import { buttonSizes, buttonVariants } from './button-variants.js';
import {
  Dialog as UiSdkDialog,
  DialogBackdrop as UiSdkDialogBackdrop,
  DialogClose as UiSdkDialogClose,
  DialogContent as UiSdkDialogContent,
  DialogDescription as UiSdkDialogDescription,
  DialogTitle as UiSdkDialogTitle,
} from '@ui-sdk/react/dialog';

/**
 * The behavior layer of the Sheet family, on UI SDK's dialog entry. The
 * engine is the stable SDK Dialog, not the SDK Drawer: the Drawer owns the panel's position and `translate`, adds swipe-to-dismiss and
 * snap points, and would fight the reader sheet's GSAP transform tween and the
 * side classes the public `SheetContent` keeps. A side sheet here is a modal
 * dialog pinned to an edge: focus trap, Escape, outside press, scroll lock and
 * focus return come from the Dialog; position and motion stay in classes.
 */

interface BehaviorSheetProps {
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /**
   * Runs once opening or closing has finished, after the slide and the
   * backdrop fade (at once under reduced motion). Work that must not overlap
   * the exit, such as routing away, belongs here.
   */
  readonly onOpenChangeComplete?: ((open: boolean) => void) | undefined;
  /** `true` (the default) locks scroll and makes the page inert. */
  readonly modal?: boolean | undefined;
  readonly children?: React.ReactNode;
}

function BehaviorSheet({
  open,
  defaultOpen,
  onOpenChange,
  onOpenChangeComplete,
  modal,
  children,
}: BehaviorSheetProps) {
  return (
    <UiSdkDialog
      {...(open !== undefined ? { open } : {})}
      {...(defaultOpen !== undefined ? { defaultOpen } : {})}
      {...(modal !== undefined ? { modal } : {})}
      {...(onOpenChange !== undefined ? { onOpenChange: (next) => onOpenChange(next) } : {})}
      {...(onOpenChangeComplete !== undefined
        ? { onOpenChangeComplete: (next: boolean) => onOpenChangeComplete(next) }
        : {})}
    >
      {children}
    </UiSdkDialog>
  );
}

interface BehaviorSheetBackdropProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'children'
> {
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** The dim behind the sheet; it joins the top layer below the popup. */
function BehaviorSheetBackdrop({ id, className, style, ...props }: BehaviorSheetBackdropProps) {
  return (
    <UiSdkDialogBackdrop
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    />
  );
}

/** Radix's close-focus event: `preventDefault` keeps focus where it is. */
interface BehaviorSheetCloseAutoFocusEvent {
  preventDefault: () => void;
}

interface BehaviorSheetPopupProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Radix's close-focus hook. Unhandled, focus returns to the opener. */
  readonly onCloseAutoFocus?: ((event: BehaviorSheetCloseAutoFocusEvent) => void) | undefined;
  /**
   * Radix's Escape hook. It runs for an Escape that reaches the sheet itself,
   * before the sheet closes; `preventDefault` keeps it open, as in Radix. An
   * Escape a nested layer (a select inside) takes never reaches it.
   */
  readonly onEscapeKeyDown?: ((event: KeyboardEvent) => void) | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/**
 * Where focus goes as the sheet closes (or unmounts open), with Radix's
 * `onCloseAutoFocus` contract. `undefined` lets the SDK return focus to the
 * opener.
 */
function closeFocusTarget(
  popupId: string,
  onCloseAutoFocus: (event: BehaviorSheetCloseAutoFocusEvent) => void,
): HTMLElement | undefined {
  const close = { prevented: false };
  onCloseAutoFocus({
    preventDefault: () => {
      close.prevented = true;
    },
  });
  if (!close.prevented) return undefined;
  const popup = document.querySelector(`[data-sheet-popup="${CSS.escape(popupId)}"]`);
  const active = document.activeElement;
  // The handler moved focus out of the sheet: keep it there.
  if (active instanceof HTMLElement && popup?.contains(active) !== true) return active;
  // It left focus inside the closing sheet. Radix leaves it there and the
  // unmount drops it to the body. The SDK only accepts a target outside the
  // sheet that takes focus, and the trap holds focus until then, so hand it the
  // body, focusable for this one move.
  const { body } = document;
  if (body.hasAttribute('tabindex')) return body;
  body.setAttribute('tabindex', '-1');
  queueMicrotask(() => body.removeAttribute('tabindex'));
  return body;
}

/** The sheet panel: the modal dialog, in the top layer above its backdrop. */
function BehaviorSheetPopup({
  onCloseAutoFocus,
  onEscapeKeyDown,
  onKeyDown,
  className,
  style,
  ref,
  children,
  ...props
}: BehaviorSheetPopupProps) {
  const popupId = React.useId();
  // The SDK reads this as the close begins (or as an open sheet unmounts).
  const finalFocus = onCloseAutoFocus
    ? () => closeFocusTarget(popupId, onCloseAutoFocus)
    : undefined;

  return (
    <UiSdkDialogContent
      {...props}
      data-sheet-popup={popupId}
      {...(ref !== undefined ? { ref } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
      {...(finalFocus !== undefined ? { finalFocus } : {})}
      onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
        // React sees the key before the SDK's document listener, which skips an
        // Escape the handler prevented. A nested layer's popup renders outside
        // this element, so its Escape is not the sheet's.
        if (
          event.key === 'Escape' &&
          event.target instanceof Node &&
          event.currentTarget.contains(event.target)
        ) {
          onEscapeKeyDown?.(event.nativeEvent);
        }
        onKeyDown?.(event);
      }}
    >
      {children}
    </UiSdkDialogContent>
  );
}

interface BehaviorSheetCloseProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'value' | 'type'
> {
  readonly ref?: React.Ref<HTMLButtonElement> | undefined;
}

/** A button that closes the sheet. */
function BehaviorSheetClose({ id, className, style, ...props }: BehaviorSheetCloseProps) {
  return (
    <UiSdkDialogClose
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    />
  );
}

interface BehaviorSheetTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  readonly ref?: React.Ref<HTMLHeadingElement> | undefined;
}

/** Names the sheet. Renders an `h2`. */
function BehaviorSheetTitle({ id, className, style, ...props }: BehaviorSheetTitleProps) {
  return (
    <UiSdkDialogTitle
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    />
  );
}

interface BehaviorSheetDescriptionProps extends React.HTMLAttributes<HTMLParagraphElement> {
  readonly ref?: React.Ref<HTMLParagraphElement> | undefined;
}

/** Describes the sheet while it is rendered. Renders a `p`. */
function BehaviorSheetDescription({
  id,
  className,
  style,
  ...props
}: BehaviorSheetDescriptionProps) {
  return (
    <UiSdkDialogDescription
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    />
  );
}

/**
 * shadcn-style sheet on the UI SDK Dialog (see the behavior layer above for
 * why not the Drawer): focus trap, Escape, outside press, scroll lock and focus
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

/** §7.6 — the reader side sheet is inset with a full glass radius; the phone bottom sheet is
 * top-rounded. */
const readerGlassRadii = {
  top: 'rounded-b-glass rounded-t-none',
  bottom: 'rounded-t-glass rounded-b-none',
  left: 'rounded-r-glass rounded-l-none',
  right: 'rounded-glass',
} as const;

/**
 * §7.6 — the reader sheet is stage tier, not app theme: a 1px stage hairline on every side in
 * every theme, never the theme's `edge` (3px ink, a coloured rim, ...). The phone bottom sheet
 * and the side sheet share it.
 */
const readerEdge = 'border border-stage-foreground/10';

/**
 * §2.6 — the theme's edge on the sides that face the page; the sides flush with the window
 * edge carry none. It replaces the glass hairline as the panel's boundary.
 */
const sideEdges = {
  top: 'edge border-t-0',
  bottom: 'edge border-b-0',
  left: 'edge border-b-0 border-l-0',
  right: 'edge border-r-0 border-b-0',
} as const;

interface SheetContentProps extends Omit<
  BehaviorSheetPopupProps,
  'ref' | 'onCloseAutoFocus' | 'onEscapeKeyDown'
> {
  side?: keyof typeof sideClasses;
  /**
   * `glass` is the GSAP-driven path the reader settings sheet uses. `reader`
   * is the same path on the dark stage tier (§7.6): stage glass, never the
   * app theme or its texture.
   */
  surface?: 'default' | 'glass' | 'reader';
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
  /** The close button's accessible name; "Close" by default. */
  closeLabel?: string;
  /**
   * `scroll` (default) scrolls the whole panel as before. `fixed` keeps a sticky
   * header/footer in view while `SheetBody` scrolls between them (reader settings).
   */
  layout?: 'scroll' | 'fixed';
}

/** Whether the sheet panel paints the reader stage tier (§7.6). */
const SheetReaderContext = React.createContext(false);

const SheetContent = React.forwardRef<HTMLDivElement, SheetContentProps>(
  // react-doctor-disable-next-line react-doctor/no-high-complexity-react-function -- one sheet panel supports scroll/fixed layout, stage/glass/default surfaces and the close button; the branch count is presentational, not logic to split.
  (
    {
      className,
      children,
      side = 'right',
      surface = 'default',
      onCloseAutoFocus,
      onEscapeKeyDown,
      closeLabel = 'Close',
      layout = 'scroll',
      ...props
    },
    ref,
  ) => {
    const fixed = layout === 'fixed';
    return (
      <>
        <SheetOverlay />
        <BehaviorSheetPopup
          ref={ref}
          data-sheet-layout={layout}
          className={cn(
            'fixed z-50 flex flex-col bg-transparent p-0 shadow-none',
            fixed ? 'max-h-svh overflow-hidden' : 'overflow-y-auto',
            'data-open:animate-in data-closed:animate-out',
            'data-open:duration-300 data-closed:duration-200 data-closed:fill-mode-forwards',
            'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
            sideClasses[side],
            surface !== 'default' &&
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
          {surface !== 'default' ? (
            <GlassPanel
              level={surface === 'reader' ? 'stage' : 'thick'}
              {...(surface === 'reader' ? { tone: 'reader' as const } : {})}
              padding="md"
              edge={false}
              className={cn(
                'w-full shrink-0',
                fixed ? 'flex min-h-0 flex-1 flex-col' : 'min-h-full',
                surface === 'reader' ? readerEdge : sideEdges[side],
                surface === 'reader' ? readerGlassRadii[side] : 'rounded-none',
                surface === 'reader' && 'text-stage-foreground',
              )}
            >
              <SheetReaderContext value={surface === 'reader'}>{children}</SheetReaderContext>
              <div aria-hidden="true" className="safe-area-bottom" />
            </GlassPanel>
          ) : (
            <GlassPanel
              level="thick"
              padding="md"
              edge={false}
              className={cn(
                'flex w-full shrink-0 flex-col gap-4',
                fixed ? 'min-h-0 flex-1' : 'min-h-full',
                sideGlassRadii[side],
                sideEdges[side],
              )}
            >
              <OverlayTexture />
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
                surface === 'reader' &&
                  'text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground',
              )}
              aria-label={closeLabel}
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

interface SheetHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Keeps the header pinned at the top while the sheet scrolls. */
  sticky?: boolean;
}

const SheetHeader = React.forwardRef<HTMLDivElement, SheetHeaderProps>(
  ({ className, sticky = false, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="sheet-header"
      className={cn(
        'flex shrink-0 flex-col gap-1.5 pr-14',
        sticky && 'sticky top-0 z-10 bg-glass-thick',
        className,
      )}
      {...props}
    />
  ),
);
SheetHeader.displayName = 'SheetHeader';

/**
 * The explicit scrolling body slot: takes the height the sticky header and footer leave
 * and scrolls on its own inside a `SheetContent layout="fixed"`.
 */
const SheetBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="sheet-body"
      className={cn(
        'min-h-0 flex-1 overflow-y-auto overscroll-contain px-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      {...props}
    />
  ),
);
SheetBody.displayName = 'SheetBody';

interface SheetFooterProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Keeps the footer pinned at the bottom while the sheet scrolls. */
  sticky?: boolean;
}

/** The sheet actions: stacks with the primary action on top on phones, inline from `sm`. */
const SheetFooter = React.forwardRef<HTMLDivElement, SheetFooterProps>(
  ({ className, sticky = false, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="sheet-footer"
      className={cn(
        'flex shrink-0 flex-col-reverse gap-2 *:min-w-0 sm:flex-row sm:flex-wrap sm:justify-end',
        sticky && 'sticky bottom-0 z-10 bg-glass-thick pt-2',
        className,
      )}
      {...props}
    />
  ),
);
SheetFooter.displayName = 'SheetFooter';

const SheetTitle = React.forwardRef<HTMLHeadingElement, Omit<BehaviorSheetTitleProps, 'ref'>>(
  ({ className, ...props }, ref) => {
    const reader = React.use(SheetReaderContext);
    return (
      <BehaviorSheetTitle
        ref={ref}
        className={cn(reader ? 'type-stage-title' : 'type-title', className)}
        {...props}
      />
    );
  },
);
SheetTitle.displayName = 'SheetTitle';

const SheetDescription = React.forwardRef<
  HTMLParagraphElement,
  Omit<BehaviorSheetDescriptionProps, 'ref'>
>(({ className, ...props }, ref) => {
  const reader = React.use(SheetReaderContext);
  return (
    <BehaviorSheetDescription
      ref={ref}
      className={cn(
        'type-body',
        reader ? 'text-stage-muted-foreground' : 'text-glass-muted-foreground',
        className,
      )}
      {...props}
    />
  );
});
SheetDescription.displayName = 'SheetDescription';

export { Sheet, SheetContent, SheetHeader, SheetBody, SheetFooter, SheetTitle, SheetDescription };
