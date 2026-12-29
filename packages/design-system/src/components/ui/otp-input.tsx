import * as React from 'react';
import {
  OTPInput as UiSdkOTPInput,
  OTPInputGroup,
  OTPInputSeparator,
  OTPInputSlot,
  type OTPInputPattern,
} from '@ui-sdk/react/otp-input';
import { cn } from '@design-system/lib/cn.js';
import { useReducedMotion } from '@design-system/motion/hooks/use-reduced-motion.js';

interface OTPInputProps {
  /** How many characters the code has; one slot each. */
  maxLength?: number;
  /** Which characters it accepts. Anything else typed or pasted is dropped. */
  pattern?: OTPInputPattern;
  /** Splits the slots into runs of this size with a dash between them, like `123-456`. */
  groupSize?: number;
  value?: string;
  defaultValue?: string;
  /** Every change: typing, deleting, paste, undo, reset. */
  onValueChange?: (value: string) => void;
  /** Runs only when a change fills every slot, with the whole code. A partial code never reaches it. */
  onValueCommit?: (value: string) => void;
  /** Marks the code rejected (`aria-invalid`); pair it with `aria-describedby` for the message. */
  invalid?: boolean;
  name?: string;
  form?: string;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-busy'?: boolean;
}

const slotClassName = cn(
  // Container-query sized: the six slots share the field's inline size equally and keep
  // a 5:6 portrait shape, capped at 64px, so they never wrap at a narrow card (~280px).
  'relative flex aspect-5/6 max-h-16 min-w-0 items-center justify-center rounded-control edge bg-surface font-mono text-lg transition-colors @xs:text-xl @sm:text-2xl motion-reduce:transition-none',
  'data-active:ring-2',
  'data-disabled:opacity-50',
  // The fake caret: the real one is hidden under the slots.
  'data-fake-caret:after:absolute data-fake-caret:after:h-5 data-fake-caret:after:w-px data-fake-caret:after:bg-foreground',
);

// The normal slot states, kept out of the invalid branch: two same-specificity utilities for
// the same property resolve by CSS order, not class-list order, so an invalid slot must not
// carry both the normal and destructive state colours.
const slotStatesClassName = cn(
  'text-foreground',
  'data-filled:border-muted-foreground',
  'data-active:border-ring data-active:ring-ring',
  'group-data-complete/otp:border-primary',
);

// A rejected code stays destructive in every slot state: filled, active and complete.
const invalidSlotClassName = cn(
  'text-destructive',
  'border-destructive data-invalid:border-destructive',
  'data-filled:border-destructive',
  'data-active:border-destructive data-active:ring-destructive',
  'group-data-complete/otp:border-destructive',
);

/** Slot indexes cut into runs of `size`, so a separator can sit between them. */
function groupsOf(length: number, size: number): number[][] {
  const step = size > 0 ? size : length;
  const groups: number[][] = [];
  for (let start = 0; start < length; start += step) {
    groups.push(
      Array.from({ length: Math.min(step, length - start) }, (_, offset) => start + offset),
    );
  }
  return groups;
}

/**
 * A one-time code over one native input (`autocomplete="one-time-code"`), drawn
 * as a slot per character. Paste and autofill fill every slot; a partial code
 * fails the input's length validation, and `onValueCommit` only sees a full one.
 */
function OTPInput({
  maxLength = 6,
  pattern = 'digits',
  groupSize = 0,
  value,
  defaultValue,
  onValueChange,
  onValueCommit,
  invalid = false,
  className,
  ...props
}: OTPInputProps) {
  const reducedMotion = useReducedMotion();
  const caret = reducedMotion ? '' : 'data-fake-caret:after:animate-blink';
  const groups = groupsOf(maxLength, groupSize);

  return (
    <UiSdkOTPInput
      {...props}
      maxLength={maxLength}
      pattern={pattern}
      autoComplete="one-time-code"
      {...(value !== undefined ? { value } : {})}
      {...(defaultValue !== undefined ? { defaultValue } : {})}
      {...(invalid ? { 'aria-invalid': true } : {})}
      onValueChange={(next) => onValueChange?.(next)}
      onValueCommit={(next) => onValueCommit?.(next)}
      className={cn(
        'group/otp @container flex w-full max-w-full items-center gap-1 text-base @xs:gap-1.5 @sm:gap-2',
        className,
      )}
    >
      {groups.map((group, groupIndex) => (
        <React.Fragment key={group[0]}>
          {groupIndex > 0 ? (
            <OTPInputSeparator className="flex items-center text-muted-foreground">
              <span aria-hidden="true">-</span>
            </OTPInputSeparator>
          ) : null}
          <OTPInputGroup className="grid min-w-0 flex-1 grid-flow-col auto-cols-fr gap-1 @xs:gap-1.5 @sm:gap-2">
            {group.map((index) => (
              <OTPInputSlot
                key={index}
                index={index}
                data-invalid={invalid ? 'true' : undefined}
                className={cn(
                  slotClassName,
                  caret,
                  invalid ? invalidSlotClassName : slotStatesClassName,
                )}
              />
            ))}
          </OTPInputGroup>
        </React.Fragment>
      ))}
    </UiSdkOTPInput>
  );
}

export { OTPInput, type OTPInputProps };
