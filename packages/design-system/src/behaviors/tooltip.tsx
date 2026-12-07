import * as React from 'react';
import { mergeProps } from '@ui-sdk/react/primitive';
import {
  Tooltip as UiSdkTooltip,
  TooltipContent as UiSdkTooltipContent,
  TooltipTrigger as UiSdkTooltipTrigger,
} from '@ui-sdk/react/tooltip';

/**
 * The only place the design system imports UI SDK's tooltip entry. The public
 * `Tooltip` keeps its `{ content, children, className }` API and its bubble
 * classes; this adapter owns the behavior engine (hover and focus opening,
 * Escape, the `role="tooltip"` association, placement). A Base UI fallback or
 * an SDK bump stays a one-file change.
 */
export interface BehaviorTooltipProps {
  /** The text the tooltip shows. */
  readonly content: React.ReactNode;
  /**
   * The trigger. A single element is the trigger itself: the tooltip merges
   * its handlers, ref and `aria-describedby` into it, so a button or link stays
   * the same element and is never wrapped in another control. Anything else is
   * wrapped in a plain span trigger.
   */
  readonly children: React.ReactNode;
  readonly side?: 'top' | 'right' | 'bottom' | 'left' | undefined;
  readonly sideOffset?: number | undefined;
  /** Milliseconds the pointer rests on the trigger before the tooltip opens. */
  readonly delay?: number | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * Whether the tooltip names its trigger or describes it. By default it names
   * a trigger with no name of its own and describes any other.
   */
  readonly type?: 'label' | 'description' | undefined;
  readonly contentClassName?: string | undefined;
}

export function BehaviorTooltip({
  content,
  children,
  side,
  sideOffset,
  delay,
  disabled,
  type,
  contentClassName,
}: BehaviorTooltipProps) {
  const trigger: React.ReactElement<Record<string, unknown>> = React.isValidElement<
    Record<string, unknown>
  >(children) ? (
    children
  ) : (
    <span>{children}</span>
  );
  // The SDK's trigger part always sets `type="button"`, which is wrong on a
  // link or a span and would turn a typeless button's default into a different
  // one. Drop it and keep whatever the child itself declares; everything else
  // (handlers, ref, ids, aria) merges as the SDK's own `render` element would.
  const renderTrigger = ({ type: _type, ...partProps }: Record<string, unknown>) =>
    React.cloneElement(trigger, mergeProps(partProps, trigger.props));
  return (
    <UiSdkTooltip
      {...(delay !== undefined ? { delay } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(type !== undefined ? { type } : {})}
    >
      <UiSdkTooltipTrigger render={renderTrigger} />
      <UiSdkTooltipContent
        {...(side !== undefined ? { side } : {})}
        {...(sideOffset !== undefined ? { sideOffset } : {})}
        {...(contentClassName !== undefined ? { className: contentClassName } : {})}
      >
        {content}
      </UiSdkTooltipContent>
    </UiSdkTooltip>
  );
}
