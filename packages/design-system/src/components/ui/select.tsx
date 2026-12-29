import * as React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@design-system/lib/cn.js';
import {
  Select as UiSdkSelect,
  SelectContent as UiSdkSelectContent,
  SelectGroup as UiSdkSelectGroup,
  SelectItem as UiSdkSelectItem,
  SelectItemIndicator as UiSdkSelectItemIndicator,
  SelectItemText as UiSdkSelectItemText,
  SelectList as UiSdkSelectList,
  SelectTrigger as UiSdkSelectTrigger,
  SelectValue as UiSdkSelectValue,
} from '@ui-sdk/react/select';
import { listAnnouncement, type ListAnnouncementLabels } from './list-announcement.js';
import { POPUP_PRESENCE } from './control-classes.js';

// The behavior engine (popup, listbox, keyboard, typeahead, selection) is UI
// SDK's select; the public family keeps its single-string API, class names and
// label logic.

/** One option the trigger can label before the list has ever opened. */
interface BehaviorSelectItemData {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean | undefined;
}

interface BehaviorSelectProps {
  readonly value?: string | null | undefined;
  readonly defaultValue?: string | null | undefined;
  /** Called with the chosen value only; clearing to nothing is not reported. */
  readonly onValueChange?: ((value: string) => void) | undefined;
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly disabled?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly required?: boolean | undefined;
  readonly name?: string | undefined;
  readonly form?: string | undefined;
  /** The options as data, so the trigger shows the selected label while closed. */
  readonly items?: readonly BehaviorSelectItemData[] | undefined;
  /** Screen-reader announcements for result counts and removed values; each defaults to English. */
  readonly labels?: ListAnnouncementLabels | undefined;
  /** `auto` (the default) opens the options as a bottom sheet on a small touch screen. */
  readonly presentation?: 'auto' | 'popover' | undefined;
  readonly children?: React.ReactNode;
}

