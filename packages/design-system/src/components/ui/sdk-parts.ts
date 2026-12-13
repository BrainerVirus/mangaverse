// Small adapters between the DS's React prop shapes and UI SDK parts, shared by the families built
// on the SDK (Menu, Popover, Combobox).
import * as React from 'react';
import { mergeProps } from '@ui-sdk/react/primitive';

/**
 * Drops the `undefined` values of passed-through DOM props: the engine's part props are exact
 * optionals (`className?: string | ((state) => string)`), so an explicit `undefined` from a React
 * HTML attribute type is not assignable.
 */
export function definedProps<Props extends object>(
  props: Props,
): { [Key in keyof Props]?: Exclude<Props[Key], undefined> } {
  return Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined)) as {
    [Key in keyof Props]?: Exclude<Props[Key], undefined>;
  };
}

/**
 * Renders the engine's part as the single child element (shadcn's `asChild`): the child keeps its
 * own element and styling and gains the part's handlers, ref, ids and aria. The SDK trigger's
 * `type="button"` is dropped so a child keeps whatever it declares.
 */
export function renderAsChild(child: React.ReactNode) {
  if (!React.isValidElement<Record<string, unknown>>(child)) return undefined;
  return ({ type: _type, ...partProps }: Record<string, unknown>) =>
    React.cloneElement(child, mergeProps(partProps, child.props));
}
