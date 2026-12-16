import { msg, plural } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import { i18n } from '@/i18n/runtime';
import {
  PREFETCH_BUDGET_DEFAULT_BYTES,
  READER_DISPLAY_DOWNSCALE_AUTO_EDGE_PX,
  READER_FIT_LABELS,
  READER_LAYOUT_LABELS,
  READER_MODE_LABELS,
  READER_PRELOAD_MAX,
  READER_STRIP_GAP_MAX,
  READER_STRIP_WIDTH_AUTO_PERCENT,
  READER_STRIP_WIDTH_MIN_PERCENT,
  READER_TILING_THRESHOLDS,
  type ReaderSettings,
} from '@app/shared';

type SettingKey = keyof ReaderSettings;
type SimpleKey = Exclude<SettingKey, 'keyboardShortcuts'>;
/**
 * A choice label: app-owned labels are catalog descriptors; the reader vocabulary from
 * `@app/shared` (mode, layout and fit names) stays a source string until S18 batch 4.
 */
type ChoiceLabel = string | MessageDescriptor;
type Choice = readonly [string | number, ChoiceLabel];
type SliderControl = {
  readonly kind: 'slider';
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly format: (value: number) => string;
};
type SelectControl = { readonly kind: 'select'; readonly options: readonly Choice[] };
export type ReaderControl =
  | SliderControl
  | SelectControl
  | { readonly kind: 'toggle' }
  | { readonly kind: 'color' };

type Controls = {
  [K in SimpleKey]: ReaderSettings[K] extends boolean
    ? { readonly kind: 'toggle' }
    : K extends 'backgroundColor'
      ? { readonly kind: 'color' }
      : | {
            readonly kind: 'select';
            readonly options: readonly (readonly [ReaderSettings[K], ChoiceLabel])[];
          }
        | (ReaderSettings[K] extends number ? SliderControl : never);
};

function slider(
  min: number,
  max: number,
  step: number,
  format: SliderControl['format'],
): SliderControl {
  return { kind: 'slider', min, max, step, format };
}

/** Resolves a choice label in the active catalog at render time. */
export function choiceLabel(label: ChoiceLabel): string {
  return typeof label === 'string' ? label : i18n._(label);
}

function selectLabels<T extends string>(labels: Readonly<Record<T, ChoiceLabel>>) {
  const options: (readonly [T, ChoiceLabel])[] = [];
  for (const key in labels) {
    if (Object.hasOwn(labels, key)) options.push([key, labels[key]]);
  }
  return {
    kind: 'select',
    options,
  } as const;
}

const MIB = 1024 * 1024;
const autoEdge = READER_DISPLAY_DOWNSCALE_AUTO_EDGE_PX;
const pixels = (value: number) => `${value}px`;
const percent = (value: number) => `${value}%`;
const zoom = (value: number) => `${Math.round(value * 100)}%`;
const multiplier = (value: number) => `${Number(value.toFixed(2))}×`;
const pages = (value: number) =>
  i18n._(
    msg({
      id: 'readerSettings.pages',
      message: plural(value, { one: '# page', other: '# pages' }),
    }),
  );
const toggle = { kind: 'toggle' } as const;

