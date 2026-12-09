import * as React from 'react';
import {
  Dialog as UiSdkDialog,
  DialogBackdrop as UiSdkDialogBackdrop,
  DialogClose as UiSdkDialogClose,
  DialogContent as UiSdkDialogContent,
  DialogDescription as UiSdkDialogDescription,
  DialogTitle as UiSdkDialogTitle,
} from '@ui-sdk/react/dialog';

/**
 * The only place the design system imports UI SDK's dialog entry for the
 * Sheet family. The engine is the stable SDK Dialog, not the SDK Drawer: the
 * Drawer owns the panel's position and `translate`, adds swipe-to-dismiss and
 * snap points, and would fight the reader sheet's GSAP transform tween and the
 * side classes the public `SheetContent` keeps. A side sheet here is a modal
 * dialog pinned to an edge: focus trap, Escape, outside press, scroll lock and
 * focus return come from the Dialog; position and motion stay in classes.
 */

export interface BehaviorSheetProps {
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

export function BehaviorSheet({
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

export interface BehaviorSheetBackdropProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'children'
> {
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** The dim behind the sheet; it joins the top layer below the popup. */
export function BehaviorSheetBackdrop({
  id,
  className,
  style,
  ...props
}: BehaviorSheetBackdropProps) {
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

export interface BehaviorSheetPopupProps extends React.HTMLAttributes<HTMLDivElement> {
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
export function BehaviorSheetPopup({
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

export interface BehaviorSheetCloseProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'value' | 'type'
> {
  readonly ref?: React.Ref<HTMLButtonElement> | undefined;
}

/** A button that closes the sheet. */
export function BehaviorSheetClose({ id, className, style, ...props }: BehaviorSheetCloseProps) {
  return (
    <UiSdkDialogClose
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    />
  );
}

export interface BehaviorSheetTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  readonly ref?: React.Ref<HTMLHeadingElement> | undefined;
}

/** Names the sheet. Renders an `h2`. */
export function BehaviorSheetTitle({ id, className, style, ...props }: BehaviorSheetTitleProps) {
  return (
    <UiSdkDialogTitle
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    />
  );
}

export interface BehaviorSheetDescriptionProps extends React.HTMLAttributes<HTMLParagraphElement> {
  readonly ref?: React.Ref<HTMLParagraphElement> | undefined;
}

/** Describes the sheet while it is rendered. Renders a `p`. */
export function BehaviorSheetDescription({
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
