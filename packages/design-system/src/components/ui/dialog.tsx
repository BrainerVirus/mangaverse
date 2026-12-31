import * as React from 'react';
import { createPortal } from 'react-dom';
import { X } from '../../icons/index.js';
import { cn } from '@design-system/lib/cn.js';
import {
  createDialogController,
  Dialog as UiSdkDialog,
  DialogBackdrop as UiSdkDialogBackdrop,
  DialogClose as UiSdkDialogClose,
  DialogContent as UiSdkDialogContent,
  DialogDescription as UiSdkDialogDescription,
  DialogTitle as UiSdkDialogTitle,
  DialogTrigger as UiSdkDialogTrigger,
} from '@ui-sdk/react/dialog';
import { useMediaQuery } from '../../hooks/use-media-query.js';
import { useIsClient } from '../../motion/hooks/use-is-client.js';
import { getReducedMotionPreference } from '../../motion/utils/reduced-motion-preference.js';
import { createDrawerDrag } from '../../motion/shell/drawer-drag.js';
import { GlassSurface } from '../glass-surface.js';
import { buttonSizes, buttonVariants } from './button-variants.js';

/**
 * The behavior engine is UI SDK's dialog. The public `Dialog` family keeps its
 * names, props and classes; the Behavior* parts below own the engine (focus
 * trap and return, Escape and outside-press dismissal, nesting, inert page and
 * scroll lock).
 *
 * The content renders `inline` inside a portal to `document.body`, never in the
 * browser's top layer: the app's other overlays (Base UI sheets, tooltips,
 * toasts) stack by z-index and DOM order, and a top-layer dialog would cover
 * them all. Backdrop and content share that portal, so a nested dialog, which
 * mounts later, lands above its parent's scrim.
 */

/** A focus target: a selector inside the dialog, an element, a ref to one, or a function that finds it. */
type BehaviorDialogFocusTarget =
  | string
  | HTMLElement
  | React.RefObject<HTMLElement | null>
  | (() => HTMLElement | null | undefined);

function resolveFocusTarget(
  target: BehaviorDialogFocusTarget | undefined,
): string | HTMLElement | (() => HTMLElement | null | undefined) | undefined {
  if (target === undefined || typeof target === 'string' || typeof target === 'function') {
    return target;
  }
  if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) return target;
  const ref = target as React.RefObject<HTMLElement | null>;
  return () => ref.current;
}

/**
 * `dialog` (the default) always centres the panel. `auto` (proposal N15) presents an `md` or
 * larger dialog as a bottom drawer below 600px; `sm` dialogs and alertdialogs stay centred.
 */
type DialogPresentation = 'dialog' | 'auto';

/**
 * A dialog dismissed by an outside press leaves at once, with no exit motion. While a layer closed
 * by a press is still exiting, the engine consumes every press over its backdrop (so the second
 * press of a double-click cannot fall through to the page), which would make the page ignore
 * input for as long as the exit plays; DESIGN.md §5 says input never waits for motion. The mark
 * goes on the dialog element and its scrim just before they close; both unmount with it, so the
 * next open starts clean. Escape, Close and programmatic closes keep the exit.
 */
function markPressDismissed(...nodes: (HTMLElement | null)[]): void {
  for (const node of nodes) node?.setAttribute('data-press-dismissed', '');
}

/** What the root tells its content: the presentation, and a way to close from inside. */
interface DialogRootPolicy {
  readonly presentation: DialogPresentation;
  /** Receives the rendered content element; the root reads its role on a dismissal. */
  readonly setContent: (node: HTMLElement | null) => void;
  /** Receives the rendered scrim, which a press dismissal marks with the content. */
  readonly setScrim: (node: HTMLElement | null) => void;
  /** Closes the dialog as a dismissal (the drawer drag). Present only for `auto`. */
  readonly close: (() => void) | undefined;
}

const DialogRootContext = React.createContext<DialogRootPolicy | null>(null);