export const READER_CONTROLS = {
  readingMode: selectLabels(READER_MODE_LABELS),
  pageLayout: selectLabels(READER_LAYOUT_LABELS),
  fitMode: selectLabels(READER_FIT_LABELS),
  backgroundColor: { kind: 'color' },
  verticalGapPx: slider(0, READER_STRIP_GAP_MAX, 1, pixels),
  tapZoneLayout: selectLabels({
    leftRight: msg({ id: 'readerSettings.tapZones.leftRight', message: `Left / right` }),
    lShaped: msg({ id: 'readerSettings.tapZones.lShaped', message: `L-shaped` }),
    grid: msg({ id: 'readerSettings.tapZones.grid', message: `Grid` }),
  }),
  tapZoneDebugOverlay: toggle,
  navigationDirection: selectLabels({
    default: msg({ id: 'readerSettings.direction.default', message: `Default` }),
    inverted: msg({ id: 'readerSettings.direction.inverted', message: `Inverted` }),
  }),
  pageTransition: selectLabels({
    none: msg({ id: 'readerSettings.transition.none', message: `None` }),
    fade: msg({ id: 'readerSettings.transition.fade', message: `Fade` }),
    slide: msg({ id: 'readerSettings.transition.slide', message: `Slide` }),
  }),
  chromeVisibility: selectLabels({
    auto: msg({ id: 'readerSettings.chrome.auto', message: `Auto hide` }),
    always: msg({ id: 'readerSettings.chrome.always', message: `Always visible` }),
    hidden: msg({ id: 'readerSettings.chrome.hidden', message: `Hidden` }),
  }),
  preloadAhead: slider(0, READER_PRELOAD_MAX, 1, pages),
  preloadBehind: slider(0, READER_PRELOAD_MAX, 1, pages),
  prefetchBudgetBytes: {
    kind: 'select',
    options: [
      [0, msg({ id: 'readerSettings.budget.unlimited', message: `Unlimited` })],
      [100 * MIB, '100 MB'],
      [
        PREFETCH_BUDGET_DEFAULT_BYTES,
        msg({ id: 'readerSettings.budget.default', message: `250 MB (default)` }),
      ],
      [500 * MIB, '500 MB'],
      [1024 * MIB, '1 GB'],
    ],
  },
  minZoom: slider(0.25, 10, 0.05, zoom),
  maxZoom: slider(0.25, 10, 0.05, zoom),
  doubleTapZoom: slider(1, 5, 0.1, zoom),
  pinchSensitivity: slider(0.01, 5, 0.01, multiplier),
  gestureSensitivity: slider(0.01, 5, 0.01, multiplier),
  imageSmoothing: toggle,
  keepScreenOn: toggle,
  fullscreenOnOpen: toggle,
  wheelBehavior: selectLabels({
    scroll: msg({ id: 'readerSettings.wheel.scroll', message: `Scroll pages` }),
    zoom: msg({ id: 'readerSettings.wheel.zoom', message: `Zoom` }),
    none: msg({ id: 'readerSettings.wheel.none', message: `Disabled` }),
  }),
  longStripOptimization: toggle,
  lowMemoryMode: toggle,
  dataSaver: toggle,
  tilingThreshold: {
    kind: 'select',
    options: [
      ['auto', msg({ id: 'readerSettings.auto', message: `Auto` })],
      ...READER_TILING_THRESHOLDS.map((px) => [px, pixels(px)] as const),
    ],
  },
  displayDownscale: selectLabels({
    auto: msg({
      id: 'readerSettings.downscale.auto',
      message: `Auto (${autoEdge}px long edge)`,
    }),
    off: msg({ id: 'readerSettings.off', message: `Off` }),
  }),
  diagnosticsEnabled: toggle,
  spreadOffset: {
    kind: 'select',
    options: [
      [0, msg({ id: 'readerSettings.spread.cover', message: `Cover alone` })],
      [1, msg({ id: 'readerSettings.spread.offset', message: `Offset by one` })],
    ],
  },
  widePageMode: selectLabels({
    isolate: msg({ id: 'readerSettings.wide.isolate', message: `Isolate (one page)` }),
    split: msg({ id: 'readerSettings.wide.split', message: `Split across the spread` }),
  }),
  maxStripWidthPercent: slider(
    READER_STRIP_WIDTH_MIN_PERCENT,
    READER_STRIP_WIDTH_AUTO_PERCENT,
    1,
    (value) =>
      value === READER_STRIP_WIDTH_AUTO_PERCENT
        ? i18n._(msg({ id: 'readerSettings.stripAuto', message: `100% (auto)` }))
        : percent(value),
  ),
  showPageNumber: toggle,
  showChapterTransition: toggle,
  nextChapterThresholdPercent: slider(0, 100, 1, percent),
} as const satisfies Controls;

export function formatReaderSetting(
  setting: SettingKey,
  value: ReaderSettings[SettingKey],
): string {
  if (typeof value === 'boolean')
    return value
      ? i18n._(msg({ id: 'readerSettings.on', message: `On` }))
      : i18n._(msg({ id: 'readerSettings.off', message: `Off` }));
  if (typeof value === 'object')
    return value.length === 0
      ? i18n._(msg({ id: 'readerSettings.shortcuts.standard', message: `Standard` }))
      : i18n._(msg({ id: 'readerSettings.shortcuts.custom', message: `Custom bindings` }));
  if (setting === 'keyboardShortcuts') return String(value);
  const control: ReaderControl = READER_CONTROLS[setting];
  if (control.kind === 'slider' && typeof value === 'number') return control.format(value);
  if (control.kind === 'select') {
    const label = control.options.find(([choice]) => choice === value)?.[1];
    if (label !== undefined) return choiceLabel(label);
    if (setting === 'prefetchBudgetBytes' && typeof value === 'number') {
      const size = Number((value / MIB).toFixed(2));
      return i18n._(msg({ id: 'readerSettings.budget.custom', message: `${size} MB (custom)` }));
    }
  }
  return String(value);
}
