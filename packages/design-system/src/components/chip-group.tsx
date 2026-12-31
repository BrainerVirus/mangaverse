import * as React from 'react';
import { Check, Minus, Plus } from '../icons/index.js';
import {
  SegmentedControl as UiSdkSegmentedControl,
  SegmentedControlItem as UiSdkSegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { Toggle as UiSdkToggle, ToggleGroup as UiSdkToggleGroup } from '@ui-sdk/react/toggle';
import { cn } from '../lib/cn.js';
import { observeScrollEdges, SCROLL_EDGE_CUE, SCROLL_EDGE_PADDING } from './scroll-edge-cue.js';

/**
 * N7 ChipGroup: filter chips with **one tab stop** and arrow keys between chips. Single
 * selection is UI SDK's segmented control (a radio group); multiple and tri-state are UI SDK's
 * toggle group (pressed buttons), after shadcn's `toggle-group`.
 */

export type ChipTriState = 'include' | 'exclude';

type ChipGroupSelection =
  | {
      readonly selection: 'single';
      /** The chosen chip; `null` is the pinned "All" chip (or nothing, without one). */
      readonly value: string | null;
      readonly onValueChange: (value: string | null) => void;
    }
  | {
      readonly selection: 'multiple';
      /** The pressed chips; empty is the pinned "All" chip. */
      readonly value: readonly string[];
      readonly onValueChange: (value: string[]) => void;
    }
  | {
      readonly selection: 'tri-state';
      /** Tags to include (+) or exclude (−); a press cycles off → include → exclude → off. */
      readonly value: Readonly<Record<string, ChipTriState>>;
      readonly onValueChange: (value: Record<string, ChipTriState>) => void;
    };

export type ChipGroupProps = ChipGroupSelection & {
  /** The group's accessible name, e.g. "Categories". */
  readonly label: string;
  /** `wrap` flows onto more lines; `scroll` keeps one line with the shared edge-fade cues. */
  readonly layout?: 'wrap' | 'scroll' | undefined;
  /**
   * A pinned "All" chip ahead of the others (it never scrolls away). It is chosen while nothing
   * else is, and choosing it clears the selection.
   */
  readonly all?: { readonly label: string; readonly count?: number | undefined } | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: React.ReactNode;
};

/** The pinned chip's internal value; callers see `null` / `[]` / `{}` instead. */
const ALL = '\u0000all';

type ChipState = 'off' | 'on' | ChipTriState;

interface ChipGroupContextValue {
  readonly selection: ChipGroupSelection['selection'];
  readonly stateOf: (value: string) => ChipState;
}

const ChipGroupContext = React.createContext<ChipGroupContextValue | null>(null);

const CHIP_STATE: Record<ChipState, string> = {
  off: 'bg-surface text-foreground hover:bg-accent hover:text-accent-foreground',
  on: 'bg-primary text-primary-foreground',
  include: 'bg-primary text-primary-foreground',
  // Excluded reads as inverse ink, not a second red: in themes whose primary is red (Hanko Pop)
  // include and exclude would otherwise differ only by their glyph.
  exclude: 'bg-foreground text-background',
};

// m1: chips stamp on press (`press-stamp`, which also eases the fill change over `micro`).
const CHIP =
  'group/chip inline-flex h-9 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-badge border border-edge px-3 type-label press-stamp pointer-coarse:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0';

// The glyph arrives with the `stamp` curve (a small token may overshoot ≤6%); reduced motion
// shows it at once.
const GLYPH = 'motion-safe:animate-in motion-safe:zoom-in-75 duration-micro ease-stamp';

const GLYPH_OF: Record<ChipState, React.ReactNode> = {
  off: null,
  on: <Check aria-hidden className={GLYPH} />,
  include: <Plus aria-hidden className={GLYPH} />,
  exclude: <Minus aria-hidden className={GLYPH} />,
};

/**
 * Screen readers hear a pressed chip; tri-state chips also say which way, through the chip's
 * name (a visually hidden span would be read as a separate word: "Romance , included").
 */
const SPOKEN_STATE: Partial<Record<ChipState, string>> = {
  include: ', included',
  exclude: ', excluded',
};

function ChipBody({
  state,
  count,
  children,
}: {
  state: ChipState;
  count: number | undefined;
  children: React.ReactNode;
}) {
  return (
    <>
      <span>{children}</span>
      {count === undefined ? null : (
        <span className={cn('tabular-nums', state === 'off' ? 'text-muted-foreground' : undefined)}>
          {count}
        </span>
      )}
      {GLYPH_OF[state]}
    </>
  );
}

export interface ChipProps {
  readonly value: string;
  /** A count suffix, e.g. titles in a category, in tabular figures. */
  readonly count?: number | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  /** Every press, also of the chosen chip, which the group's `onValueChange` leaves out. */
  readonly onClick?: (() => void) | undefined;
  readonly children: React.ReactNode;
}

/** One chip inside a {@link ChipGroup}; the group owns its state and focus. */
export function Chip({ value, count, disabled, className, onClick, children }: ChipProps) {
  const group = React.useContext(ChipGroupContext);
  if (group === null) throw new Error('Chip must be rendered inside a ChipGroup.');
  const state = group.stateOf(value);
  const classes = cn(CHIP, CHIP_STATE[state], className);
  const spoken = SPOKEN_STATE[state];
  const named =
    spoken === undefined || typeof children !== 'string'
      ? {}
      : { 'aria-label': `${children}${count === undefined ? '' : ` ${count}`}${spoken}` };
  const body = (
    <ChipBody state={state} count={count}>
      {children}
    </ChipBody>
  );
  if (group.selection === 'single') {
    return (
      <UiSdkSegmentedControlItem
        value={value}
        data-slot="chip"
        data-state={state}
        {...named}
        {...(disabled !== undefined ? { disabled } : {})}
        {...(onClick !== undefined ? { onClick } : {})}
        className={classes}
      >
        {body}
      </UiSdkSegmentedControlItem>
    );
  }
  return (
    <UiSdkToggle
      value={value}
      data-slot="chip"
      data-state={state}
      {...named}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(onClick !== undefined ? { onClick } : {})}
      className={classes}
    >
      {body}
    </UiSdkToggle>
  );
}

