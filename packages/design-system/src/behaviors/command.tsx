import * as React from 'react';
import {
  Command as UiSdkCommand,
  CommandEmpty as UiSdkCommandEmpty,
  CommandGroup as UiSdkCommandGroup,
  CommandGroupLabel as UiSdkCommandGroupLabel,
  CommandInput as UiSdkCommandInput,
  CommandItem as UiSdkCommandItem,
  CommandList as UiSdkCommandList,
} from '@ui-sdk/react/command';
import {
  Dialog as UiSdkDialog,
  DialogBackdrop as UiSdkDialogBackdrop,
  DialogContent as UiSdkDialogContent,
} from '@ui-sdk/react/dialog';

/**
 * The only place the design system imports UI SDK's command entry. The public
 * `Command` family keeps its names and classes; this adapter owns the behavior
 * engine (combobox field, listbox, highlight, arrow keys, Enter and click to
 * run, agent actions) and the palette's modal surface.
 *
 * The palette surface is an SDK modal dialog in the browser's top layer,
 * mounted into `document.body` only while it is open. A sheet or dialog that
 * opened first has already marked the page `inert`; a node appended after that
 * is outside what it marked, and the top layer paints it above every z-index.
 * The palette then marks the rest of the page, the open sheet included, inert
 * itself, and Escape closes the topmost layer only.
 */

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref !== null && ref !== undefined) ref.current = value;
}

type BehaviorCommandFilter = false | 'fuzzy' | 'contains' | 'startsWith';

export interface BehaviorCommandProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'defaultValue' | 'onChange' | 'onSelect' | 'children'
> {
  /** The highlighted command's value; `null` highlights nothing. */
  readonly value?: string | null | undefined;
  readonly defaultValue?: string | null | undefined;
  readonly onValueChange?: ((value: string | null) => void) | undefined;
  /** The search text. */
  readonly query?: string | undefined;
  readonly defaultQuery?: string | undefined;
  readonly onQueryChange?: ((query: string) => void) | undefined;
  /** A command ran (Enter, a press or an agent's `run`), with its value. */
  readonly onAction?: ((value: string) => unknown) | undefined;
  /** How typing narrows the list; `false` keeps every command the caller renders. */
  readonly filter?: BehaviorCommandFilter | undefined;
  readonly autoHighlight?: boolean | undefined;
  readonly loop?: boolean | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
  readonly children?: React.ReactNode;
}