interface BehaviorDialogProps {
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  /** Called with the next open state only; the SDK's change details stay inside. */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /** How the dialog presents; see `DialogPresentation`. */
  readonly presentation?: DialogPresentation | undefined;
  readonly children?: React.ReactNode;
}

function BehaviorDialog({
  open,
  defaultOpen,
  onOpenChange,
  presentation = 'auto',
  children,
}: BehaviorDialogProps) {
  const content = React.useRef<HTMLElement | null>(null);
  // The drawer's drag closes through a controller, so an uncontrolled dialog closes too. Only
  // `auto` dialogs take one; every other dialog keeps the engine exactly as it was.
  const controller = React.useMemo(
    () => (presentation === 'auto' ? createDialogController() : undefined),
    [presentation],
  );
  const scrim = React.useRef<HTMLElement | null>(null);
  const setContent = React.useCallback((node: HTMLElement | null) => {
    content.current = node;
  }, []);
  const setScrim = React.useCallback((node: HTMLElement | null) => {
    scrim.current = node;
  }, []);
  const policy = React.useMemo<DialogRootPolicy>(
    () => ({
      presentation,
      setContent,
      setScrim,
      close: controller === undefined ? undefined : () => controller.close(),
    }),
    [presentation, setContent, setScrim, controller],
  );
  return (
    <UiSdkDialog
      {...(open !== undefined ? { open } : {})}
      {...(defaultOpen !== undefined ? { defaultOpen } : {})}
      {...(controller !== undefined ? { controller } : {})}
      onOpenChange={(next, details) => {
        // DESIGN.md §7.4: an outside press never dismisses an alertdialog (a destructive
        // decision); Escape still cancels it.
        if (
          !next &&
          details.reason === 'outside-press' &&
          content.current?.getAttribute('role') === 'alertdialog'
        ) {
          details.cancel();
          return;
        }
        if (!next && details.reason === 'outside-press')
          markPressDismissed(content.current, scrim.current);
        onOpenChange?.(next);
      }}
    >
      <DialogRootContext value={policy}>{children}</DialogRootContext>
    </UiSdkDialog>
  );
}

interface BehaviorDialogTriggerProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'defaultValue' | 'onChange'
> {
  /** An element to render instead of the default button, like the design-system `Button`. */
  readonly render?: React.ReactElement | undefined;
  readonly ref?: React.Ref<HTMLButtonElement> | undefined;
}