function ScrollRow({ children }: { children: React.ReactNode }) {
  const observe = React.useCallback((frame: HTMLDivElement | null) => {
    const scroller = frame?.firstElementChild;
    if (!(frame && scroller instanceof HTMLElement)) return undefined;
    return observeScrollEdges(scroller, { target: frame });
  }, []);
  return (
    <div
      ref={observe}
      data-slot="chip-group-scroll"
      className={cn('-m-1 min-w-0 flex-1', SCROLL_EDGE_CUE)}
    >
      <div
        className={cn(
          'flex snap-x snap-proximity gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain p-1 scrollbar-none touch-pan-x touch-pan-y',
          SCROLL_EDGE_PADDING,
        )}
      >
        {children}
      </div>
    </div>
  );
}

function stateReader(props: ChipGroupSelection): (value: string) => ChipState {
  if (props.selection === 'single') {
    const chosen = props.value ?? ALL;
    return (value) => (chosen === value ? 'on' : 'off');
  }
  if (props.selection === 'multiple') {
    const pressed = new Set(props.value);
    return (value) => ((value === ALL ? pressed.size === 0 : pressed.has(value)) ? 'on' : 'off');
  }
  const tags = props.value;
  return (value) =>
    value === ALL ? (Object.keys(tags).length === 0 ? 'on' : 'off') : (tags[value] ?? 'off');
}

/** The next tri-state value after the group asks for `next` (one chip toggled). */
function cycleTriState(
  current: Readonly<Record<string, ChipTriState>>,
  pressedBefore: readonly string[],
  next: readonly string[],
): Record<string, ChipTriState> {
  const before = new Set(pressedBefore);
  const after = new Set(next);
  const toggled =
    next.find((value) => !before.has(value)) ?? pressedBefore.find((value) => !after.has(value));
  if (toggled === undefined) return { ...current };
  if (toggled === ALL) return {};
  const { [toggled]: was, ...rest } = current;
  if (was === undefined) return { ...rest, [toggled]: 'include' };
  if (was === 'include') return { ...rest, [toggled]: 'exclude' };
  return rest;
}

/**
 * Chips in a row: `rounded-badge`, a 1px edge, `type-label`, 36px tall (44px on a coarse
 * pointer). A chosen chip fills with the primary role and shows a check; tri-state chips show
 * + or − instead. Tab reaches the group once; arrow keys, Home and End move between chips.
 */
export function ChipGroup(props: ChipGroupProps) {
  const { label, layout = 'wrap', all, disabled, className, children } = props;
  const { selection, value } = props;
  const context = React.useMemo<ChipGroupContextValue>(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `selection` and `value` come from the same props object, so they stay one union member.
    () => ({ selection, stateOf: stateReader({ selection, value } as ChipGroupSelection) }),
    [selection, value],
  );
  const pinned =
    all === undefined ? null : (
      <Chip value={ALL} count={all.count}>
        {all.label}
      </Chip>
    );
  const chips =
    layout === 'scroll' ? (
      <>
        {pinned}
        <ScrollRow>{children}</ScrollRow>
      </>
    ) : (
      <>
        {pinned}
        {children}
      </>
    );
  const rootClass = cn(
    'flex min-w-0 gap-2',
    layout === 'scroll' ? 'items-center' : 'flex-wrap',
    className,
  );

  if (props.selection === 'single') {
    const { onValueChange } = props;
    return (
      <ChipGroupContext.Provider value={context}>
        <UiSdkSegmentedControl
          aria-label={label}
          data-slot="chip-group"
          data-layout={layout}
          value={props.value ?? (all === undefined ? null : ALL)}
          onValueChange={(next) => {
            if (next === null) return;
            onValueChange(next === ALL ? null : next);
          }}
          {...(disabled !== undefined ? { disabled } : {})}
          className={rootClass}
        >
          {chips}
        </UiSdkSegmentedControl>
      </ChipGroupContext.Provider>
    );
  }

  const pressed = props.selection === 'multiple' ? [...props.value] : Object.keys(props.value);
  const groupValue = pressed.length === 0 && all !== undefined ? [ALL] : pressed;
  const onGroupChange = (next: string[]) => {
    if (props.selection === 'multiple') {
      // Pressing "All" clears; pressing anything else lets "All" go.
      const pressedAll = next.includes(ALL) && !groupValue.includes(ALL);
      props.onValueChange(pressedAll ? [] : next.filter((item) => item !== ALL));
      return;
    }
    props.onValueChange(cycleTriState(props.value, groupValue, next));
  };
  return (
    <ChipGroupContext.Provider value={context}>
      <UiSdkToggleGroup
        multiple
        aria-label={label}
        data-slot="chip-group"
        data-layout={layout}
        value={groupValue}
        onValueChange={onGroupChange}
        {...(disabled !== undefined ? { disabled } : {})}
        className={rootClass}
      >
        {chips}
      </UiSdkToggleGroup>
    </ChipGroupContext.Provider>
  );
}
