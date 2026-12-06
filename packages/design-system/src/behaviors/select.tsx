import * as React from 'react';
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

/**
 * The only place the design system imports UI SDK's select entry. The public
 * `Select` family keeps its single-string API, class names and label logic;
 * this adapter owns the behavior engine (popup, listbox, keyboard, typeahead,
 * selection). A Base UI fallback or an SDK bump stays a one-file change.
 */

/** One option the trigger can label before the list has ever opened. */
export interface BehaviorSelectItemData {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean | undefined;
}

export interface BehaviorSelectProps {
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
  readonly children?: React.ReactNode;
}

export function BehaviorSelect({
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
  children,
}: BehaviorSelectProps) {
  return (
    <UiSdkSelect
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

export interface BehaviorSelectTriggerProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'defaultValue' | 'onChange' | 'onSelect'
> {
  readonly ref?: React.Ref<HTMLButtonElement> | undefined;
}

/** The combobox button that opens the list. */
export function BehaviorSelectTrigger({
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

export interface BehaviorSelectValueProps extends Omit<
  React.HTMLAttributes<HTMLSpanElement>,
  'children' | 'defaultValue' | 'onChange' | 'onSelect'
> {
  readonly placeholder?: string | undefined;
  readonly ref?: React.Ref<HTMLSpanElement> | undefined;
}

/** The selected item's label, or the placeholder while nothing is selected. */
export function BehaviorSelectValue({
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

export interface BehaviorSelectContentProps extends Omit<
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
export function BehaviorSelectContent({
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

export interface BehaviorSelectGroupProps {
  readonly className?: string | undefined;
  readonly children?: React.ReactNode;
}

/** Items that belong together; the listbox exposes it as a group. */
export function BehaviorSelectGroup({ className, children }: BehaviorSelectGroupProps) {
  return (
    <UiSdkSelectGroup {...(className !== undefined ? { className } : {})}>
      {children}
    </UiSdkSelectGroup>
  );
}

export interface BehaviorSelectItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'defaultValue' | 'onChange' | 'onSelect'
> {
  readonly value: string;
  readonly disabled?: boolean | undefined;
  /** Text the trigger shows and typeahead matches, when the children are not plain text. */
  readonly label?: string | undefined;
  /** Shown before the text while this item is selected. */
  readonly indicator?: React.ReactNode;
  readonly indicatorClassName?: string | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** One option: the selected check, then its text. */
export function BehaviorSelectItem({
  value,
  disabled,
  label,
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
      <UiSdkSelectItemText>{children}</UiSdkSelectItemText>
    </UiSdkSelectItem>
  );
}
