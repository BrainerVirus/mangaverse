import * as React from 'react';
import { ChevronLeft, X } from '../../icons/index.js';
import { cn } from '@design-system/lib/cn.js';
import { useMediaQuery } from '@design-system/hooks/use-media-query.js';
import { GlassPanel } from '../glass-panel.js';
import { OverlayTexture } from './dialog.js';
import { buttonSizes, buttonVariants } from './button-variants.js';
import {
  createDialogController,
  Dialog as UiSdkDialog,
  DialogBackdrop as UiSdkDialogBackdrop,
  DialogClose as UiSdkDialogClose,
  DialogContent as UiSdkDialogContent,
  DialogDescription as UiSdkDialogDescription,
  DialogTitle as UiSdkDialogTitle,
} from '@ui-sdk/react/dialog';
import { getReducedMotionPreference } from '../../motion/utils/reduced-motion-preference.js';
import { createDrawerDrag } from '../../motion/shell/drawer-drag.js';

/**
 * The behavior layer of the Sheet family, on UI SDK's dialog entry. The
 * engine is the stable SDK Dialog, not the SDK Drawer: the Drawer owns the panel's position and `translate`, adds swipe-to-dismiss and
 * snap points, and would fight the reader sheet's GSAP transform tween and the
 * side classes the public `SheetContent` keeps. A side sheet here is a modal
 * dialog pinned to an edge: focus trap, Escape, outside press, scroll lock and
 * focus return come from the Dialog; position and motion stay in classes.
 */

/** Why the sheet wants to open or close, and a way to keep it as it is. */
export interface SheetOpenChangeDetails {
  /** `escape-key`, `back` (Android's Back), `outside-press`, `close-press`, … */
  readonly reason: string;
  /** Refuses the change: the sheet stays as it is. */
  readonly cancel: () => void;
}

interface BehaviorSheetProps {
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean, details: SheetOpenChangeDetails) => void) | undefined;
  /**
   * Runs once opening or closing has finished, after the slide and the
   * backdrop fade (at once under reduced motion). Work that must not overlap
   * the exit, such as routing away, belongs here.
   */
  readonly onOpenChangeComplete?: ((open: boolean) => void) | undefined;
  /**
   * `true` (the default) locks scroll and makes the page inert. `false` is a panel beside a page
   * that stays usable: no scrim, a press on the page leaves it open, and it takes
   * Escape only while the focus is in it.
   */
  readonly modal?: boolean | undefined;
  readonly children?: React.ReactNode;
}

/** Whether the sheet keeps the page inert, for the parts that say or show it. */
const SheetModalContext = React.createContext(true);
/** Dismisses the sheet from inside (used by interactive bottom-sheet drag). */
const SheetCloseContext = React.createContext<(() => void) | undefined>(undefined);

