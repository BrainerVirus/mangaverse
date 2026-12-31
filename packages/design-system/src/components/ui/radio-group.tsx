import * as React from 'react';
import {
  Radio as UiSdkRadio,
  RadioGroup as UiSdkRadioGroup,
  RadioIndicator,
} from '@ui-sdk/react/radio';
import { cn } from '@design-system/lib/cn.js';

type RadioGroupBaseProps<T extends string> = Parameters<typeof UiSdkRadioGroup<T>>[0];
type RadioGroupProps<T extends string> = RadioGroupBaseProps<T> & {
  /** `tiles` lays stage `RadioCard`s out as three columns with a 6px gap (the reader's Fit tiles). */
  layout?: 'stack' | 'tiles';
};

/**
 * One choice from a set. `value` is `T | null`; `null` checks nothing. The group is one tab stop
 * and arrow keys move and check, skipping disabled radios.
 */
function RadioGroup<T extends string = string>({
  className,
  layout = 'stack',
  ...props
}: RadioGroupProps<T>) {
  const base = layout === 'tiles' ? 'grid grid-cols-3 gap-1.5' : 'flex flex-col gap-3';
  return (
    <UiSdkRadioGroup<T>
      {...props}
      className={typeof className === 'function' ? className : cn(base, className)}
    />
  );
}

type UiSdkRadioProps = React.ComponentProps<typeof UiSdkRadio>;

interface RadioProps extends Omit<UiSdkRadioProps, 'children' | 'className'> {
  className?: string;
  /** `dot` (default) scales a dot in; `check` fills the ring and stamps a check glyph, the
   * `RadioCard` cue that never relies on colour alone (DESIGN.md §3.5). */
  indicator?: 'dot' | 'check';
  /** `stage` paints the reader-stage plate tones. */
  tone?: 'default' | 'stage';
  /** `ring` (default) draws the control edge; `badge` is a bare corner slot for the check cue. */
  appearance?: 'ring' | 'badge';
}

// Drawn at 20px; a coarse pointer gets its 44px target from the invisible `after` layer rather
// than the global button floor, which would stretch the circle.
// The ring is the theme's control edge (DESIGN.md §2.6) in every state, and the dot carries a
// hairline of the same ink, so a pale primary dot still reads against the paper.
const radioClassName =
  'peer relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors after:absolute after:-inset-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none pointer-coarse:min-h-0 pointer-coarse:min-w-0 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-readonly:cursor-default';

const ringClassName = 'edge bg-surface';

// A card's choice cue is a corner check badge that appears when checked; at rest there is no
// circle, so a card never shows a floating radio. The card owns the focus ring.
const badgeClassName =
  'absolute end-3 top-3 border-0 bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0';

const stageRadioClassName =
  'border-stage-muted-foreground bg-stage-tile focus-visible:ring-stage-foreground focus-visible:ring-offset-0';

// A stage tile is the whole target and shows its choice by the inverted fill, as the approved
// frames do: the native radio stays in the tab order and the accessibility tree but paints nothing.
const stageTileRadioClassName = 'absolute inset-0 size-full rounded-control opacity-0 after:hidden';

const indicatorClassName =
  'block size-2.5 rounded-full border border-edge bg-primary transition-transform duration-150 ease-out motion-reduce:transition-none data-starting-style:scale-0 data-ending-style:scale-0';

const stageIndicatorClassName =
  'block size-2.5 rounded-full border border-stage-selected-foreground bg-stage-selected-foreground transition-transform duration-150 ease-out motion-reduce:transition-none data-starting-style:scale-0 data-ending-style:scale-0';

// A small token, so it may land with the `stamp` overshoot (DESIGN.md §5, at most 6%).
const checkIndicatorClassName =
  'flex size-full items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform duration-micro ease-stamp motion-reduce:transition-none data-starting-style:scale-0 data-ending-style:scale-0';

const stageCheckIndicatorClassName =
  'flex size-full items-center justify-center rounded-full bg-stage-selected-foreground text-stage-selected transition-transform duration-micro ease-stamp motion-reduce:transition-none data-starting-style:scale-0 data-ending-style:scale-0';

