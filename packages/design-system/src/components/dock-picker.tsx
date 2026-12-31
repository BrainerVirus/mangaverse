import * as React from 'react';
import { Check, ChevronDown, House, Plus, Search } from '../icons/index.js';
import {
  Dialog as UiSdkDialog,
  DialogBackdrop as UiSdkDialogBackdrop,
  DialogClose as UiSdkDialogClose,
  DialogContent as UiSdkDialogContent,
  DialogTitle as UiSdkDialogTitle,
  DialogTrigger as UiSdkDialogTrigger,
} from '@ui-sdk/react/dialog';
import { cn } from '../lib/cn.js';

/*
 * DESIGN.md §7.4.2 — one choice of the whole page as a floating pill near the thumb. The list opens
 * upward from the pill over a dim page, with one short wisp of light in the theme's colour that
 * then rests. The behaviour is UI SDK's modal dialog (focus trap and return, Escape, outside press).
 */

export interface DockPickerOption {
  readonly value: string;
  readonly label: string;
}

export interface DockPickerLabels {
  /** Names the pill and its list, such as "Source". */
  readonly name: string;
  /** The search field's name and placeholder. */
  readonly search: string;
  /** Shown, and read out, when no option matches. */
  readonly empty: string;
}

/** Optional house toggle left of each option to mark which one opens by default. */
export interface DockPickerDefault {
  readonly value: string | null;
  readonly onSelect: (value: string) => void;
  readonly label: (option: DockPickerOption, isDefault: boolean) => string;
}

export interface DockPickerProps {
  readonly value: string;
  readonly options: readonly DockPickerOption[];
  readonly onValueChange: (value: string) => void;
  readonly labels: DockPickerLabels;
  /** Marks one option as the default/home choice via a house toggle left of each row. */
  readonly defaultOption?: DockPickerDefault | undefined;
  /** A last row that leads elsewhere, such as "More in the store". It stays in view. */
  readonly action?: { readonly label: string; readonly onSelect: () => void } | undefined;
  readonly className?: string;
}

/** Up to this many options the list is read at a glance; past it, a search field joins it. */
const SEARCH_ABOVE = 5;
const PANEL_GAP = 10;
const SCREEN_GAP = 12;
/** Less than this at the bottom of the screen is browser chrome, not a keyboard. */
const KEYBOARD_MIN = 120;

/** Lower case without accents, so "senal" finds "Señal". */
function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();
}

function hasText(label: string, wanted: string): boolean {
  return foldText(label).includes(wanted);
}

/** A mouse and a real keyboard: only there does opening the list put focus in the search field. */
function hasFinePointer(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
  );
}

/**
 * Lays the open list over the resting pill, wherever the page put it, and lifts it above an
 * on-screen keyboard, which covers the page without resizing it.
 */
function followPill(layer: HTMLElement, pill: HTMLElement): () => void {
  const visual = window.visualViewport;
  const place = () => {
    const box = pill.getBoundingClientRect();
    const top = visual?.offsetTop ?? 0;
    const covered = visual == null ? 0 : window.innerHeight - top - visual.height;
    const keyboard = covered > KEYBOARD_MIN && (visual?.scale ?? 1) <= 1.01;
    const bottom = keyboard ? covered + PANEL_GAP : window.innerHeight - box.bottom;
    layer.toggleAttribute('data-keyboard', keyboard);
    layer.style.setProperty('--dock-x', `${box.left + box.width / 2}px`);
    layer.style.setProperty('--dock-bottom', `${bottom}px`);
    layer.style.setProperty(
      '--dock-room',
      `${Math.max(0, window.innerHeight - bottom - top - SCREEN_GAP)}px`,
    );
  };
  place();
  window.addEventListener('resize', place);
  visual?.addEventListener('resize', place);
  visual?.addEventListener('scroll', place);
  return () => {
    window.removeEventListener('resize', place);
    visual?.removeEventListener('resize', place);
    visual?.removeEventListener('scroll', place);
  };
}

type WispShape = 'rest' | 'open';

/** The wisp's line and where its spark ends, for a box of this size. */
function wispPath(shape: WispShape, width: number, height: number) {
  if (shape === 'rest') {
    return {
      line: `M8 26 C20 -12 ${width - 20} -16 ${width + 2} 20`,
      spark: [width + 2, 20] as const,
    };
  }
  // Sweep from the pill's start edge cleanly outside the panel's left and top edges so the light
  // frames the open list without crossing over its rows at any height.
  const panelHeight = Math.max(52, height - 58);
  return {
    line: `M55 ${height - 24} C12 ${height - 18} -16 ${panelHeight + 18} -16 ${Math.max(0, panelHeight - 14)} C-16 ${Math.round(panelHeight * 0.45)} -24 -18 18 -20 S${width - 95} -40 ${width - 15} -7`,
    spark: [width - 15, -7] as const,
  };
}