function BehaviorSheet({
  open,
  defaultOpen,
  onOpenChange,
  onOpenChangeComplete,
  modal = true,
  children,
}: BehaviorSheetProps) {
  const controller = React.useMemo(() => createDialogController(), []);
  const close = React.useCallback(() => controller.close(), [controller]);
  return (
    <UiSdkDialog
      controller={controller}
      {...(open !== undefined ? { open } : {})}
      {...(defaultOpen !== undefined ? { defaultOpen } : {})}
      modal={modal}
      onOpenChange={(next, details) => {
        if (!modal && !next && details.reason === 'outside-press') {
          details.cancel();
          return;
        }
        onOpenChange?.(next, { reason: details.reason, cancel: () => details.cancel() });
      }}
      {...(onOpenChangeComplete !== undefined
        ? { onOpenChangeComplete: (next: boolean) => onOpenChangeComplete(next) }
        : {})}
    >
      <SheetModalContext value={modal}>
        <SheetCloseContext value={close}>{children}</SheetCloseContext>
      </SheetModalContext>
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
  /** Where focus lands when the sheet opens; the first focusable element by default. */
  readonly initialFocus?: string | (() => HTMLElement | null | undefined) | undefined;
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
  initialFocus,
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
      {...(initialFocus !== undefined ? { initialFocus } : {})}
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
    'inset-x-0 bottom-0 h-auto data-open:slide-in-from-bottom data-closed:slide-out-to-bottom',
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

/** §7.6 — the reader side sheet is inset with a fixed 20px radius; the phone bottom sheet is
 * rounded 22px at the top. Fixed stage tokens, never the theme's `--radius-glass`. */
const readerGlassRadii = {
  top: 'rounded-b-stage-sheet rounded-t-none',
  bottom: 'rounded-t-stage-sheet-top rounded-b-none',
  left: 'rounded-r-stage-sheet rounded-l-none',
  right: 'rounded-stage-sheet',
} as const;

/**
 * §7.6 — the reader sheet is stage tier, not app theme: a 1px stage hairline on every side in
 * every theme, never the theme's `edge` (2px ink, a coloured rim, ...). The phone bottom sheet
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
  /**
   * `auto` (the default) is a panel at the right, and a bottom sheet on a phone. Name a side only
   * for a panel that keeps it at every width.
   */
  side?: keyof typeof sideClasses | 'auto';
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
  /**
   * The close button sits over artwork: it gets the solid poster disc instead of bare ink, and the
   * art takes the place of a bottom sheet's handle. `start` puts it at the other side, where a full
   * screen panel has its way back, with an arrow on a phone.
   */
  closeOnArt?: boolean | 'start';
  /** `false` leaves opening and closing to the caller's own motion instead of the CSS slide. */
  slide?: boolean;
}

/** A window as narrow as a phone's, where a side panel would leave a strip of dead page. */
const PHONE_QUERY = '(max-width: 599.98px)';

/** Whether the sheet panel paints the reader stage tier (§7.6). */
const SheetReaderContext = React.createContext(false);

/** Whether the sheet is the app's bottom sheet with its handle and 44px title row (§7.4). */
const SheetBottomContext = React.createContext(false);

/**
 * The reader sheet's close button, 44px, placed by the caller inside the header's title row (a
 * flex row, so it never floats over the title or the grab handle). Closes the sheet.
 */
function SheetClose({ label = 'Close', className }: { label?: string; className?: string }) {
  return (
    <BehaviorSheetClose
      aria-label={label}
      className={cn(
        buttonVariants.ghost,
        buttonSizes.icon,
        'size-11 shrink-0 text-stage-foreground hover:bg-stage-tile hover:text-stage-foreground focus-visible:ring-stage-foreground focus-visible:ring-offset-black/90',
        className,
      )}
    >
      <X />
    </BehaviorSheetClose>
  );
}

/**
 * Interactive drag handle for solid iOS-style bottom sheets (DESIGN.md §7.4). Attaches GSAP
 * Draggable only after the opening slide finishes so Chromium's compositor never stalls (#791).
 */
function SheetDragHandle({ overArt }: { readonly overArt: boolean }) {
  const close = React.use(SheetCloseContext);
  const modal = React.use(SheetModalContext);
  const attach = React.useCallback(
    (handle: HTMLDivElement | null) => {
      if (handle === null || !modal || close === undefined) return undefined;
      const panel = handle.closest<HTMLElement>('[data-sheet-surface="solid"]');
      if (panel === null) return undefined;
      const state: { drag: { kill(): void } | null; disposed: boolean } = {
        drag: null,
        disposed: false,
      };
      const animations = panel.parentElement?.getAnimations?.() ?? [];
      const settled =
        animations.length === 0
          ? Promise.resolve()
          : Promise.allSettled(animations.map((animation) => animation.finished));
      void settled
        .then(() =>
          state.disposed || !panel.isConnected || panel.parentElement?.hasAttribute('data-closed')
            ? null
            : createDrawerDrag(panel, handle, {
                reducedMotion: getReducedMotionPreference,
                onDismiss: close,
              }),
        )
        .then(
          (drag) => {
            if (drag === null) return;
            if (state.disposed) drag.kill();
            else state.drag = drag;
          },
          () => undefined,
        );
      return () => {
        state.disposed = true;
        state.drag?.kill();
      };
    },
    [close, modal],
  );
  return overArt ? (
    <div
      ref={attach}
      aria-hidden="true"
      data-slot="sheet-handle"
      className="absolute top-0 left-1/2 z-20 flex h-8 w-20 -translate-x-1/2 cursor-grab touch-none items-start justify-center pt-2.5 active:cursor-grabbing"
    >
      <span className="h-1 w-9 rounded-badge bg-stage-foreground/55 shadow-sm" />
    </div>
  ) : (
    <div
      ref={attach}
      aria-hidden="true"
      data-slot="sheet-handle"
      className="mx-auto -mt-2 -mb-4 flex h-5 w-20 shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
    >
      <span className="h-1 w-9 rounded-badge bg-edge/60" />
    </div>
  );
}

const SheetContent = React.forwardRef<HTMLDivElement, SheetContentProps>(
  // react-doctor-disable-next-line react-doctor/no-high-complexity-react-function -- one sheet panel supports scroll/fixed layout, stage/glass/default surfaces and the close button; the branch count is presentational, not logic to split.
  (
    {
      className,
      children,
      side: wantedSide = 'auto',
      surface = 'default',
      onCloseAutoFocus,
      onEscapeKeyDown,
      closeLabel = 'Close',
      layout = 'scroll',
      closeOnArt = false,
      slide = true,
      ...props
    },
    ref,
  ) => {
    const phone = useMediaQuery(PHONE_QUERY);
    const side = wantedSide === 'auto' ? (phone ? 'bottom' : 'right') : wantedSide;
    const fixed = layout === 'fixed';
    const bottomSheet = surface === 'default' && side === 'bottom';
    const modal = React.use(SheetModalContext);
    return (
      <>
        {/* A solid sheet needs no blur behind it; the dim alone sets the page back. */}
        {modal ? (
          <SheetOverlay {...(bottomSheet ? { className: 'glass-scrim-clear' } : {})} />
        ) : null}
        <BehaviorSheetPopup
          ref={ref}
          data-sheet-layout={layout}
          className={cn(
            'fixed z-50 flex flex-col bg-transparent p-0 shadow-none',
            fixed ? 'overflow-hidden' : 'overflow-y-auto',
            // The cap yields to a caller's own `max-h-*`, so no other `max-h-*` may sit beside it.
            bottomSheet ? 'bottom-sheet-height' : (fixed || side === 'bottom') && 'max-h-svh',
            'data-open:animate-in data-closed:animate-out',
            'data-open:duration-300 data-closed:duration-200 data-closed:fill-mode-forwards',
            'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
            sideClasses[side],
            (surface !== 'default' || !slide) &&
              // GSAP drives this path: the duration utilities above leave a
              // 300ms transition-all that would chase every tween frame.
              'border-0 bg-transparent p-0 shadow-none transition-none data-open:animate-none data-closed:animate-none',
            className,
          )}
          // The modal attribute Radix emitted, kept explicit (the reader's
          // window key listener looks for it). A sheet beside a usable page has none.
          {...(modal ? { 'aria-modal': true } : {})}
          {...props}
          // The reader layout also listens for Escape (chrome toggle) on window:
          // the engine prevents the Escape it takes, and that listener skips a
          // prevented key. The caller's handler runs first.
          {...(onCloseAutoFocus !== undefined ? { onCloseAutoFocus } : {})}
          {...(onEscapeKeyDown !== undefined ? { onEscapeKeyDown } : {})}
        >
          {surface === 'reader' ? (
            <div
              data-sheet-surface="reader"
              data-glass-tier="stage"
              data-glass-tone="reader"
              className={cn(
                'stage-sheet-fill flex w-full shrink-0 flex-col text-stage-foreground',
                fixed ? 'min-h-0 flex-1 overflow-hidden' : 'min-h-full',
                readerEdge,
                readerGlassRadii[side],
              )}
            >
              <SheetReaderContext value>{children}</SheetReaderContext>
              <div aria-hidden="true" className="safe-area-bottom" />
            </div>
          ) : surface === 'glass' ? (
            <GlassPanel
              level="thick"
              padding="md"
              edge={false}
              className={cn(
                'w-full shrink-0',
                fixed ? 'flex min-h-0 flex-1 flex-col' : 'min-h-full',
                sideEdges[side],
                'rounded-none',
              )}
            >
              <SheetReaderContext value={false}>{children}</SheetReaderContext>
              <div aria-hidden="true" className="safe-area-bottom" />
            </GlassPanel>
          ) : bottomSheet ? (
            <div
              data-sheet-surface="solid"
              className={cn(
                'relative flex w-full shrink-0 flex-col gap-4 bg-surface-raised px-4 pt-2 pb-5 text-popover-foreground',
                closeOnArt !== false && 'overflow-hidden pt-0',
                fixed ? 'min-h-0 flex-1' : 'min-h-full',
                sideGlassRadii.bottom,
              )}
            >
              <SheetDragHandle overArt={closeOnArt !== false} />
              <SheetBottomContext value={closeOnArt === false}>{children}</SheetBottomContext>
              <div aria-hidden="true" className="safe-area-bottom -mt-4" />
            </div>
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
          {surface === 'reader' ? null : (
            <div className="sticky top-0 z-30 order-first h-0 w-full shrink-0">
              <BehaviorSheetClose
                className={cn(
                  buttonVariants.ghost,
                  buttonSizes.icon,
                  'absolute top-4 right-4 text-muted-foreground',
                  surface === 'glass' && 'text-foreground',
                  // Centred on the title row under the handle.
                  bottomSheet && !closeOnArt && 'top-4.5 size-11 text-foreground [&_svg]:size-6',
                  closeOnArt !== false &&
                    'poster-disc text-stage-foreground hover:poster-disc hover:text-stage-foreground',
                  closeOnArt === true && bottomSheet && 'top-3 right-3 size-11 rounded-full',
                  closeOnArt === 'start' && 'top-3 right-auto left-3 size-11 rounded-full',
                )}
                aria-label={closeLabel}
              >
                {closeOnArt === 'start' ? <ChevronLeft className="tablet:hidden" /> : null}
                <X {...(closeOnArt === 'start' ? { className: 'max-tablet:hidden' } : {})} />
              </BehaviorSheetClose>
            </div>
          )}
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
  ({ className, sticky = false, ...props }, ref) => {
    const reader = React.use(SheetReaderContext);
    const bottomSheet = React.use(SheetBottomContext);
    return (
      <div
        ref={ref}
        data-slot="sheet-header"
        className={cn(
          'flex shrink-0 flex-col gap-1.5',
          // The reader's close button sits in the title row, so the header reserves no gutter; its
          // 20px inset and full-bleed hairline are the stage sheet's own (§7.6).
          reader ? 'gap-2 border-b border-stage-foreground/10 px-5 pt-2 pb-3' : 'pr-14',
          // The title row runs straight into the rows; a visible description brings its own air.
          bottomSheet && '-mb-4 gap-0 pr-13',
          sticky && 'sticky top-0 z-10 bg-glass-thick',
          className,
        )}
        {...props}
      />
    );
  },
);
SheetHeader.displayName = 'SheetHeader';

/**
 * The explicit scrolling body slot: takes the height the sticky header and footer leave
 * and scrolls on its own inside a `SheetContent layout="fixed"`.
 */
const SheetBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => {
    const reader = React.use(SheetReaderContext);
    const bottomSheet = React.use(SheetBottomContext);
    return (
      <div
        ref={ref}
        data-slot="sheet-body"
        className={cn(
          'min-h-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          reader ? 'px-5' : bottomSheet ? '-mx-4 px-4' : 'px-0.5',
          className,
        )}
        {...props}
      />
    );
  },
);
SheetBody.displayName = 'SheetBody';

interface SheetFooterProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Keeps the footer pinned at the bottom while the sheet scrolls. */
  sticky?: boolean;
}

/** The sheet actions: stacks with the primary action on top on phones, inline from `sm`. */
const SheetFooter = React.forwardRef<HTMLDivElement, SheetFooterProps>(
  ({ className, sticky = false, ...props }, ref) => {
    const reader = React.use(SheetReaderContext);
    return (
      <div
        ref={ref}
        data-slot="sheet-footer"
        className={cn(
          'flex shrink-0 gap-2 *:min-w-0',
          // The reader footer is one row, reset left and Done right, between full-bleed hairlines.
          reader
            ? 'items-center justify-between border-t border-stage-foreground/10 px-5 py-3'
            : 'flex-col-reverse sm:flex-row sm:flex-wrap sm:justify-end',
          sticky && 'sticky bottom-0 z-10 bg-glass-thick pt-2',
          className,
        )}
        {...props}
      />
    );
  },
);
SheetFooter.displayName = 'SheetFooter';

const SheetTitle = React.forwardRef<HTMLHeadingElement, Omit<BehaviorSheetTitleProps, 'ref'>>(
  ({ className, ...props }, ref) => {
    const reader = React.use(SheetReaderContext);
    const bottomSheet = React.use(SheetBottomContext);
    return (
      <BehaviorSheetTitle
        ref={ref}
        className={cn(
          reader
            ? 'type-stage-title'
            : bottomSheet
              ? 'flex min-h-11 items-center type-heading'
              : 'type-title',
          className,
        )}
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
  const bottomSheet = React.use(SheetBottomContext);
  return (
    <BehaviorSheetDescription
      ref={ref}
      className={cn(
        // Two lines are always reserved, so a scope switch never resizes the header.
        reader
          ? 'type-meta line-clamp-2 min-h-9 text-stage-muted-foreground'
          : 'type-body text-glass-muted-foreground',
        bottomSheet && 'not-[.sr-only]:pb-4',
        className,
      )}
      {...props}
    />
  );
});
SheetDescription.displayName = 'SheetDescription';

/**
 * One titled section of the reader sheet's body (§7.6): a stage hairline above every one but the
 * first, 14px of air on both sides, a spaced-caps heading with an optional value (`aside`) on the
 * same row. The heading names the section.
 */
function SheetSection({
  title,
  aside,
  children,
  className,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const headingId = React.useId();
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'flex flex-col gap-2.5 border-t border-stage-foreground/10 py-3.5 first:border-t-0 first:pt-0',
        className,
      )}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={headingId} className="type-stage-heading text-stage-muted-foreground">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A row or value label on the stage sheet (13/600, stage ink). */
function SheetLabel({
  as: Tag = 'p',
  className,
  ...props
}: React.HTMLAttributes<HTMLElement> & { as?: 'p' | 'span' }) {
  return (
    <Tag
      className={cn('type-stage-label text-stage-foreground tabular-nums', className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetClose,
  SheetSection,
  SheetLabel,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
