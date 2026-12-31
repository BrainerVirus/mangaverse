import { cn } from '@design-system/lib/cn.js';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import {
  Slider as UiSdkSlider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue,
  type SliderOptions,
} from '@ui-sdk/react/slider';
import { useRef, type Ref } from 'react';
import { sliderFollow } from '../../motion/shell/slider-follow.js';
import { getReducedMotionPreference } from '../../motion/utils/reduced-motion-preference.js';

/**
 * The only place the design system imports UI SDK's slider entries. This
 * component owns the behavior engine (thumb input, pointer drag, keyboard and
 * the agent action) and the field wiring that names the thumb; the public
 * `Slider` keeps its styling and label API, so a Base UI fallback or an SDK
 * bump stays a one-file change.
 */
interface SliderProps {
  /** The visible label; it also names the slider. */
  readonly label: string;
  /** Optional longer name when nearby sliders repeat a short visible label. */
  readonly 'aria-label'?: string | undefined;
  readonly 'aria-describedby'?: string | undefined;
  /** Identifies the field wrapper, not the thumb's SDK-owned input. */
  readonly id?: string;
  readonly className?: string;
  readonly ref?: Ref<HTMLDivElement>;
  readonly disabled?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly value?: number;
  readonly defaultValue?: number;
  readonly name?: string;
  readonly form?: string;
  readonly required?: boolean;
  readonly readOnly?: boolean;
  readonly format?: (value: number) => string;
  /** A display override when the visible readout represents more than the slider's value; it also becomes the accessible value text. */
  readonly valueText?: string | undefined;
  /** `stage` reads the value in the reader stage ink, for the stage sheet (§7.6). */
  readonly valueTone?: 'default' | 'glass' | 'stage';
  /** Hides the label and value row visually (the caller shows them elsewhere); both still name the slider. */
  readonly hideLabel?: boolean;
  /** `stage` paints the track, fill and thumb from the reader stage tokens (§7.6). */
  readonly tone?: 'default' | 'stage';
  readonly onValueChange?: (value: number) => void;
  /** A pointer or assistive-technology edit ended; keyboard steps save through the caller's debounce. */
  readonly onValueCommit?: ((value: number) => void) | undefined;
  /**
   * The browser took the touch to scroll the page, so the edit never happened. By default the value
   * at the press comes back through `onValueChange`; a caller whose value cannot be put back that way
   * (a colour channel that changed the others) restores it here instead. The handler that runs is
   * the one the slider had at the press, so it can put back what it closed over.
   */
  readonly onValueCancel?: (() => void) | undefined;
  /** Letting go of an arrow key commits too, for a caller with no debounce of its own. */
  readonly commitKeys?: boolean;
}

function SliderLabelRow({
  label,
  accessibleLabel,
  valueText,
  format,
  valueTone,
  hidden,
}: {
  readonly hidden: boolean;
  readonly label: string;
  readonly accessibleLabel: string;
  readonly valueText: string | undefined;
  readonly format: ((value: number) => string) | undefined;
  readonly valueTone: 'default' | 'glass' | 'stage';
}) {
  return (
    <div className={cn('flex items-center justify-between gap-4', hidden && 'sr-only')}>
      <FieldLabel className="type-label data-[disabled]:cursor-not-allowed data-[disabled]:opacity-70">
        {accessibleLabel === label ? (
          label
        ) : (
          <>
            <span aria-hidden>{label}</span>
            <span className="sr-only">{accessibleLabel}</span>
          </>
        )}
      </FieldLabel>
      {format === undefined && valueText === undefined ? null : (
        <SliderValue
          className={cn(
            'text-sm tabular-nums',
            valueTone === 'stage'
              ? 'text-stage-muted-foreground'
              : valueTone === 'glass'
                ? 'text-glass-muted-foreground'
                : 'text-muted-foreground',
          )}
          aria-hidden
        >
          {valueText}
        </SliderValue>
      )}
    </div>
  );
}

interface SliderOptionInputs {
  readonly value: number | undefined;
  readonly defaultValue: number | undefined;
  readonly min: number | undefined;
  readonly max: number | undefined;
  readonly step: number | undefined;
  readonly name: string | undefined;
  readonly form: string | undefined;
  readonly format: ((value: number) => string) | undefined;
  readonly valueText: string | undefined;
  readonly disabled: boolean | undefined;
  readonly required: boolean | undefined;
  readonly readOnly: boolean | undefined;
}

