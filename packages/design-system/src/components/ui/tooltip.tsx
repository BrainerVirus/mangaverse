import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import { BehaviorTooltip } from '../../behaviors/tooltip.js';

interface TooltipProps {
  /** Label revealed on hover and on keyboard focus. */
  content: React.ReactNode;
  children: React.ReactNode;
  className?: string;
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
