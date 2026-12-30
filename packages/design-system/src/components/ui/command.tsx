import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import { GlassSurface } from '../glass-surface.js';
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
import { listAnnouncement, type ListAnnouncementLabels } from './list-announcement.js';

/**
 * The behavior engine is UI SDK's command entry. The public `Command` family
 * keeps its names and classes; the Behavior* parts below own the behavior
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

interface BehaviorCommandProps extends Omit<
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
  /** Screen-reader announcements for result counts, pending actions and removed values; each defaults to English. */
  readonly labels?: ListAnnouncementLabels | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
  readonly children?: React.ReactNode;
}

function BehaviorCommand({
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
  labels,
  className,
  style,
  children,
  ...props
}: BehaviorCommandProps) {
  return (
    <UiSdkCommand
      {...props}
      announcement={listAnnouncement(labels)}
      {...(labels?.loading !== undefined ? { pendingAnnouncement: labels.loading } : {})}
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

interface BehaviorCommandInputProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'defaultValue' | 'onChange' | 'type' | 'children'
> {
  readonly ref?: React.Ref<HTMLInputElement> | undefined;
}

/** The search field: a combobox that keeps focus while arrows move the highlight. */
function BehaviorCommandInput({ id, className, style, ...props }: BehaviorCommandInputProps) {
  return (
    <UiSdkCommandInput
      {...props}
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    />
  );
}

interface BehaviorCommandPartProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** The listbox holding the commands and groups. */
function BehaviorCommandList({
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
function BehaviorCommandEmpty({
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
function BehaviorCommandGroup({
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
function BehaviorCommandGroupLabel({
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

interface BehaviorCommandItemProps extends Omit<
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
function BehaviorCommandItem({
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

interface BehaviorCommandDialogProps extends Omit<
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
function BehaviorCommandDialog({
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

type CommandProps = Omit<BehaviorCommandProps, 'ref'>;

/**
 * The command panel: thick glass around a search field over an always-open
 * list. The glass takes the ref (motion targets it); the command behavior
 * (highlight, arrows, Enter, `onAction`) lives inside it.
 */
const Command = React.forwardRef<HTMLDivElement, CommandProps>(({ className, ...props }, ref) => (
  // §2.6: the theme's edge is the panel's boundary, so it replaces the glass hairline. No
  // texture band: the search field's text starts inside the top padding.
  <GlassSurface
    ref={ref}
    level="thick"
    edge={false}
    className={cn('edge flex min-h-0 flex-col overflow-hidden text-popover-foreground', className)}
  >
    <BehaviorCommand className="flex min-h-0 flex-col" {...props} />
  </GlassSurface>
));
Command.displayName = 'Command';

const CommandInput = React.forwardRef<HTMLInputElement, Omit<BehaviorCommandInputProps, 'ref'>>(
  ({ className, ...props }, ref) => (
    <BehaviorCommandInput
      ref={ref}
      className={cn(
        // DESIGN.md §7.4: the palette search field is borderless; the palette opens with focus
        // and the caret is the cue. Ruling: keep focus-visible:ring-0 on the field.
        'flex h-11 w-full rounded-none bg-transparent px-3 py-2 text-base md:pointer-fine:text-sm outline-none placeholder:text-glass-muted-foreground focus-visible:ring-0',
        className,
      )}
      {...props}
    />
  ),
);
CommandInput.displayName = 'CommandInput';

type CommandPartProps = Omit<BehaviorCommandPartProps, 'ref'>;

const CommandList = React.forwardRef<HTMLDivElement, CommandPartProps>(
  ({ className, ...props }, ref) => (
    <BehaviorCommandList
      ref={ref}
      className={cn(
        'scroll-fade-overlay-y scroll-fade-inset-2 max-h-80 overflow-y-auto p-2',
        className,
      )}
      {...props}
    />
  ),
);
CommandList.displayName = 'CommandList';

const CommandEmpty = React.forwardRef<HTMLDivElement, CommandPartProps>(
  ({ className, ...props }, ref) => (
    <BehaviorCommandEmpty
      ref={ref}
      // The status region stays mounted for announcements but renders no text while
      // commands match; `empty:py-0` keeps that idle region from painting a 64px band
      // between the search field and the list.
      className={cn('py-8 text-center text-sm text-glass-muted-foreground empty:py-0', className)}
      {...props}
    />
  ),
);
CommandEmpty.displayName = 'CommandEmpty';

const CommandGroup = React.forwardRef<HTMLDivElement, CommandPartProps>(
  ({ className, ...props }, ref) => (
    <BehaviorCommandGroup ref={ref} className={cn('p-1', className)} {...props} />
  ),
);
CommandGroup.displayName = 'CommandGroup';

const CommandGroupLabel = React.forwardRef<HTMLDivElement, CommandPartProps>(
  ({ className, ...props }, ref) => (
    <BehaviorCommandGroupLabel
      ref={ref}
      className={cn(
        // DESIGN.md §3.5: supporting ink on app glass is the glass token.
        'px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-glass-muted-foreground',
        className,
      )}
      {...props}
    />
  ),
);
CommandGroupLabel.displayName = 'CommandGroupLabel';

const CommandItem = React.forwardRef<HTMLDivElement, Omit<BehaviorCommandItemProps, 'ref'>>(
  ({ className, ...props }, ref) => (
    <BehaviorCommandItem
      ref={ref}
      className={cn(
        'flex cursor-pointer items-center rounded-control px-2.5 py-2 text-sm outline-none transition-colors pointer-coarse:min-h-11',
        // The highlighted row is the field's active option, so its outline is drawn in the row's
        // own ink: the theme edge falls under 3:1 against the accent fill and the glass in some
        // themes (DESIGN.md §3.5, §6), the ink clears it in all of them.
        'data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[highlighted]:ring-1 data-[highlighted]:ring-accent-foreground',
        'data-[disabled]:cursor-default data-[disabled]:opacity-50',
        className,
      )}
      {...props}
    />
  ),
);
CommandItem.displayName = 'CommandItem';

type CommandDialogProps = Omit<
  BehaviorCommandDialogProps,
  'backdropClassName' | 'className' | 'style' | 'ref'
>;

/**
 * The command palette's modal surface, in the browser's top layer: it stacks
 * above an open sheet or dialog, takes focus, makes the page inert, locks its
 * scroll and returns focus to the opener once `open` turns false. Name it with
 * `aria-label`; put a `Command` inside.
 */
function CommandDialog({ children, ...props }: CommandDialogProps) {
  return (
    <BehaviorCommandDialog
      backdropClassName="fixed inset-0 glass-scrim"
      className="palette-inset fixed inset-x-4 mx-auto flex max-w-xl flex-col outline-none"
      {...props}
    >
      {children}
    </BehaviorCommandDialog>
  );
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
};