/** The SDK's exact-optional props accept no `undefined`, so each one is omitted instead. */
function sliderOptions({
  value,
  defaultValue,
  min,
  max,
  step,
  name,
  form,
  format,
  valueText,
  disabled,
  required,
  readOnly,
}: SliderOptionInputs): SliderOptions<number> {
  const accessibleFormat = valueText === undefined ? format : () => valueText;
  return {
    min: min ?? 0,
    max: max ?? 100,
    step: step ?? 1,
    disabled: disabled ?? false,
    required: required ?? false,
    readOnly: readOnly ?? false,
    ...(value === undefined ? {} : { value }),
    ...(defaultValue === undefined ? {} : { defaultValue }),
    ...(name === undefined ? {} : { name }),
    ...(form === undefined ? {} : { form }),
    ...(accessibleFormat === undefined ? {} : { format: accessibleFormat }),
  };
}

export function Slider({
  label,
  'aria-label': accessibleLabel,
  'aria-describedby': describedBy,
  id,
  className,
  ref,
  disabled,
  value,
  defaultValue,
  min,
  max,
  step,
  name,
  form,
  required,
  readOnly,
  format,
  valueText,
  valueTone = 'default',
  hideLabel = false,
  tone = 'default',
  onValueChange,
  onValueCommit,
  onValueCancel,
  commitKeys = false,
}: SliderProps) {
  const pressedAt = useRef({ value, onValueCancel });
  return (
    <Field
      onPointerDownCapture={() => {
        pressedAt.current = { value, onValueCancel };
      }}
      className={cn('w-full', className)}
      {...(id === undefined ? {} : { id })}
      {...(ref === undefined ? {} : { ref })}
      disabled={disabled ?? false}
    >
      <UiSdkSlider<number>
        className="grid gap-2"
        thumbAlignment="edge"
        {...sliderOptions({
          value,
          defaultValue,
          min,
          max,
          step,
          name,
          form,
          format,
          valueText,
          disabled,
          required,
          readOnly,
        })}
        onValueChange={(next) => onValueChange?.(next)}
        onValueCommit={(next, details) => {
          // The browser took the touch to scroll the page: the finger was only passing over.
          if (details.event?.type === 'pointercancel') {
            const pressed = pressedAt.current;
            if (pressed.onValueCancel !== undefined) pressed.onValueCancel();
            else if (pressed.value !== undefined) onValueChange?.(pressed.value);
            return;
          }
          // A stepped key commits on key-up, but the old native slider saved a
          // keyboard run through the settings debounce, not one write per key.
          if (commitKeys || details.reason !== 'step-key') onValueCommit?.(next);
        }}
      >
        <SliderLabelRow
          label={label}
          accessibleLabel={accessibleLabel ?? label}
          valueText={valueText}
          format={format}
          valueTone={valueTone}
          hidden={hideLabel}
        />
        <SliderControl
          onPointerDown={(event) => {
            if (event.button !== 0 || disabled === true || readOnly === true) return;
            sliderFollow(event.currentTarget, event, {
              reducedMotion: getReducedMotionPreference(),
            });
          }}
          className="flex min-h-6 cursor-pointer items-center data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50"
        >
          <SliderTrack className={cn('slider-track', tone === 'stage' && 'slider-track-stage')}>
            {/* Ink, not the ring colour: on themes whose ring is a mid-tone edge the ring fill
                sat at 1.9:1 on the trough, ink clears 7.3:1 in all seven themes. */}
            <SliderIndicator
              className={cn(
                'pointer-events-none rounded-badge',
                tone === 'stage' ? 'bg-stage-foreground' : 'bg-foreground',
              )}
            />
            {/* The thumb wears the theme's control edge and first elevation step (DESIGN.md
                §2.6). Rotated a quarter turn, a pill badge radius stays a disc while a square
                one (Sumi & Tone) becomes the board's seal diamond. */}
            <SliderThumb
              className={cn(
                'size-5 rotate-45 rounded-badge shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2',
                tone === 'stage'
                  ? 'bg-stage-selected has-focus-visible:outline-stage-foreground'
                  : 'edge bg-primary has-focus-visible:outline-ring',
              )}
              {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
            />
          </SliderTrack>
        </SliderControl>
      </UiSdkSlider>
    </Field>
  );
}
