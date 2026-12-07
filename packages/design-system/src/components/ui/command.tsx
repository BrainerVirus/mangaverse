import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import { GlassSurface } from '../glass-surface.js';
import {
  BehaviorCommand,
  BehaviorCommandDialog,
  BehaviorCommandEmpty,
  BehaviorCommandGroup,
  BehaviorCommandGroupLabel,
  BehaviorCommandInput,
  BehaviorCommandItem,
  BehaviorCommandList,
  type BehaviorCommandDialogProps,
  type BehaviorCommandInputProps,
  type BehaviorCommandItemProps,
  type BehaviorCommandPartProps,
  type BehaviorCommandProps,
} from '../../behaviors/command.js';

type CommandProps = Omit<BehaviorCommandProps, 'ref'>;

/**
 * The command panel: thick glass around a search field over an always-open
 * list. The glass takes the ref (motion targets it); the command behavior
 * (highlight, arrows, Enter, `onAction`) lives inside it.
 */
const Command = React.forwardRef<HTMLDivElement, CommandProps>(({ className, ...props }, ref) => (
  <GlassSurface
    ref={ref}
    level="thick"
    className={cn('overflow-hidden text-popover-foreground', className)}
  >
    <BehaviorCommand className="flex flex-col" {...props} />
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
        'flex h-11 w-full rounded-none bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-0',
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
      className={cn('scroll-fade-y max-h-80 overflow-y-auto p-2', className)}
      {...props}
    />
  ),
);
CommandList.displayName = 'CommandList';

const CommandEmpty = React.forwardRef<HTMLDivElement, CommandPartProps>(
  ({ className, ...props }, ref) => (
    <BehaviorCommandEmpty
      ref={ref}
      className={cn('py-8 text-center text-sm text-muted-foreground', className)}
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
        'px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground',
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
        'flex cursor-pointer items-center rounded-control px-2.5 py-2 text-sm outline-none transition-colors',
        'data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[highlighted]:ring-1 data-[highlighted]:ring-border/80',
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
      className="fixed inset-x-4 mx-auto max-w-xl palette-inset outline-none"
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
