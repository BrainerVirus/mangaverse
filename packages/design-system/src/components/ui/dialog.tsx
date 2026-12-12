import * as React from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@design-system/lib/cn.js';
import {
  Dialog as UiSdkDialog,
  DialogBackdrop as UiSdkDialogBackdrop,
  DialogContent as UiSdkDialogContent,
  DialogDescription as UiSdkDialogDescription,
  DialogTitle as UiSdkDialogTitle,
  DialogTrigger as UiSdkDialogTrigger,
} from '@ui-sdk/react/dialog';
import { useIsClient } from '../../motion/hooks/use-is-client.js';
import { GlassSurface } from '../glass-surface.js';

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

/** A focus target: an element, a ref to one, or a function that finds it. */
type BehaviorDialogFocusTarget =
  | HTMLElement
  | React.RefObject<HTMLElement | null>
  | (() => HTMLElement | null | undefined);

function resolveFocusTarget(
  target: BehaviorDialogFocusTarget | undefined,
): HTMLElement | (() => HTMLElement | null | undefined) | undefined {
  if (target === undefined || typeof target === 'function') return target;
  if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) return target;
  const ref = target as React.RefObject<HTMLElement | null>;
  return () => ref.current;
}

interface BehaviorDialogProps {
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  /** Called with the next open state only; the SDK's change details stay inside. */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly children?: React.ReactNode;
}

function BehaviorDialog({ open, defaultOpen, onOpenChange, children }: BehaviorDialogProps) {
  return (
    <UiSdkDialog
      {...(open !== undefined ? { open } : {})}
      {...(defaultOpen !== undefined ? { defaultOpen } : {})}
      {...(onOpenChange !== undefined ? { onOpenChange: (next) => onOpenChange(next) } : {})}
    >
      {children}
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

/** Portaled modal popup with the shared scrim and thick-glass surface. */
const DialogContent = React.forwardRef<
  HTMLDivElement,
  Omit<BehaviorDialogContentProps, 'className' | 'backdropClassName' | 'positionerClassName'> & {
    className?: string;
  }
>(({ className, children, ...props }, ref) => (
  <BehaviorDialogContent
    {...props}
    ref={ref}
    backdropClassName="fixed inset-0 z-50 glass-scrim"
    positionerClassName="pointer-events-none fixed inset-0 z-50 flex items-center justify-center"
    className="pointer-events-auto outline-none"
    aria-modal="true"
  >
    {/* §2.6: the theme's edge is the surface's boundary, so it replaces the glass hairline. */}
    <GlassSurface
      level="thick"
      edge={false}
      className={cn(
        'edge flex max-h-dvh w-full max-w-lg flex-col gap-4 overflow-y-auto p-6',
        className,
      )}
    >
      <OverlayTexture />
      {children}
    </GlassSurface>
  </BehaviorDialogContent>
));
DialogContent.displayName = 'DialogContent';

const DialogHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn('flex shrink-0 flex-col gap-1.5 text-center sm:text-left', className)}
      {...props}
    />
  ),
);
DialogHeader.displayName = 'DialogHeader';

const DialogFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn('flex shrink-0 flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  ),
);
DialogFooter.displayName = 'DialogFooter';

const DialogTitle = React.forwardRef<HTMLHeadingElement, BehaviorDialogTitleProps>(
  ({ className, ...props }, ref) => (
    <BehaviorDialogTitle ref={ref} className={cn('type-title', className)} {...props} />
  ),
);
DialogTitle.displayName = 'DialogTitle';

const DialogDescription = React.forwardRef<HTMLParagraphElement, BehaviorDialogDescriptionProps>(
  ({ className, ...props }, ref) => (
    <BehaviorDialogDescription
      ref={ref}
      className={cn('type-body text-glass-muted-foreground', className)}
      {...props}
    />
  ),
);
DialogDescription.displayName = 'DialogDescription';

export {
  OverlayTexture,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
