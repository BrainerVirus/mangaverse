import * as React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@design-system/lib/cn.js';
import {
  BehaviorSelect,
  BehaviorSelectContent,
  BehaviorSelectGroup,
  BehaviorSelectItem,
  BehaviorSelectTrigger,
  BehaviorSelectValue,
  type BehaviorSelectContentProps,
  type BehaviorSelectItemData,
  type BehaviorSelectItemProps,
  type BehaviorSelectProps,
  type BehaviorSelectTriggerProps,
  type BehaviorSelectValueProps,
} from '../../behaviors/select.js';

/**
 * The trigger shows the selected item's text, not its raw value, even before
 * the list has ever opened. Derive the labels from the composed items, through
 * groups and wrappers, and hand them to the behavior as data; an item whose
 * label is not plain text falls back to the raw value.
 */
function collectItemLabels(node: React.ReactNode, labels: BehaviorSelectItemData[]): void {
  React.Children.forEach(node, (child) => {
    if (
      !React.isValidElement<{ children?: React.ReactNode; value?: unknown; disabled?: unknown }>(
        child,
      )
    ) {
      return;
    }
    const { children, value, disabled } = child.props;
    if (child.type === SelectItem) {
      if (typeof value === 'string') {
        const label =
          typeof children === 'string' || typeof children === 'number' ? String(children) : value;
        labels.push({ value, label, ...(disabled === true ? { disabled: true } : {}) });
      }
      return;
    }
    collectItemLabels(children, labels);
  });
}

type SelectProps = Omit<BehaviorSelectProps, 'items'> & {
  /** The options as data; derived from the composed `SelectItem`s when omitted. */
  items?: readonly BehaviorSelectItemData[] | undefined;
};

function Select({ children, items, ...props }: SelectProps) {
  const labels = React.useMemo(() => {
    if (items !== undefined) return items;
    const collected: BehaviorSelectItemData[] = [];
    collectItemLabels(children, collected);
    return collected.length > 0 ? collected : undefined;
  }, [children, items]);

  return (
    <BehaviorSelect {...props} items={labels}>
      {children}
    </BehaviorSelect>
  );
}

const SelectGroup = BehaviorSelectGroup;

function SelectValue(props: BehaviorSelectValueProps) {
  return <BehaviorSelectValue {...props} />;
}

const SelectTrigger = React.forwardRef<HTMLButtonElement, Omit<BehaviorSelectTriggerProps, 'ref'>>(
  ({ className, children, ...props }, ref) => (
    <BehaviorSelectTrigger
      ref={ref}
      className={cn(
        'flex h-10 w-full items-center justify-between rounded-control border border-border bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown aria-hidden className="size-4 opacity-50" />
    </BehaviorSelectTrigger>
  ),
);
SelectTrigger.displayName = 'SelectTrigger';

interface SelectContentProps extends Omit<
  BehaviorSelectContentProps,
  'ref' | 'alignItemWithTrigger' | 'listClassName'
> {
  /** `popper` opens beside the trigger; `item-aligned` places the selected item over it. */
  position?: 'item-aligned' | 'popper';
}

const SelectContent = React.forwardRef<HTMLDivElement, SelectContentProps>(
  (
    {
      className,
      children,
      position = 'popper',
      side = 'bottom',
      sideOffset = 0,
      align = 'center',
      alignOffset = 0,
      ...props
    },
    ref,
  ) => (
    <BehaviorSelectContent
      ref={ref}
      alignItemWithTrigger={position === 'item-aligned'}
      side={side}
      sideOffset={sideOffset}
      align={align}
      alignOffset={alignOffset}
      className={cn(
        'relative z-50 min-w-32 overflow-hidden rounded-control border border-border bg-popover text-popover-foreground shadow-md data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
        // tw-animate's `animate-out` keeps `fill-mode: none`: the exit ends a frame
        // before the engine hides the popup, which repainted it at rest (full
        // opacity and scale) and read as the select reopening (as the sheet did
        // before #542). The exit holds its last keyframe until the popup is hidden.
        'data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:duration-150 data-closed:fill-mode-forwards',
        'motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none',
        position === 'popper' &&
          'flex flex-col select-popup-max data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1',
        className,
      )}
      listClassName={cn(
        'p-1',
        position === 'popper' && 'select-list-min scroll-fade-y min-h-0 w-full overflow-y-auto',
      )}
      {...props}
    >
      {children}
    </BehaviorSelectContent>
  ),
);
SelectContent.displayName = 'SelectContent';

const SelectItem = React.forwardRef<
  HTMLDivElement,
  Omit<BehaviorSelectItemProps, 'ref' | 'indicator' | 'indicatorClassName'>
>(({ className, children, ...props }, ref) => (
  <BehaviorSelectItem
    ref={ref}
    className={cn(
      'relative flex w-full cursor-default select-none items-center rounded-control py-1.5 pl-8 pr-2 text-sm outline-none focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50',
      className,
    )}
    indicatorClassName="absolute left-2 flex size-3.5 items-center justify-center"
    indicator={<Check className="size-4" />}
    {...props}
  >
    {children}
  </BehaviorSelectItem>
));
SelectItem.displayName = 'SelectItem';

export { Select, SelectGroup, SelectValue, SelectTrigger, SelectContent, SelectItem };
