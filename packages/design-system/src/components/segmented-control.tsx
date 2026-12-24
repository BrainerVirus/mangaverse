import * as React from 'react';
import {
  SegmentedControl as UiSdkSegmentedControl,
  SegmentedControlIndicator as UiSdkSegmentedControlIndicator,
  SegmentedControlItem as UiSdkSegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { cn } from '../lib/cn.js';
import { observeScrollEdges, SCROLL_EDGE_CUE, SCROLL_EDGE_PADDING } from './scroll-edge-cue.js';
import { buttonSizes, buttonVariants } from './ui/button-variants.js';

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  /** A count after a text label (unread chapters), in tabular figures; part of the option's name. */
  count?: number | undefined;
}

export interface SegmentedControlProps<T extends string> {
  /** The group's accessible name, e.g. "Library layout". */
  label: string;
  value: T;
  options: readonly SegmentedControlOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Keeps the options focusable but stops changes. */
  readOnly?: boolean;
  /** Which way the options run; arrow keys on both axes move between them either way. */
  orientation?: 'horizontal' | 'vertical';
  /** `stage` paints the reader-stage tones (separate tiles on a faint plate, the checked one inverted; no trough or moving pill). */
  tone?: 'default' | 'stage';
  /** Full width with equal columns (the trough spans its container). */
  fill?: boolean;
  /**
   * Full width, but no option gets narrower than its label: when they do not fit (large text, a
   * long translation) the trough scrolls sideways with the shared edge fade. Use it instead of
   * `fill` where labels carry text the layout cannot bound.
   */
  scroll?: boolean;
  /** `sm` is the 36px toolbar trough (44px on coarse pointers) that sits beside `SelectTrigger size="sm"`; `lg` is a 44px target that shows an option's icon beside its label. */
  size?: 'default' | 'sm' | 'lg';
  /** The checked option is a plain fill with no theme edge, as in the phone's sheets. */
  soft?: boolean;
  className?: string;
}

// m3: the pill glides by transform only (`translate`, standard 220ms on `ease-ink-out`); its size
// swaps to the new option's at once (DESIGN.md §5: never animate width or height; a `scale` would
// stretch the theme's edge and radius).
const INDICATOR_BASE =
  // oxlint-disable-next-line shadcn/no-arbitrary-values -- The indicator slides by transform only; there is no token for that property list.
  'pointer-events-none absolute left-0 top-0 h-(--segmented-control-indicator-height) w-(--segmented-control-indicator-width) translate-x-(--segmented-control-indicator-left) translate-y-(--segmented-control-indicator-top) transition-[translate] duration-standard ease-ink-out motion-reduce:transition-none not-data-[visible]:invisible data-[activation-direction=none]:transition-none';

const INDICATOR = cn(INDICATOR_BASE, 'rounded-btn edge bg-surface-raised shadow-sm');

/** The trough's own corner; `bg-surface` stands apart from the raised sheet behind it. */
const SOFT_INDICATOR = cn(INDICATOR_BASE, 'rounded-badge bg-surface shadow-sm');

const ITEM = cn(
  buttonVariants.ghost,
  buttonSizes.sm,
  'relative z-10 text-muted-foreground hover:text-foreground data-[checked]:text-foreground data-[checked]:hover:bg-transparent data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
);

// §7.6 — the stage tone is separate tiles, not a trough with a gliding pill: every option rests
// on a faint plate and the checked one inverts to a white fill. The ring is white with a dark
// offset, so it still shows on the checked (white) tile.
const STAGE_ITEM =
  'type-stage-label h-auto min-h-11 gap-1.5 rounded-stage-tile bg-stage-tile px-2 text-stage-foreground shadow-none hover:bg-stage-tile hover:text-stage-foreground data-[checked]:bg-stage-selected data-[checked]:text-stage-selected-foreground data-[checked]:hover:bg-stage-selected data-[checked]:hover:text-stage-selected-foreground focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-black/90 [&_svg]:size-4.5 data-[disabled]:opacity-100 pointer-coarse:min-h-11';

/** The fade sits on the frame; the 4px inset keeps the focus ring and the pill's shadow whole. */
function ScrollFrame({ children }: { children: React.ReactNode }) {
  const observe = React.useCallback((frame: HTMLDivElement | null) => {
    const scroller = frame?.firstElementChild;
    if (!(frame && scroller instanceof HTMLElement)) return undefined;
    return observeScrollEdges(scroller, { target: frame });
  }, []);
  return (
    <div
      ref={observe}
      data-slot="segmented-control-scroll"
      className={cn('-m-1 min-w-0', SCROLL_EDGE_CUE)}
    >
      <div
        className={cn(
          'overflow-x-auto overscroll-x-contain p-1 scrollbar-none',
          SCROLL_EDGE_PADDING,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * A tonal single-select group: one pill trough, one radio per option, and a raised
 * neutral pill that slides to the checked option, so the coral accent stays reserved
 * for primary actions. The behavior is UI SDK's segmented control: a radio group with
 * one tab stop and arrow keys between options.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  readOnly = false,
  orientation = 'horizontal',
  tone = 'default',
  fill = false,
  scroll = false,
  size = 'default',
  soft = false,
  className,
}: SegmentedControlProps<T>) {
  const stage = tone === 'stage';
  const control = (
    <UiSdkSegmentedControl<T>
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
      disabled={disabled}
      readOnly={readOnly}
      orientation={orientation}
      className={cn(
        'relative isolate data-[orientation=vertical]:flex-col',
        stage
          ? 'grid auto-cols-fr grid-flow-col gap-1'
          : cn(
              'gap-0.5 rounded-badge bg-muted p-0.5',
              scroll ? 'flex w-max min-w-full' : fill ? 'flex w-full' : 'inline-flex',
              size === 'sm' && 'pointer-coarse:p-0',
            ),
        stage && (fill ? 'w-full' : 'inline-grid'),
        // A disabled stage group dims as one, its checked tile included, so it never reads as active.
        stage && disabled && 'opacity-40',
        className,
      )}
    >
      {stage ? null : (
        <UiSdkSegmentedControlIndicator aria-hidden className={soft ? SOFT_INDICATOR : INDICATOR} />
      )}
      {options.map((option) => (
        <UiSdkSegmentedControlItem
          key={option.value}
          value={option.value}
          aria-label={option.count === undefined ? option.label : `${option.label} ${option.count}`}
          className={cn(
            ITEM,
            size === 'sm' && 'h-8 pointer-coarse:min-h-11',
            size === 'lg' && 'h-11 min-h-11 gap-1.5 px-3',
            stage && STAGE_ITEM,
            fill && !scroll && 'min-w-0 flex-1',
            // Equal columns while they fit; large text grows the option, never clips it.
            scroll && 'h-auto min-h-8 min-w-max flex-1 pointer-coarse:min-w-max',
            (stage || size === 'lg') && option.icon !== undefined && 'min-w-0',
          )}
        >
          {(stage || size === 'lg') && option.icon !== undefined ? (
            <>
              {option.icon}
              {/* Long localized labels wrap inside the tile instead of truncating mid-word. */}
              <span className="min-w-0 whitespace-normal text-center leading-tight">
                {option.label}
              </span>
            </>
          ) : (
            <>
              {option.icon ?? option.label}
              {option.count === undefined ? null : (
                <span className="type-meta tabular-nums">{option.count}</span>
              )}
            </>
          )}
        </UiSdkSegmentedControlItem>
      ))}
    </UiSdkSegmentedControl>
  );
  return scroll ? <ScrollFrame>{control}</ScrollFrame> : control;
}