/** The button that opens the dialog; compose it with `render`. */
function BehaviorDialogTrigger({
  render,
  disabled,
  className,
  style,
  children,
  ...props
}: BehaviorDialogTriggerProps) {
  return (
    <UiSdkDialogTrigger
      {...props}
      {...(render !== undefined ? { render } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkDialogTrigger>
  );
}

interface BehaviorDialogContentProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'children'
> {
  /** Classes for the full-screen scrim behind the dialog. */
  readonly backdropClassName?: string | undefined;
  /** A ref to the scrim element. */
  readonly backdropRef?: React.Ref<HTMLDivElement> | undefined;
  /** Classes for the non-interactive layer that centers the dialog over the scrim. */
  readonly positionerClassName?: string | undefined;
  /** Where focus goes when the dialog opens; the first focusable element by default. */
  readonly initialFocus?: BehaviorDialogFocusTarget | undefined;
  /** Where focus goes when the dialog closes; the trigger (or the opener) by default. */
  readonly finalFocus?: BehaviorDialogFocusTarget | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
  readonly children?: React.ReactNode;
}

/** The scrim and the dialog itself, portaled to the end of the document body. */
function BehaviorDialogContent({
  backdropClassName,
  backdropRef,
  positionerClassName,
  initialFocus,
  finalFocus,
  role,
  className,
  style,
  children,
  ...props
}: BehaviorDialogContentProps) {
  const isClient = useIsClient();
  const initial = resolveFocusTarget(initialFocus);
  const final = resolveFocusTarget(finalFocus);
  // The SDK writes `role="dialog"` over a plain prop; an element passed as
  // `render` wins the merge, so a confirmation can still be an `alertdialog`.
  // While the content lingers closed (it stays mounted ~17 ms), hide it from
  // the accessibility tree: Base UI did, and a handoff between dialogs must not
  // expose two dialogs to role queries.
  const renderContent = (contentProps: Record<string, unknown>, state: { open: boolean }) => (
    <div
      {...contentProps}
      {...(role !== undefined ? { role } : {})}
      {...(!state.open ? { 'aria-hidden': true } : {})}
    />
  );
  // The server has no DOM to portal into, so it renders nothing here. Return
  // nothing on the hydration pass too (`isClient` is false then) and mount the
  // portal only once React swaps in the client snapshot: otherwise the
  // always-present positioner would be inserted ahead of the markup the server
  // put next to the trigger, which React reports as a hydration mismatch.
  if (!isClient) return null;
  return createPortal(
    <>
      <UiSdkDialogBackdrop
        {...(backdropRef !== undefined ? { ref: backdropRef } : {})}
        {...(backdropClassName !== undefined ? { className: backdropClassName } : {})}
      />
      <div className={positionerClassName}>
        <UiSdkDialogContent
          {...props}
          inline
          render={renderContent}
          {...(initial !== undefined ? { initialFocus: initial } : {})}
          {...(final !== undefined ? { finalFocus: final } : {})}
          {...(className !== undefined ? { className } : {})}
          {...(style !== undefined ? { style } : {})}
        >
          {children}
        </UiSdkDialogContent>
      </div>
    </>,
    document.body,
  );
}

type BehaviorDialogTitleProps = React.HTMLAttributes<HTMLHeadingElement> & {
  readonly ref?: React.Ref<HTMLHeadingElement> | undefined;
};

/** Names the dialog; a level 2 heading. */
function BehaviorDialogTitle({
  id,
  className,
  style,
  children,
  ...props
}: BehaviorDialogTitleProps) {
  return (
    <UiSdkDialogTitle
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkDialogTitle>
  );
}

type BehaviorDialogDescriptionProps = React.HTMLAttributes<HTMLParagraphElement> & {
  readonly ref?: React.Ref<HTMLParagraphElement> | undefined;
};

/** Describes the dialog; a paragraph. */
function BehaviorDialogDescription({
  id,
  className,
  style,
  children,
  ...props
}: BehaviorDialogDescriptionProps) {
  return (
    <UiSdkDialogDescription
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkDialogDescription>
  );
}

/** The dialog root; control visibility with `open` and `onOpenChange`. */
const Dialog = BehaviorDialog;

/** The opening button; use `render` to compose it with the design-system Button. */
const DialogTrigger = BehaviorDialogTrigger;

/**
 * DESIGN.md §2.6 — the theme's texture as a band across the overlay's top padding: decorative,
 * behind the content, faded out before the first line of text, and gone wherever the theme has
 * no hero texture or contrast is raised. Shared by the dialog, sheet and palette surfaces.
 */
function OverlayTexture() {
  return (
    <span
      aria-hidden="true"
      data-overlay-texture=""
      className="texture-hero pointer-events-none absolute inset-x-0 top-0 -z-10 h-5 rounded-t-glass mask-b-from-0%"
    />
  );
}

/**
 * DESIGN.md §7.4 / proposal §3.4 — the size scale: `sm` 400px (confirmations, alertdialogs), `md`
 * 512px (small forms; the width a dialog without a size has always had), `lg` 672px and `xl`
 * 896px (longer flows, whose `DialogBody` scrolls between a fixed header and footer).
 */
type DialogSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZE_WIDTHS: Record<DialogSize, string> = {
  sm: 'max-w-100',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

/** Below 600px is the phone class (DESIGN.md §6), where `auto` dialogs become drawers. */
const PHONE_QUERY = '(max-width: 599.98px)';

/** What the parts inside a dialog panel need to know about it. */
interface DialogSurfacePolicy {
  /** The close button sits at top-end, so the header leaves it room. */
  readonly closeButton: boolean;
  /** The reader stage tone: stage ink instead of the app glass ink. */
  readonly reader: boolean;
}

const SURFACE_PLAIN: DialogSurfacePolicy = { closeButton: false, reader: false };
const SURFACE_WITH_CLOSE: DialogSurfacePolicy = { closeButton: true, reader: false };
const SURFACE_READER: DialogSurfacePolicy = { closeButton: false, reader: true };
const SURFACE_READER_WITH_CLOSE: DialogSurfacePolicy = { closeButton: true, reader: true };

const DialogSurfaceContext = React.createContext<DialogSurfacePolicy>(SURFACE_PLAIN);

/**
 * A press-dismissed dialog (see `markPressDismissed`): hidden, with no exit animation and no
 * transition, as soon as it closes, so the engine unmounts it within the frame. The `duration-*`
 * exit utilities leave `transition-property` at `all`, so without `transition-none` the hide
 * itself would become a 140ms visibility transition the engine waits on. On the dialog element and the
 * scrim; `PANEL_PRESS_DISMISSED` reaches the glass panel's own exit through the group.
 */
const PRESS_DISMISSED =
  'data-closed:data-press-dismissed:invisible data-closed:data-press-dismissed:animate-none! data-closed:data-press-dismissed:transition-none!';
const PANEL_PRESS_DISMISSED =
  'group-data-closed/dialog:group-data-press-dismissed/dialog:animate-none! group-data-closed/dialog:group-data-press-dismissed/dialog:transition-none!';

/** The scrim fades with the panel: `standard` in with `settle`, `quick` out with `decisive`. */
const BACKDROP = cn(
  'fixed inset-0 z-50 glass-scrim',
  'data-open:animate-in data-open:fade-in-0 data-open:duration-standard data-open:ease-settle',
  'data-closed:animate-out data-closed:fade-out-0 data-closed:duration-quick data-closed:ease-decisive data-closed:fill-mode-forwards',
  'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
  PRESS_DISMISSED,
);

/*
 * Proposal m4, dialog presence. The engine marks the content element `data-open` / `data-closed`
 * and keeps it mounted until every animation under it ends, so the glass panel animates through
 * the `dialog` group: the fade runs on the element that blurs, never on a parent of it (an
 * ancestor's opacity would cut the panel's backdrop blur off for the whole entrance). The panel
 * rises 8px and scales from .97; an alertdialog only fades, because a serious decision should not
 * bounce. Like Menu (W1.2) this uses tw-animate keyframes on the state attributes rather than
 * transitions on `data-starting-style` / `data-ending-style`; the exit holds its last frame until
 * the engine unmounts it. Reduced motion (OS or in-app) drops the keyframes.
 */
const PANEL_PRESENCE = cn(
  PANEL_PRESS_DISMISSED,
  'group-data-open/dialog:animate-in group-data-open/dialog:fade-in-0 group-data-open/dialog:duration-standard group-data-open/dialog:ease-settle',
  'group-data-closed/dialog:animate-out group-data-closed/dialog:fade-out-0 group-data-closed/dialog:duration-quick group-data-closed/dialog:ease-decisive group-data-closed/dialog:fill-mode-forwards',
  'motion-reduce:group-data-open/dialog:animate-none motion-reduce:group-data-closed/dialog:animate-none',
);

const PANEL_TRAVEL =
  'group-data-open/dialog:zoom-in-97 group-data-open/dialog:slide-in-from-bottom-2 group-data-closed/dialog:zoom-out-97';

/**
 * Proposal m5: the drawer slides from the bottom edge on its content element (`standard` in,
 * `quick` out). The glass panel inside is the drag target, whose `transform` GSAP owns, so the two
 * never drive the same element.
 */
const DRAWER_PRESENCE = cn(
  'data-open:animate-in data-open:slide-in-from-bottom data-open:duration-standard data-open:ease-settle',
  'data-closed:animate-out data-closed:slide-out-to-bottom data-closed:duration-quick data-closed:ease-decisive data-closed:fill-mode-forwards',
  'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
);

/**
 * DESIGN.md §7.4: an alertdialog opens on Cancel, the footer's first control (Cancel sits at
 * inline-start). Without a footer the engine focuses the dialog itself.
 */
const ALERT_INITIAL_FOCUS =
  '[data-slot="dialog-footer"] :is(button, [href], input, select, textarea, [tabindex]):not([disabled], [tabindex="-1"])';

function setRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref !== null && ref !== undefined) ref.current = value;
}

/**
 * The phone drawer's grip (proposal N15, m5). It is a pointer shortcut only, hidden from assistive
 * technology: Escape, the scrim and the close button dismiss the drawer for everyone else.
 */
function DrawerHandle() {
  const close = React.use(DialogRootContext)?.close;
  const attach = React.useCallback(
    (handle: HTMLDivElement | null) => {
      if (handle === null || close === undefined) return undefined;
      const panel = handle.closest<HTMLElement>('[data-drawer-panel]');
      if (panel === null) return undefined;
      const state: { drag: { kill(): void } | null; disposed: boolean } = {
        drag: null,
        disposed: false,
      };
      // Wait for the drawer's entry slide on the dialog container before attaching GSAP Draggable:
      // promoting `panel` with `translate3d(0,0,0)` mid-keyframe-animation fights the parent slide
      // and can stall Chromium's compositor on mobile drawers (#791). Under reduced motion or when
      // no animation runs, `getAnimations()` is empty and drag attaches right away.
      const animations = panel.parentElement?.getAnimations?.() ?? [];
      const settled =
        animations.length === 0
          ? Promise.resolve()
          : Promise.allSettled(animations.map((animation) => animation.finished));
      // A failed plugin load leaves the drawer without its drag, never without a way to close.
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
    [close],
  );
  return (
    <div
      ref={attach}
      aria-hidden="true"
      data-drawer-handle=""
      className="-mb-2 flex h-8 shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
    >
      <span className="h-1 w-10 rounded-badge bg-muted-foreground/40" />
    </div>
  );
}

/** The classes of the three layers: the full-screen positioner, the dialog element, the glass panel. */
interface DialogLayout {
  readonly positioner: string;
  readonly content: string;
  readonly surface: string;
}

/**
 * Drawer (phone `auto`), sized (the §3.4 grammar) or the original layout of a dialog without a
 * size. The panel of a drawer carries no transform or transition of its own: the drag owns it.
 */
function dialogLayout({
  drawer,
  size,
  alert,
  reader,
}: {
  drawer: boolean;
  size: DialogSize | undefined;
  alert: boolean;
  /** Reader dialogs fade only (§7.6): no rise, no scale, like an alertdialog. */
  reader: boolean;
}): DialogLayout {
  if (drawer) {
    return {
      positioner: 'pointer-events-none fixed inset-0 z-50 flex items-end justify-center',
      content: cn(
        'group/dialog pointer-events-auto flex max-h-23/25 w-full flex-col outline-none',
        PRESS_DISMISSED,
        DRAWER_PRESENCE,
      ),
      surface:
        'edge flex min-h-0 w-full flex-col gap-4 overflow-y-auto overscroll-contain rounded-t-glass rounded-b-none border-b-0 px-6 pb-6',
    };
  }
  const presence = cn(PANEL_PRESENCE, !alert && !reader && PANEL_TRAVEL);
  if (size !== undefined) {
    return {
      positioner: 'pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4',
      content: cn(
        'group/dialog pointer-events-auto flex max-h-full w-full flex-col outline-none',
        PRESS_DISMISSED,
        SIZE_WIDTHS[size],
      ),
      surface: cn('edge flex min-h-0 w-full flex-col gap-4 overflow-y-auto p-6', presence),
    };
  }
  return {
    positioner: 'pointer-events-none fixed inset-0 z-50 flex items-center justify-center',
    content: cn('group/dialog pointer-events-auto outline-none', PRESS_DISMISSED),
    surface: cn('edge flex max-h-dvh w-full max-w-lg flex-col gap-4 overflow-y-auto p-6', presence),
  };
}

/** The top-end close (X) button: ghost, 40px (44px on a coarse pointer). */
function DialogCloseButton({ label, reader }: { label: string; reader: boolean }) {
  return (
    <UiSdkDialogClose
      aria-label={label}
      data-dialog-close=""
      className={cn(
        buttonVariants.ghost,
        buttonSizes.icon,
        'absolute end-3 top-3',
        reader
          ? 'text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground'
          : 'text-muted-foreground',
      )}
    >
      <X aria-hidden="true" />
    </UiSdkDialogClose>
  );
}

interface DialogContentProps extends Omit<
  BehaviorDialogContentProps,
  'className' | 'backdropClassName' | 'backdropRef' | 'positionerClassName'
> {
  className?: string;
  /**
   * The width step (DESIGN.md §7.4). Setting one opts the dialog into the §3.4 grammar: a 16px
   * gutter, the panel capped at the viewport with `DialogBody` as the scroll owner, and a close
   * button on a non-destructive dialog. Without one the dialog keeps its original layout at the
   * `md` width.
   */
  size?: DialogSize;
  /**
   * The top-end close (X) button. On by default for a sized, non-destructive dialog; an
   * alertdialog never shows one.
   */
  closeButton?: boolean;
  /** The close button's accessible name. */
  closeLabel?: string;
  /**
   * `reader` paints the dark stage tier (§7.6): stage glass and ink, no theme
   * texture, and opacity-only presence. Reader dialogs only; the app shell
   * never uses it.
   */
  tone?: 'default' | 'reader';
  /**
   * `none` paints no panel: the children float over the scrim, each with its own surface (a lifted
   * picture beside its menu). It is never a drawer, and its close button shows on focus only.
   */
  surface?: 'panel' | 'none';
}

interface ResolvedDialogContent {
  readonly drawer: boolean;
  readonly reader: boolean;
  readonly showClose: boolean;
  readonly layout: DialogLayout;
  /** Role, initial focus and the state attributes for the dialog element. */
  readonly contentProps: Record<string, unknown>;
  readonly surfaceProps: Record<string, string>;
}

/**
 * The content's decisions as a pure function: an alertdialog is never a drawer, never shows a
 * close button and opens on Cancel; an `auto` dialog of `md` or more is a drawer on a phone; a
 * sized dialog shows the close button unless told not to.
 */
function resolveDialogContent({
  presentation,
  phone,
  role,
  size,
  closeButton,
  initialFocus,
  tone,
}: {
  presentation: DialogPresentation;
  phone: boolean;
  role: React.AriaRole | undefined;
  size: DialogSize | undefined;
  closeButton: boolean | undefined;
  initialFocus: BehaviorDialogFocusTarget | undefined;
  tone: 'default' | 'reader' | undefined;
}): ResolvedDialogContent {
  const alert = role === 'alertdialog';
  const reader = tone === 'reader';
  // A reader dialog never becomes a phone drawer: it fades in place (§7.6).
  const drawer = presentation === 'auto' && phone && !alert && !reader && size !== 'sm';
  const initial = initialFocus ?? (alert ? ALERT_INITIAL_FOCUS : undefined);
  const contentProps: Record<string, unknown> = {};
  if (role !== undefined) contentProps['role'] = role;
  if (initial !== undefined) contentProps['initialFocus'] = initial;
  if (drawer) contentProps['data-dialog-presentation'] = 'drawer';
  if (size !== undefined) contentProps['data-size'] = size;
  return {
    drawer,
    reader,
    showClose: !alert && (closeButton ?? size !== undefined),
    layout: dialogLayout({ drawer, size, alert, reader }),
    contentProps,
    surfaceProps: drawer ? { 'data-drawer-panel': '' } : {},
  };
}

function dialogSurfacePolicy(reader: boolean, showClose: boolean) {
  if (reader) return showClose ? SURFACE_READER_WITH_CLOSE : SURFACE_READER;
  return showClose ? SURFACE_WITH_CLOSE : SURFACE_PLAIN;
}

function PanelDialogSurface({
  className,
  closeLabel,
  resolved,
  children,
}: {
  className: string | undefined;
  closeLabel: string;
  resolved: ResolvedDialogContent;
  children: React.ReactNode;
}) {
  const { showClose, reader } = resolved;
  const surfacePolicy = dialogSurfacePolicy(reader, showClose);
  return (
    // §2.6: the theme's edge is the surface's boundary, so it replaces the glass hairline.
    <GlassSurface
      level={reader ? 'stage' : 'thick'}
      {...(reader ? { tone: 'reader' as const, elevation: 0 as const } : {})}
      edge={false}
      {...resolved.surfaceProps}
      className={cn(
        // §7.6: a reader dialog wears the stage hairline and shadow, never the theme's edge.
        reader
          ? resolved.layout.surface.replace(/(^| )edge( |$)/, '$1stage-popup$2')
          : resolved.layout.surface,
        className,
        reader && 'text-stage-foreground',
      )}
    >
      {/* §2.6: textures never paint the reader stage. */}
      {reader ? null : <OverlayTexture />}
      {resolved.drawer ? <DrawerHandle /> : null}
      <DialogSurfaceContext value={surfacePolicy}>{children}</DialogSurfaceContext>
      {showClose ? <DialogCloseButton label={closeLabel} reader={reader} /> : null}
      {resolved.drawer ? <div aria-hidden="true" className="safe-area-bottom -mt-4" /> : null}
    </GlassSurface>
  );
}

/** `surface="none"`: what floats over the scrim, and a close button that only the focus shows. */
function BareDialogSurface({
  className,
  closeLabel,
  children,
}: {
  className: string | undefined;
  closeLabel: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex min-h-0 flex-col overflow-y-auto overscroll-contain',
        PANEL_PRESENCE,
        PANEL_TRAVEL,
        className,
      )}
    >
      {children}
      {/* A press outside closes it; this is the same for a screen reader and the keyboard. */}
      <UiSdkDialogClose
        data-dialog-close=""
        className={cn(
          buttonVariants.secondary,
          buttonSizes.sm,
          'sr-only self-center focus-visible:not-sr-only focus-visible:mt-2',
        )}
      >
        {closeLabel}
      </UiSdkDialogClose>
    </div>
  );
}