/** Keeps the wisp on its box as the box changes size: a longer name, a filtered list. */
function traceWisp(svg: SVGSVGElement, shape: WispShape): (() => void) | undefined {
  const box = svg.parentElement;
  if (box === null) return undefined;
  const trace = () => {
    const { line, spark } = wispPath(shape, box.offsetWidth, box.offsetHeight);
    for (const path of svg.querySelectorAll('path')) path.setAttribute('d', line);
    for (const dot of svg.querySelectorAll('circle')) {
      dot.setAttribute('cx', String(spark[0]));
      dot.setAttribute('cy', String(spark[1]));
    }
  };
  trace();
  if (typeof ResizeObserver === 'undefined') return undefined;
  const observer = new ResizeObserver(trace);
  observer.observe(box);
  return () => observer.disconnect();
}

/** A line of light in the theme's colour: drawn once when the list opens, still at rest. */
function Wisp({ shape }: { readonly shape: WispShape }) {
  const gradient = React.useId();
  const stroke = `url(#${gradient})`;
  const glow = React.useId();
  const ref = React.useCallback(
    (svg: SVGSVGElement | null) => (svg === null ? undefined : traceWisp(svg, shape)),
    [shape],
  );
  return (
    <svg
      ref={ref}
      aria-hidden="true"
      data-wisp={shape}
      className={cn(
        'pointer-events-none absolute inset-0 size-full overflow-visible',
        shape === 'open' && '-z-10',
      )}
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" className="wisp-stop-start" />
          <stop offset="0.55" className="wisp-stop-middle" />
          <stop offset="1" className="wisp-stop-end" />
        </linearGradient>
        {/* An SVG filter: Safari ignores a CSS blur on a path. The region covers any pill or list. */}
        <filter
          id={glow}
          filterUnits="userSpaceOnUse"
          x="-80"
          y="-120"
          width="720"
          height="1080"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="8" />
        </filter>
      </defs>
      <g filter={`url(#${glow})`} data-wisp-glow="" className="wisp-glow">
        <path pathLength={1} stroke={stroke} className="wisp-halo" />
      </g>
      <path pathLength={1} stroke={stroke} className="wisp-core" />
      <circle r="9" className="wisp-spark-glow" />
      <circle r="4" className="wisp-spark" />
    </svg>
  );
}

/**
 * The option's first letter in a disc; a filled one is the current choice. Drawn by CSS, so the
 * control's text stays exactly the option's name.
 */
function Initial({ label, current }: { readonly label: string; readonly current: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-initial={Array.from(label.trim())[0]?.toLocaleUpperCase()}
      className={cn(
        'dock-initial grid size-8 shrink-0 place-items-center rounded-badge type-label font-bold',
        current ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground',
      )}
    />
  );
}

const PILL =
  'dock-glow relative flex h-12 max-w-full min-w-42.5 cursor-pointer items-center justify-center gap-2 rounded-badge bg-popover ps-2 pe-3.5 type-dock text-popover-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

function PillFace({ label }: { readonly label: string }) {
  return (
    <>
      <Initial label={label} current />
      <span className="min-w-0 truncate">{label}</span>
      <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
    </>
  );
}

const ROW =
  'flex min-h-13 w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-start type-dock-row transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

const HOME_BUTTON =
  'ms-1 grid size-11 shrink-0 cursor-pointer place-items-center rounded-badge transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

/** Up and Down walk the options (and the field under them); Tab still visits every control. */
function walkOptions(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  const stops = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('[data-dock-option], [data-dock-search]'),
  ];
  const at = stops.indexOf(event.target as HTMLElement);
  if (at === -1) return;
  event.preventDefault();
  stops.at((at + (event.key === 'ArrowUp' ? -1 : 1)) % stops.length)?.focus();
}

