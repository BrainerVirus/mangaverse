import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import { mergeProps } from '@ui-sdk/react/primitive';
import {
  Tooltip as UiSdkTooltip,
  TooltipContent as UiSdkTooltipContent,
  TooltipTrigger as UiSdkTooltipTrigger,
} from '@ui-sdk/react/tooltip';

interface TooltipProps {
  /** Label revealed on hover and on keyboard focus. */
  content: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

// The behavior engine (hover and focus opening, Escape, the `role="tooltip"`
// association, placement) is UI SDK's tooltip; the public `Tooltip` keeps its
// `{ content, children, className }` API and its bubble classes.
interface BehaviorTooltipProps {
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

function BehaviorTooltip({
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

/** A natively disabled trigger gets no tooltip: it cannot take focus, so only a pointer could reveal it. */
function isDisabledTrigger(children: React.ReactNode): boolean {
  return React.isValidElement<{ disabled?: unknown }>(children) && children.props.disabled === true;
}

/**
 * A rail link is named by an `aria-label` that repeats the tooltip text. As a
 * description the tooltip would be read twice ("Library, link, Library"), so
 * let it name the trigger instead: the name stays the same text.
 */
function repeatsTriggerName(children: React.ReactNode, content: React.ReactNode): boolean {
  return (
    typeof content === 'string' &&
    React.isValidElement<{ 'aria-label'?: unknown }>(children) &&
    children.props['aria-label'] === content
  );
}

// The bubble is a real popup: hidden until the trigger is hovered or focused,
// and connected to it as its label or description. The trigger element is the
// child itself, so a button or link is never nested in another control.
// shortcut: right-edge placement only (the collapsed sidebar rail); add side variants
// when a consumer needs another edge.
const Tooltip = React.forwardRef<HTMLSpanElement, TooltipProps>(
  ({ className, content, children }, ref) => (
    <span ref={ref} className={cn('relative flex', className)}>
      <BehaviorTooltip
        content={content}
        side="right"
        sideOffset={8}
        delay={0}
        disabled={isDisabledTrigger(children)}
        type={repeatsTriggerName(children, content) ? 'label' : undefined}
        contentClassName="pointer-events-none z-50 whitespace-nowrap rounded-control bg-popover px-3 py-1.5 text-sm text-popover-foreground shadow-md transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0 data-instant:transition-none motion-reduce:transition-none"
      >
        {children}
      </BehaviorTooltip>
    </span>
  ),
);
Tooltip.displayName = 'Tooltip';

export { Tooltip };