/**
 * Portaled modal popup with the shared scrim and thick-glass surface.
 *
 * `role="alertdialog"` applies the destructive-confirmation defaults (DESIGN.md §7.4) so a
 * callsite cannot forget them: Escape cancels, an outside press does nothing, it is never a drag
 * drawer, it shows no close button, and focus starts on Cancel (an `initialFocus` overrides it).
 * Pending, success and failure handling stays with the caller.
 */
const DialogContent = React.forwardRef<HTMLDivElement, DialogContentProps>(
  (
    {
      className,
      children,
      size,
      closeButton,
      closeLabel = 'Close',
      role,
      initialFocus,
      tone,
      surface = 'panel',
      ...props
    },
    ref,
  ) => {
    const root = React.use(DialogRootContext);
    const setRootContent = root?.setContent;
    const contentRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        setRootContent?.(node);
        setRef(ref, node);
      },
      [ref, setRootContent],
    );
    const phone = useMediaQuery(PHONE_QUERY);
    const resolved = resolveDialogContent({
      presentation: surface === 'none' ? 'dialog' : (root?.presentation ?? 'dialog'),
      phone,
      role,
      size,
      closeButton,
      initialFocus,
      tone,
    });
    return (
      <BehaviorDialogContent
        {...props}
        {...resolved.contentProps}
        ref={contentRef}
        backdropClassName={BACKDROP}
        {...(root !== null ? { backdropRef: root.setScrim } : {})}
        positionerClassName={resolved.layout.positioner}
        className={resolved.layout.content}
        aria-modal="true"
      >
        {surface === 'none' ? (
          <BareDialogSurface className={className} closeLabel={closeLabel}>
            {children}
          </BareDialogSurface>
        ) : (
          <PanelDialogSurface className={className} closeLabel={closeLabel} resolved={resolved}>
            {children}
          </PanelDialogSurface>
        )}
      </BehaviorDialogContent>
    );
  },
);
DialogContent.displayName = 'DialogContent';

const DialogHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => {
    const { closeButton } = React.use(DialogSurfaceContext);
    return (
      <div
        ref={ref}
        data-slot="dialog-header"
        className={cn(
          'flex shrink-0 flex-col gap-1.5 text-center sm:text-left',
          // Centred below `sm`, so the room is kept on both sides there.
          closeButton && 'px-10 sm:ps-0 sm:pe-10',
          className,
        )}
        {...props}
      />
    );
  },
);
DialogHeader.displayName = 'DialogHeader';

/**
 * A body with nothing focusable in it (a terms text, a review list) becomes a tab stop, so the
 * keyboard can scroll it (WCAG 2.1.1). It is then the first tab stop, so a long read opens at its
 * top. A body with fields keeps them as its stops. Read once, as the body mounts.
 */
function readableBody(node: HTMLDivElement | null): void {
  if (node === null || node.hasAttribute('tabindex')) return;
  if (node.querySelector(FOCUSABLE_IN_BODY) === null) node.tabIndex = 0;
}

const FOCUSABLE_IN_BODY =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/**
 * The scroll owner of a long dialog (proposal §3.4): it takes the height the header and footer
 * leave and scrolls on its own, so they stay in view. It is a container, so a two-column body can
 * collapse with `@2xl:` variants.
 */
const DialogBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => {
    const bodyRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        readableBody(node);
        setRef(ref, node);
      },
      [ref],
    );
    return (
      <div
        ref={bodyRef}
        data-slot="dialog-body"
        className={cn(
          '@container -mx-6 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          className,
        )}
        {...props}
      />
    );
  },
);
DialogBody.displayName = 'DialogBody';

/** The actions: Cancel at inline-start, the action at inline-end; the panel's gap spaces it. */
const DialogFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="dialog-footer"
      className={cn(
        'flex shrink-0 flex-col-reverse gap-2 contain-inline-size *:min-w-0 [&_button]:h-auto [&_button]:min-h-10 [&_button]:max-w-full [&_button]:min-w-0 [&_button]:whitespace-normal [&_button]:py-2 sm:flex-row sm:flex-wrap sm:justify-end',
        className,
      )}
      {...props}
    />
  ),
);
DialogFooter.displayName = 'DialogFooter';

const DialogTitle = React.forwardRef<HTMLHeadingElement, BehaviorDialogTitleProps>(
  ({ className, ...props }, ref) => {
    const { reader } = React.use(DialogSurfaceContext);
    return (
      <BehaviorDialogTitle
        ref={ref}
        className={cn(reader ? 'type-stage-title' : 'type-title', className)}
        {...props}
      />
    );
  },
);
DialogTitle.displayName = 'DialogTitle';

const DialogDescription = React.forwardRef<HTMLParagraphElement, BehaviorDialogDescriptionProps>(
  ({ className, ...props }, ref) => {
    const { reader } = React.use(DialogSurfaceContext);
    return (
      <BehaviorDialogDescription
        ref={ref}
        className={cn(
          'type-body',
          reader ? 'text-stage-muted-foreground' : 'text-glass-muted-foreground',
          className,
        )}
        {...props}
      />
    );
  },
);
DialogDescription.displayName = 'DialogDescription';

export {
  OverlayTexture,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  type DialogPresentation,
  type DialogSize,
};