function BehaviorSelect({
  value,
  defaultValue,
  onValueChange,
  open,
  defaultOpen,
  onOpenChange,
  disabled,
  readOnly,
  required,
  name,
  form,
  items,
  labels,
  presentation = 'auto',
  children,
}: BehaviorSelectProps) {
  return (
    <UiSdkSelect
      presentation={presentation}
      announcement={listAnnouncement(labels)}
      {...(value !== undefined ? { value } : {})}
      {...(defaultValue !== undefined ? { defaultValue } : {})}
      {...(open !== undefined ? { open } : {})}
      {...(defaultOpen !== undefined ? { defaultOpen } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(readOnly !== undefined ? { readOnly } : {})}
      {...(required !== undefined ? { required } : {})}
      {...(name !== undefined ? { name } : {})}
      {...(form !== undefined ? { form } : {})}
      {...(items !== undefined
        ? {
            items: items.map(({ value: itemValue, label, disabled: itemDisabled }) =>
              itemDisabled === true
                ? { value: itemValue, label, disabled: true }
                : { value: itemValue, label },
            ),
          }
        : {})}
      onValueChange={(next) => {
        // The public callback never received `null`; keep the narrower contract.
        if (typeof next === 'string') onValueChange?.(next);
      }}
      {...(onOpenChange !== undefined ? { onOpenChange: (next) => onOpenChange(next) } : {})}
    >
      {children}
    </UiSdkSelect>
  );
}

interface BehaviorSelectTriggerProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'defaultValue' | 'onChange' | 'onSelect'
> {
  readonly ref?: React.Ref<HTMLButtonElement> | undefined;
}

/** The combobox button that opens the list. */
function BehaviorSelectTrigger({
  disabled,
  className,
  style,
  children,
  ...props
}: BehaviorSelectTriggerProps) {
  return (
    <UiSdkSelectTrigger
      {...props}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      {children}
    </UiSdkSelectTrigger>
  );
}

interface BehaviorSelectValueProps extends Omit<
  React.HTMLAttributes<HTMLSpanElement>,
  'children' | 'defaultValue' | 'onChange' | 'onSelect'
> {
  readonly placeholder?: string | undefined;
  readonly ref?: React.Ref<HTMLSpanElement> | undefined;
}

/** The selected item's label, or the placeholder while nothing is selected. */
function BehaviorSelectValue({
  placeholder,
  className,
  style,
  ...props
}: BehaviorSelectValueProps) {
  return (
    <UiSdkSelectValue
      {...props}
      {...(placeholder !== undefined ? { placeholder } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    />
  );
}

interface BehaviorSelectContentProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'children'
> {
  readonly side?: 'top' | 'right' | 'bottom' | 'left' | undefined;
  readonly align?: 'start' | 'center' | 'end' | undefined;
  readonly sideOffset?: number | undefined;
  readonly alignOffset?: number | undefined;
  /** Places the selected item over the trigger, like a native select. */
  readonly alignItemWithTrigger?: boolean | undefined;
  /** Classes for the scrolling listbox inside the popup. */
  readonly listClassName?: string | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
  readonly children?: React.ReactNode;
}

/** The positioned popup, holding the listbox that scrolls. */
function BehaviorSelectContent({
  side,
  align,
  sideOffset,
  alignOffset,
  alignItemWithTrigger,
  className,
  listClassName,
  style,
  children,
  ...props
}: BehaviorSelectContentProps) {
  return (
    <UiSdkSelectContent
      {...props}
      {...(side !== undefined ? { side } : {})}
      {...(align !== undefined ? { align } : {})}
      {...(sideOffset !== undefined ? { sideOffset } : {})}
      {...(alignOffset !== undefined ? { alignOffset } : {})}
      {...(alignItemWithTrigger !== undefined ? { alignItemWithTrigger } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      <UiSdkSelectList {...(listClassName !== undefined ? { className: listClassName } : {})}>
        {children}
      </UiSdkSelectList>
    </UiSdkSelectContent>
  );
}

interface BehaviorSelectGroupProps {
  readonly className?: string | undefined;
  readonly children?: React.ReactNode;
}

/** Items that belong together; the listbox exposes it as a group. */
function BehaviorSelectGroup({ className, children }: BehaviorSelectGroupProps) {
  return (
    <UiSdkSelectGroup {...(className !== undefined ? { className } : {})}>
      {children}
    </UiSdkSelectGroup>
  );
}

interface BehaviorSelectItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'defaultValue' | 'onChange' | 'onSelect'
> {
  readonly value: string;
  readonly disabled?: boolean | undefined;
  /** Text the trigger shows and typeahead matches, when the children are not plain text. */
  readonly label?: string | undefined;
  /** A small picture before the text; decorative. */
  readonly media?: React.ReactNode;
  /** A second, quieter line under the text. */
  readonly description?: React.ReactNode;
  /** Shown at inline-end while this item is selected. */
  readonly indicator?: React.ReactNode;
  readonly indicatorClassName?: string | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** One option: its text, and the check at inline-end while it is selected. */
function BehaviorSelectItem({
  value,
  disabled,
  label,
  media,
  description,
  indicator,
  indicatorClassName,
  className,
  style,
  children,
  ...props
}: BehaviorSelectItemProps) {
  return (
    <UiSdkSelectItem
      {...props}
      value={value}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(label !== undefined ? { label } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
    >
      <span className={indicatorClassName}>
        <UiSdkSelectItemIndicator>{indicator}</UiSdkSelectItemIndicator>
      </span>
      {media === undefined ? null : (
        <span aria-hidden className="me-3 shrink-0">
          {media}
        </span>
      )}
      {description === undefined ? (
        <UiSdkSelectItemText>{children}</UiSdkSelectItemText>
      ) : (
        <span className="flex min-w-0 flex-col">
          <UiSdkSelectItemText>{children}</UiSdkSelectItemText>{' '}
          <span className="type-meta text-muted-foreground">{description}</span>
        </span>
      )}
    </UiSdkSelectItem>
  );
}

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

type SelectTriggerProps = Omit<BehaviorSelectTriggerProps, 'ref'> & {
  /** `sm` is the 36px toolbar trigger (44px on coarse pointers); `default` is 40px/44px. */
  size?: 'default' | 'sm';
  /**
   * `quiet` is a settings row's answer: the value and its chevron with no field around them, at
   * inline-end of the row that names it.
   */
  variant?: 'field' | 'quiet';
};

const TRIGGER_FIELD =
  'w-full justify-between edge bg-surface px-3 py-2 text-base md:pointer-fine:text-sm placeholder:text-muted-foreground ring-offset-background';
const TRIGGER_QUIET =
  'max-w-full justify-end gap-1 text-end type-body text-muted-foreground transition-colors hover:text-foreground aria-expanded:text-foreground ring-offset-background';

const SelectTrigger = React.forwardRef<HTMLButtonElement, SelectTriggerProps>(
  ({ className, children, size = 'default', variant = 'field', ...props }, ref) => (
    <BehaviorSelectTrigger
      ref={ref}
      className={cn(
        'flex items-center rounded-control pointer-coarse:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1',
        variant === 'quiet' ? TRIGGER_QUIET : TRIGGER_FIELD,
        size === 'sm' ? 'h-9' : 'h-10',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown aria-hidden className="size-4 shrink-0 opacity-50" />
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
        'relative z-50 min-w-32 overflow-hidden rounded-control edge bg-popover text-popover-foreground shadow-lg',
        POPUP_PRESENCE,
        position === 'popper' && 'flex flex-col select-popup-max',
        'select-sheet',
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
      'relative flex w-full cursor-default select-none items-center rounded-control py-1.5 ps-2 pe-9 text-sm outline-none focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50',
      className,
    )}
    indicatorClassName="absolute end-2.5 flex size-4 items-center justify-center"
    indicator={<Check className="size-4" />}
    {...props}
  >
    {children}
  </BehaviorSelectItem>
));
SelectItem.displayName = 'SelectItem';

export { Select, SelectGroup, SelectValue, SelectTrigger, SelectContent, SelectItem };
export type { SelectTriggerProps };