function DockList({
  value,
  options,
  labels,
  defaultOption,
  action,
  onPick,
  onAction,
}: Pick<DockPickerProps, 'value' | 'options' | 'labels' | 'defaultOption' | 'action'> & {
  readonly onPick: (value: string) => void;
  readonly onAction: () => void;
}) {
  const [query, setQuery] = React.useReducer((_: string, next: string) => next, '');
  const wanted = foldText(query.trim());
  const matches = options.filter((option) => hasText(option.label, wanted));
  // What Enter in the field takes; marked, so it is never a surprise.
  const first = wanted === '' ? undefined : matches[0];
  return (
    <div
      role="presentation"
      data-dock-panel=""
      className="dock-panel dock-glow-open flex min-h-0 w-full flex-col overflow-hidden rounded-glass bg-popover text-popover-foreground"
      onKeyDown={walkOptions}
    >
      <ul
        aria-label={labels.name}
        className={cn(
          'min-h-0 divide-y divide-border overflow-y-auto overscroll-contain',
          // Five rows and a half: the cut row says the list goes on.
          options.length > SEARCH_ABOVE && 'max-h-71.5',
        )}
      >
        {matches.map((option) => {
          const current = option.value === value;
          const isDefault = defaultOption !== undefined && option.value === defaultOption.value;
          return (
            <li
              key={option.value}
              className={cn(defaultOption !== undefined && 'flex items-center')}
            >
              {defaultOption === undefined ? null : (
                <button
                  type="button"
                  data-dock-default={option.value}
                  aria-pressed={isDefault}
                  aria-label={defaultOption.label(option, isDefault)}
                  className={cn(
                    HOME_BUTTON,
                    isDefault ? 'text-accent-text' : 'text-muted-foreground',
                  )}
                  onClick={() => defaultOption.onSelect(option.value)}
                >
                  <House
                    aria-hidden="true"
                    className={cn('size-4.5', isDefault && 'fill-current')}
                  />
                </button>
              )}
              <button
                type="button"
                data-dock-option={option.value}
                aria-current={current ? 'true' : undefined}
                className={cn(
                  ROW,
                  defaultOption !== undefined && 'min-w-0 flex-1 ps-1.5',
                  option === first && 'bg-muted',
                )}
                onClick={() => onPick(option.value)}
              >
                <Initial label={option.label} current={current} />
                <span className="min-w-0 flex-1 wrap-anywhere">{option.label}</span>
                {current ? (
                  <Check aria-hidden="true" className="size-4 shrink-0 text-accent-text" />
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      <output className="px-3 py-4 type-dock-row text-muted-foreground empty:hidden">
        {matches.length === 0 ? labels.empty : null}
      </output>
      {action === undefined ? null : (
        <button
          type="button"
          data-dock-action=""
          className={cn(ROW, 'shrink-0 border-t border-border')}
          onClick={onAction}
        >
          <Plus aria-hidden="true" className="size-4 shrink-0 text-accent-text" />
          <span className="min-w-0 flex-1 text-accent-text wrap-anywhere">{action.label}</span>
        </button>
      )}
      {options.length > SEARCH_ABOVE ? (
        <div className="relative m-2 shrink-0">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            data-dock-search=""
            enterKeyHint="go"
            autoComplete="off"
            aria-label={labels.search}
            placeholder={labels.search}
            value={query}
            className="h-11 w-full rounded-badge border border-edge bg-surface ps-10 pe-3.5 type-body-lg text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              // An Enter that ends an IME word is not a choice.
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (first !== undefined) onPick(first.value);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Where focus starts: the field with a real keyboard, else the current choice (no keyboard pops up). */
function initialStop(layer: HTMLElement | null): HTMLElement | null {
  if (layer === null) return null;
  const field = hasFinePointer() ? layer.querySelector<HTMLElement>('[data-dock-search]') : null;
  return (
    field ??
    layer.querySelector<HTMLElement>('[data-dock-option][aria-current]') ??
    layer.querySelector<HTMLElement>('[data-dock-option]')
  );
}

export function DockPicker({
  value,
  options,
  onValueChange,
  labels,
  defaultOption,
  action,
  className,
}: DockPickerProps) {
  const pill = React.useRef<HTMLButtonElement>(null);
  const layer = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useReducer((_: boolean, next: boolean) => next, false);
  /** Leaving the page waits for the list to be gone, so the exit and the route never overlap. */
  const leaving = React.useRef(false);
  const attach = React.useCallback((node: HTMLDivElement | null) => {
    layer.current = node;
    if (node === null || pill.current === null) return undefined;
    const stop = followPill(node, pill.current);
    return () => {
      layer.current = null;
      stop();
    };
  }, []);
  const label = options.find((option) => option.value === value)?.label ?? '';
  return (
    <UiSdkDialog
      open={open}
      onOpenChange={(next) => setOpen(next)}
      onOpenChangeComplete={(next) => {
        if (next || !leaving.current) return;
        leaving.current = false;
        action?.onSelect();
      }}
    >
      <UiSdkDialogTrigger
        ref={pill}
        data-dock-pill=""
        aria-label={`${labels.name}: ${label}`}
        className={cn(PILL, className)}
      >
        <PillFace label={label} />
        {open ? null : <Wisp shape="rest" />}
      </UiSdkDialogTrigger>
      <UiSdkDialogBackdrop className="dock-scrim fixed inset-0 z-50" />
      <UiSdkDialogContent
        ref={attach}
        data-dock-layer=""
        aria-modal="true"
        initialFocus={() => initialStop(layer.current)}
        className="dock-layer group/dock z-50"
      >
        <UiSdkDialogTitle className="sr-only">{labels.name}</UiSdkDialogTitle>
        <Wisp shape="open" />
        <DockList
          value={value}
          options={options}
          labels={labels}
          defaultOption={defaultOption}
          action={action}
          onPick={(next) => {
            setOpen(false);
            if (next !== value) onValueChange(next);
          }}
          onAction={() => {
            leaving.current = true;
            setOpen(false);
          }}
        />
        {/* The pill again, above the dimmed page and in the same place. A keyboard takes its room. */}
        <UiSdkDialogClose
          aria-label={`${labels.name}: ${label}`}
          className={cn(PILL, 'shrink-0 group-data-keyboard/dock:hidden')}
        >
          <PillFace label={label} />
        </UiSdkDialogClose>
      </UiSdkDialogContent>
    </UiSdkDialog>
  );
}
