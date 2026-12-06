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
type Choice = readonly [string | number, string];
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
      :
          | {
              readonly kind: 'select';
              readonly options: readonly (readonly [ReaderSettings[K], string])[];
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

function selectLabels<T extends string>(labels: Readonly<Record<T, string>>) {
  const options: (readonly [T, string])[] = [];
  for (const key in labels) {
    if (Object.hasOwn(labels, key)) options.push([key, labels[key]]);
  }
  return {
    kind: 'select',
    options,
  } as const;
}

const MIB = 1024 * 1024;
const pixels = (value: number) => `${value}px`;
const percent = (value: number) => `${value}%`;
const zoom = (value: number) => `${Math.round(value * 100)}%`;
const multiplier = (value: number) => `${Number(value.toFixed(2))}×`;
const pages = (value: number) => `${value} ${value === 1 ? 'page' : 'pages'}`;
const toggle = { kind: 'toggle' } as const;

export const READER_CONTROLS = {
  readingMode: selectLabels(READER_MODE_LABELS),
  pageLayout: selectLabels(READER_LAYOUT_LABELS),
  fitMode: selectLabels(READER_FIT_LABELS),
  backgroundColor: { kind: 'color' },
  verticalGapPx: slider(0, READER_STRIP_GAP_MAX, 1, pixels),
  tapZoneLayout: selectLabels({ leftRight: 'Left / right', lShaped: 'L-shaped', grid: 'Grid' }),
  tapZoneDebugOverlay: toggle,
  navigationDirection: selectLabels({ default: 'Default', inverted: 'Inverted' }),
  pageTransition: selectLabels({ none: 'None', fade: 'Fade', slide: 'Slide' }),
  chromeVisibility: selectLabels({ auto: 'Auto hide', always: 'Always visible', hidden: 'Hidden' }),
  preloadAhead: slider(0, READER_PRELOAD_MAX, 1, pages),
  preloadBehind: slider(0, READER_PRELOAD_MAX, 1, pages),
  prefetchBudgetBytes: {
    kind: 'select',
    options: [
      [0, 'Unlimited'],
      [100 * MIB, '100 MB'],
      [PREFETCH_BUDGET_DEFAULT_BYTES, '250 MB (default)'],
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
  wheelBehavior: selectLabels({ scroll: 'Scroll pages', zoom: 'Zoom', none: 'Disabled' }),
  longStripOptimization: toggle,
  lowMemoryMode: toggle,
  dataSaver: toggle,
  tilingThreshold: {
    kind: 'select',
    options: [['auto', 'Auto'], ...READER_TILING_THRESHOLDS.map((px) => [px, pixels(px)] as const)],
  },
  displayDownscale: selectLabels({
    auto: `Auto (${READER_DISPLAY_DOWNSCALE_AUTO_EDGE_PX}px long edge)`,
    off: 'Off',
  }),
  diagnosticsEnabled: toggle,
  spreadOffset: {
    kind: 'select',
    options: [
      [0, 'Cover alone'],
      [1, 'Offset by one'],
    ],
  },
  widePageMode: selectLabels({ isolate: 'Isolate (one page)', split: 'Split across the spread' }),
  maxStripWidthPercent: slider(
    READER_STRIP_WIDTH_MIN_PERCENT,
    READER_STRIP_WIDTH_AUTO_PERCENT,
    1,
    (value) => (value === READER_STRIP_WIDTH_AUTO_PERCENT ? '100% (auto)' : percent(value)),
  ),
  showPageNumber: toggle,
  showChapterTransition: toggle,
  nextChapterThresholdPercent: slider(0, 100, 1, percent),
} as const satisfies Controls;

export function formatReaderSetting(
  setting: SettingKey,
  value: ReaderSettings[SettingKey],
): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'object') return value.length === 0 ? 'Standard' : 'Custom bindings';
  if (setting === 'keyboardShortcuts') return String(value);
  const control: ReaderControl = READER_CONTROLS[setting];
  if (control.kind === 'slider' && typeof value === 'number') return control.format(value);
  if (control.kind === 'select') {
    const label = control.options.find(([choice]) => choice === value)?.[1];
    if (label !== undefined) return label;
    if (setting === 'prefetchBudgetBytes' && typeof value === 'number')
      return `${Number((value / MIB).toFixed(2))} MB (custom)`;
  }
  return String(value);
}