export function BehaviorCommand({
  id,
  value,
  defaultValue,
  onValueChange,
  query,
  defaultQuery,
  onQueryChange,
  onAction,
  filter,
  autoHighlight,
  loop,
  className,
  style,
  children,
  ...props
}: BehaviorCommandProps) {
  return (
    <UiSdkCommand
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(value !== undefined ? { value } : {})}
      {...(defaultValue !== undefined ? { defaultValue } : {})}
      {...(onValueChange !== undefined
        ? { onValueChange: (next: string | null) => onValueChange(next) }
        : {})}
      {...(query !== undefined ? { query } : {})}
      {...(defaultQuery !== undefined ? { defaultQuery } : {})}
      {...(onQueryChange !== undefined
        ? { onQueryChange: (next: string) => onQueryChange(next) }
        : {})}
      {...(onAction !== undefined ? { onAction: (next: string) => onAction(next) } : {})}
      {...(filter !== undefined ? { filter } : {})}
      {...(autoHighlight !== undefined ? { autoHighlight } : {})}
      {...(loop !== undefined ? { loop } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkCommand>
  );
}

export interface BehaviorCommandInputProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'defaultValue' | 'onChange' | 'type' | 'children'
> {
  readonly ref?: React.Ref<HTMLInputElement> | undefined;
}

/** The search field: a combobox that keeps focus while arrows move the highlight. */
export function BehaviorCommandInput({
  id,
  className,
  style,
  ...props
}: BehaviorCommandInputProps) {
  return (
    <UiSdkCommandInput
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    />
  );
}

export interface BehaviorCommandPartProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** The listbox holding the commands and groups. */
export function BehaviorCommandList({
  id,
  className,
  style,
  children,
  ...props
}: BehaviorCommandPartProps) {
  return (
    <UiSdkCommandList
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkCommandList>
  );
}

/** Shown, and announced, while no command matches; place it outside the list. */
export function BehaviorCommandEmpty({
  id,
  className,
  style,
  children,
  ...props
}: BehaviorCommandPartProps) {
  return (
    <UiSdkCommandEmpty
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkCommandEmpty>
  );
}

/** Commands that belong together; it hides while none of them is shown. */
export function BehaviorCommandGroup({
  id,
  className,
  style,
  children,
  ...props
}: BehaviorCommandPartProps) {
  return (
    <UiSdkCommandGroup
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkCommandGroup>
  );
}

/** The heading that names its group. */
export function BehaviorCommandGroupLabel({
  id,
  className,
  style,
  children,
  ...props
}: BehaviorCommandPartProps) {
  return (
    <UiSdkCommandGroupLabel
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkCommandGroupLabel>
  );
}

export interface BehaviorCommandItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'defaultValue' | 'onChange' | 'onSelect'
> {
  /** Identifies the command; `onAction` receives it. */
  readonly value?: string | undefined;
  /** The text the search matches when the children are not plain text. */
  readonly label?: string | undefined;
  readonly keywords?: readonly string[] | undefined;
  readonly disabled?: boolean | undefined;
  /** Runs before the command's `onAction`; `preventDefault` skips the action. */
  readonly onSelect?: ((event: Event) => unknown) | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** One command: Enter while highlighted, or a press, runs it. */
export function BehaviorCommandItem({
  id,
  value,
  label,
  keywords,
  disabled,
  onSelect,
  className,
  style,
  children,
  ...props
}: BehaviorCommandItemProps) {
  return (
    <UiSdkCommandItem
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(value !== undefined ? { value } : {})}
      {...(label !== undefined ? { label } : {})}
      {...(keywords !== undefined ? { keywords: [...keywords] } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(onSelect !== undefined ? { onSelect: (event: Event) => onSelect(event) } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkCommandItem>
  );
}

export interface BehaviorCommandDialogProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'children'
> {
  readonly open: boolean;
  /**
   * Escape or a press outside asks to close (`false`). The dialog stays open
   * until `open` turns false, so an exit animation can finish first.
   */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /** Classes for the full-screen scrim behind the palette. */
  readonly backdropClassName?: string | undefined;
  readonly backdropRef?: React.Ref<HTMLDivElement> | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
  readonly children?: React.ReactNode;
}

/**
 * The palette's modal surface: focus moves in and is trapped, the page is
 * inert and does not scroll, and focus returns to the opener on close.
 */
export function BehaviorCommandDialog({
  id,
  open,
  onOpenChange,
  backdropClassName,
  backdropRef,
  className,
  style,
  ref,
  children,
  ...props
}: BehaviorCommandDialogProps) {
  // Client-rendered shell: without a document there is nothing to open into.
  const container = typeof document === 'undefined' ? undefined : document.body;
  // Escape in the palette's own layer closes the palette at once, typed text
  // or not, and goes no further: a sheet or dialog underneath that listens on
  // the document (Base UI does, without checking `defaultPrevented`) must not
  // close with it. An Escape from a popup opened inside the palette, its own
  // top-layer popover, passes on so the SDK closes only that popup.
  const contentRef = (content: HTMLDivElement | null) => {
    assignRef(ref, content);
    if (content === null) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : content;
      // Every SDK popup is its own `popover` host; the nearest one is the
      // layer the key was pressed in.
      if (target.closest('[popover]') !== content) return;
      // Immediately after a Select trigger is clicked, focus is still on the
      // trigger while its popup opens. The trigger already reports
      // aria-expanded, so let the Select own that first Escape; the palette
      // closes on the next one.
      if (target.closest('button[aria-expanded="true"]') !== null) return;
      event.stopPropagation();
      onOpenChange?.(false);
    };
    content.addEventListener('keydown', onKeyDown);
    return () => {
      content.removeEventListener('keydown', onKeyDown);
      assignRef(ref, null);
    };
  };
  return (
    <UiSdkDialog
      open={open}
      {...(container !== undefined ? { container } : {})}
      {...(onOpenChange !== undefined ? { onOpenChange: (next) => onOpenChange(next) } : {})}
    >
      <UiSdkDialogBackdrop
        {...(backdropRef !== undefined ? { ref: backdropRef } : {})}
        {...(backdropClassName !== undefined ? { className: backdropClassName } : {})}
      />
      <UiSdkDialogContent
        {...props}
        ref={contentRef}
        {...(id !== undefined ? { id } : {})}
        {...(className !== undefined ? { className } : {})}
        {...(style !== undefined ? { style } : {})}
      >
        {children}
      </UiSdkDialogContent>
    </UiSdkDialog>
  );
}