/** A radio drawn as a ring with a dot; wrap it and its text in a `<label>` to name it. */
function Radio({
  className,
  indicator = 'dot',
  tone = 'default',
  appearance = 'ring',
  ...props
}: RadioProps) {
  return (
    <UiSdkRadio
      {...props}
      className={cn(
        radioClassName,
        appearance === 'badge' ? badgeClassName : ringClassName,
        tone === 'stage' && stageRadioClassName,
        className,
      )}
    >
      {indicator === 'check' ? (
        <RadioIndicator
          className={tone === 'stage' ? stageCheckIndicatorClassName : checkIndicatorClassName}
        >
          {/* The set's `Check`, inline so the registry item keeps no icon dependency. */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-3"
          >
            <path d="m5 12.5 4.6 4.6L19.5 7" />
          </svg>
        </RadioIndicator>
      ) : (
        <RadioIndicator
          className={tone === 'stage' ? stageIndicatorClassName : indicatorClassName}
        />
      )}
    </UiSdkRadio>
  );
}

interface RadioCardProps {
  value: string;
  disabled?: boolean;
  className?: string;
  /** `stage` paints the reader-stage glass plate tiles (min-h-17, icon over label, centred, the
   * checked tile an inverted fill, no visible radio circle). */
  tone?: 'default' | 'stage';
  /**
   * Drop the resting card edge and elevation so the cards sit flat inside an existing settings
   * card as the row's choices (the checked tint and ring still mark the choice).
   */
  flat?: boolean;
  /** The card's title and description; they name the radio. */
  children: React.ReactNode;
}

/**
 * A choice card: the whole label is the target, and the card follows the radio inside it
 * through `:has()` (checked fill, ring, focus ring), so it needs no extra state. It rests as an
 * interactive surface (the theme's edge and ink offset); on a fine pointer hover steps the
 * offset up; checked takes the soft primary fill, the primary ring, the raised offset and a
 * corner check badge, so selection never rests on colour alone. Below 240px card width a
 * horizontal icon + text child stacks vertically. Shadow steps swap instantly.
 */
function RadioCard({
  value,
  disabled,
  className,
  tone = 'default',
  flat = false,
  children,
}: RadioCardProps) {
  const stage = tone === 'stage';
  const flatCard = flat && !stage;
  return (
    <label
      className={cn(
        '@container/radio-card relative flex cursor-pointer items-center gap-3 rounded-box p-4 pe-11 text-card-foreground transition-colors duration-quick ease-ink-out motion-reduce:transition-none pointer-coarse:min-h-11 has-data-checked:text-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2 has-focus-visible:ring-offset-background has-data-disabled:cursor-not-allowed has-data-disabled:opacity-50',
        !stage &&
          !flatCard &&
          'edge bg-card shadow-sm not-has-data-disabled:pointer-fine:hover:shadow-md',
        flatCard && 'min-h-11 px-3 py-2.5 pe-9 hover:bg-muted/40',
        !stage &&
          cn(
            'has-data-checked:bg-primary-soft has-data-checked:ring-2 has-data-checked:ring-primary',
            !flatCard && 'has-data-checked:shadow-md',
          ),
        stage &&
          // §7.6: a separate tile on the faint plate; the checked tile inverts to white with black
          // text. The ring is white with a dark offset so it shows on the white checked tile.
          'type-meta font-semibold min-h-17 flex-col justify-center gap-1.5 rounded-stage-tile border-0 bg-stage-tile p-2 text-center text-stage-foreground shadow-none hover:bg-stage-tile has-data-checked:bg-stage-selected has-data-checked:text-stage-selected-foreground has-data-checked:hover:bg-stage-selected has-data-checked:shadow-none has-focus-visible:ring-stage-foreground has-focus-visible:ring-offset-black/90 pe-2 pointer-coarse:min-h-17 [&_svg]:size-6',
        className,
      )}
    >
      <span
        className={cn(
          'flex min-w-0 flex-col gap-1',
          stage
            ? 'items-center'
            : 'flex-1 @max-[240px]/radio-card:[&>span]:flex-col @max-[240px]/radio-card:[&>span]:items-start',
        )}
      >
        {children}
      </span>
      <Radio
        value={value}
        indicator="check"
        {...(stage
          ? { tone: 'stage', className: stageTileRadioClassName }
          : { appearance: 'badge' as const })}
        {...(disabled !== undefined ? { disabled } : {})}
      />
    </label>
  );
}

export { Radio, RadioCard, RadioGroup };
export type { RadioCardProps, RadioGroupProps, RadioProps };
