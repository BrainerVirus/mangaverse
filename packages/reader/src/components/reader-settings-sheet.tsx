import { useId, useRef, type ReactNode, type RefObject } from 'react';
import { withLabelDefaults } from '../ui/label-defaults.js';
import {
  Expand,
  Info,
  MoveHorizontal,
  MoveVertical,
  RotateCcw,
  Scan,
  Shrink,
  Sparkles,
} from 'lucide-react';
import {
  Button,
  Kbd,
  RadioCard,
  RadioGroup,
  SegmentedControl,
  Separator,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Slider,
  cn,
  useStateReducer,
} from '@app/design-system';
import {
  settingsDrawerTransition,
  useGsapContext,
  useReducedMotion,
} from '@app/design-system/motion';
import {
  READER_FIT_LABELS,
  READER_LAYOUT_LABELS,
  READER_MODE_LABELS,
  READER_SETTING_PRESENTATION,
  READER_STRIP_GAP_MAX,
  type ReaderSettings,
} from '@app/shared';
import type { ReaderMetricsSnapshot } from '../core/reader-metrics.js';
import type { ReaderSettingsScope } from '../core/types.js';

export type ReaderSettingsChangeHandler = (
  patch: Partial<ReaderSettings>,
  scope: ReaderSettingsScope,
) => void;

/** The background swatches, darkest first; `custom` is any other colour. */
export type ReaderBackgroundSwatch = 'black' | 'stage' | 'graphite' | 'paper' | 'white';

export interface ReaderSettingsSheetLabels {
  readonly close: string;
  readonly settingsTitle: string;
  readonly readingMode: string;
  readonly pageLayout: string;
  readonly fitMode: string;
  readonly stripGap: string;
  readonly backgroundColor: string;
  readonly readingModes: Readonly<Record<ReaderSettings['readingMode'], string>>;
  readonly pageLayouts: Readonly<Record<ReaderSettings['pageLayout'], string>>;
  readonly fitModes: Readonly<Record<ReaderSettings['fitMode'], string>>;
  readonly currentChoice: (choice: string) => string;
  readonly scopeTitle: string;
  readonly scopeGlobal: string;
  readonly appliesTo: string;
  /** The title scope's help when the series title is unknown. */
  readonly scopeTitleHelp: string;
  /** The title scope's help naming the series. */
  readonly scopeTitleHelpFor: (title: string) => string;
  readonly scopeGlobalHelp: string;
  readonly resetTitleSettings: string;
  readonly keyboardShortcuts: string;
  /** The Reading section heading (direction and layout). */
  readonly readingSection: string;
  /** Why Layout is off while the strip is showing. */
  readonly layoutStripHint: string;
  readonly backgrounds: Readonly<Record<ReaderBackgroundSwatch | 'custom', string>>;
  readonly done: string;
}

export const DEFAULT_READER_SETTINGS_SHEET_LABELS: ReaderSettingsSheetLabels = {
  close: 'Close',
  settingsTitle: 'Reader settings',
  readingMode: READER_SETTING_PRESENTATION.readingMode.label,
  pageLayout: READER_SETTING_PRESENTATION.pageLayout.label,
  fitMode: READER_SETTING_PRESENTATION.fitMode.label,
  stripGap: READER_SETTING_PRESENTATION.verticalGapPx.label,
  backgroundColor: READER_SETTING_PRESENTATION.backgroundColor.label,
  readingModes: READER_MODE_LABELS,
  pageLayouts: READER_LAYOUT_LABELS,
  fitModes: READER_FIT_LABELS,
  currentChoice: (choice) => `Current choice: ${choice}`,
  scopeTitle: 'This title',
  scopeGlobal: 'All titles',
  appliesTo: 'Applies to',
  scopeTitleHelp: 'Changes apply to this title only.',
  scopeTitleHelpFor: (title) => `Changes apply to ${title} only.`,
  scopeGlobalHelp:
    'Changes update your defaults for every title. Title overrides still apply. To reset the defaults, open More settings.',
  resetTitleSettings: 'Reset title settings',
  keyboardShortcuts: READER_SETTING_PRESENTATION.keyboardShortcuts.label,
  readingSection: 'Reading',
  layoutStripHint: 'Layout applies to paged reading. The strip shows one page after another.',
  backgrounds: {
    black: 'Black',
    stage: 'Stage',
    graphite: 'Graphite',
    paper: 'Paper',
    white: 'White',
    custom: 'Custom',
  },
  done: 'Done',
};

export interface ReaderDiagnosticsPanelLabels {
  readonly diagnosticsTitle: string;
  readonly diagnosticsDescription: string;
  readonly pagesLoaded: string;
  readonly pageFailures: string;
  readonly cacheHits: string;
  readonly cacheMisses: string;
  readonly lastPageLoad: string;
  readonly slowestPageLoad: string;
  readonly prefetchRuns: string;
  readonly prefetchedPages: string;
  readonly prefetchFailures: string;
  readonly prefetchedBytes: string;
  readonly lastPrefetch: string;
  readonly recentEvents: string;
  /** One event's page name, with the 1-based page number when known. */
  readonly pageEvent: (pageNumber: number | undefined) => string;
  readonly prefetchEvent: (pages: number) => string;
  readonly eventStatuses: Readonly<Record<'loaded' | 'cached' | 'failed', string>>;
  readonly clearDiagnostics: string;
}

export const DEFAULT_READER_DIAGNOSTICS_PANEL_LABELS: ReaderDiagnosticsPanelLabels = {
  diagnosticsTitle: 'Reader diagnostics',
  diagnosticsDescription: 'Page, cache, and prefetch timings for this reading session.',
  pagesLoaded: 'Pages loaded',
  pageFailures: 'Page failures',
  cacheHits: 'Cache hits',
  cacheMisses: 'Cache misses',
  lastPageLoad: 'Last page load',
  slowestPageLoad: 'Slowest page load',
  prefetchRuns: 'Prefetch runs',
  prefetchedPages: 'Prefetched pages',
  prefetchFailures: 'Prefetch failures',
  prefetchedBytes: 'Prefetched bytes',
  lastPrefetch: 'Last prefetch',
  recentEvents: 'Recent events',
  pageEvent: (pageNumber) => `Page ${pageNumber ?? '?'}`,
  prefetchEvent: (pages) => `Prefetch ${pages}`,
  eventStatuses: { loaded: 'loaded', cached: 'cached', failed: 'failed' },
  clearDiagnostics: 'Clear diagnostics',
};

export interface ReaderSettingsSheetProps {
  open: boolean;
  settings: ReaderSettings;
  globalSettings?: ReaderSettings | undefined;
  onChangeSettings?: ReaderSettingsChangeHandler | undefined;
  /** Clears this title's own choices; the defaults for every title are untouched. */
  onResetTitleSettings?: (() => void) | undefined;
  onClose: () => void;
  settingsButtonRef?: RefObject<HTMLButtonElement | null> | undefined;
  moreSettingsLink?: ReactNode;
  /** Opens the `?` shortcuts help; the sheet closes first (top-layer stacking). */
  onOpenShortcuts?: (() => void) | undefined;
  /** The series being read, named in the title scope's help. */
  seriesTitle?: string | undefined;
  /**
   * Whether the reader is showing the vertical strip now (the resolved mode). The strip gap
   * shows only then, and Layout, which only pages use, is disabled with a reason.
   */
  stripMode?: boolean | undefined;
  /** Phones (< `md`) get a bottom sheet with a grab handle; wider screens the right sheet. */
  phoneLayout?: boolean | undefined;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ReaderSettingsSheetLabels> | undefined;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

const READING_MODE_VALUES = [
  'auto',
  'rtl',
  'ltr',
  'vertical',
] as const satisfies readonly ReaderSettings['readingMode'][];
const PAGE_LAYOUT_VALUES = [
  'auto',
  'single',
  'double',
] as const satisfies readonly ReaderSettings['pageLayout'][];
const FIT_MODE_VALUES = [
  'auto',
  'width',
  'height',
  'contain',
  'cover',
  'original',
] as const satisfies readonly ReaderSettings['fitMode'][];

const FIT_ICONS: Readonly<Record<ReaderSettings['fitMode'], typeof Sparkles>> = {
  auto: Sparkles,
  width: MoveHorizontal,
  height: MoveVertical,
  contain: Shrink,
  cover: Expand,
  original: Scan,
};

/**
 * The swatch colours. They match the `data-reader-swatch` fills in the design-system stylesheet,
 * so the tiles paint from static CSS while the saved value stays the hex string.
 */
const READER_BACKGROUND_SWATCHES: readonly (readonly [ReaderBackgroundSwatch, string])[] = [
  ['black', '#000000'],
  ['stage', '#0c0b0a'],
  ['graphite', '#2a2a2c'],
  ['paper', '#efe9dd'],
  ['white', '#ffffff'],
];

/** The swatch a saved colour matches, or `custom`. */
export function readerBackgroundSwatch(color: string): ReaderBackgroundSwatch | 'custom' {
  const normalized = color.trim().toLowerCase();
  return READER_BACKGROUND_SWATCHES.find(([, hex]) => hex === normalized)?.[0] ?? 'custom';
}

/** A flat stage text button (sheet footer, keyboard row): stage ink, plate-tint hover, ring. */
const STAGE_TEXT_BUTTON =
  'inline-flex h-11 items-center justify-center gap-2 rounded-control px-3 type-label text-stage-foreground outline-none transition-transform hover:bg-stage-foreground/10 focus-visible:ring-2 focus-visible:ring-stage-foreground active:scale-96 motion-reduce:active:scale-100';

/** One titled section of the sheet body, a stage hairline above every one but the first. */
function SheetSection({
  title,
  first = false,
  children,
}: {
  readonly title: string;
  readonly first?: boolean;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      {first ? null : <Separator tone="stage" decorative />}
      <h3
        id={headingId}
        className="type-meta font-semibold tracking-wider text-stage-muted-foreground uppercase"
      >
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A labelled stage segmented row: the label names the radio group it sits over. */
function SegmentRow<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  grid = false,
  hint,
}: {
  readonly label: string;
  readonly options: readonly { value: T; label: string }[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
  /** Two columns (four long options) instead of one row. */
  readonly grid?: boolean;
  readonly hint?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="type-label text-stage-foreground">{label}</p>
      <SegmentedControl
        label={label}
        value={value}
        options={options}
        onChange={onChange}
        disabled={disabled}
        tone="stage"
        fill
        {...(grid ? { className: 'grid grid-cols-2' } : {})}
      />
      {hint}
    </div>
  );
}

/** A quiet hint under a control, with an info glyph. */
function Hint({ children }: { readonly children: ReactNode }) {
  return (
    <p className="type-meta flex items-start gap-1.5 text-stage-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/**
 * The background swatches as one native radio group (one tab stop, arrow keys), plus the custom
 * tile: a visually hidden native colour input behind a swatch, never a themed input on the stage.
 */
function BackgroundSwatches({
  label,
  value,
  labels: copy,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly labels: ReaderSettingsSheetLabels;
  readonly onChange: (value: string) => void;
}) {
  const name = useId();
  const customId = useId();
  const checked = readerBackgroundSwatch(value);
  const tile =
    'flex min-h-16 cursor-pointer flex-col items-center gap-1.5 rounded-control py-1 type-meta text-stage-muted-foreground has-checked:text-stage-foreground';
  const dot =
    'size-9 rounded-full ring-1 ring-stage-foreground/30 peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-stage-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-stage-foreground';
  return (
    <div className="grid grid-cols-6 gap-1" data-testid="reader-background-swatches">
      <div role="radiogroup" aria-label={label} className="contents">
        {READER_BACKGROUND_SWATCHES.map(([swatch, hex]) => (
          <label key={swatch} className={tile}>
            <input
              type="radio"
              name={name}
              value={hex}
              checked={checked === swatch}
              onChange={() => onChange(hex)}
              className="peer sr-only"
            />
            <span aria-hidden="true" data-reader-swatch={swatch} className={dot} />
            <span>{copy.backgrounds[swatch]}</span>
          </label>
        ))}
      </div>
      <label htmlFor={customId} className={tile}>
        <input
          id={customId}
          type="color"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          data-reader-swatch="custom"
          className={cn(
            dot,
            checked === 'custom' && 'outline-2 outline-offset-2 outline-stage-foreground',
          )}
        />
        <span>{copy.backgrounds.custom}</span>
      </label>
    </div>
  );
}

export function ReaderSettingsSheet({
  open,
  settings,
  globalSettings,
  onChangeSettings,
  onResetTitleSettings,
  onClose,
  settingsButtonRef,
  moreSettingsLink,
  onOpenShortcuts,
  seriesTitle,
  stripMode = false,
  phoneLayout = false,
  labels,
}: ReaderSettingsSheetProps) {
  const copy = withLabelDefaults(DEFAULT_READER_SETTINGS_SHEET_LABELS, labels);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRequestedRef = useRef(false);
  const reducedMotion = useReducedMotion();
  const side = phoneLayout ? 'bottom' : 'right';
  useGsapContext(sheetRef, () => {
    if (!open || sheetRef.current === null) return;
    settingsDrawerTransition(sheetRef.current, 'open', { reducedMotion, side });
  }, [open, reducedMotion, side]);
  // The parent unmounts the sheet when `open` flips, so the exit transition has
  // to finish first. Escape, the backdrop, Close and Done all land here.
  // The latch resets when the tween completes: a completed close must not make
  // the next opening unclosable.
  const handleOpenChange = (next: boolean) => {
    if (next || closeRequestedRef.current) return;
    closeRequestedRef.current = true;
    if (reducedMotion || sheetRef.current === null) {
      closeRequestedRef.current = false;
      onClose();
      return;
    }
    const tween = settingsDrawerTransition(sheetRef.current, 'close', { reducedMotion, side });
    // The public options type loses GSAP's callback keys in its declaration
    // emit, so attach the completion after the tween is built.
    tween.eventCallback('onComplete', () => {
      closeRequestedRef.current = false;
      onClose();
    });
  };

  if (!open) return null;

  return (
    <Sheet open onOpenChange={handleOpenChange}>
      <SheetContent
        ref={sheetRef}
        side={side}
        layout="fixed"
        aria-label={copy.settingsTitle}
        closeLabel={copy.close}
        surface="reader"
        data-reader-settings-side={side}
        {...(phoneLayout ? {} : { className: 'max-w-md' })}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          settingsButtonRef?.current?.focus();
        }}
      >
        <QuickSettings
          settings={settings}
          globalSettings={globalSettings ?? settings}
          onChangeSettings={onChangeSettings}
          onResetTitleSettings={onResetTitleSettings}
          moreSettingsLink={moreSettingsLink}
          onOpenShortcuts={onOpenShortcuts}
          onDone={() => handleOpenChange(false)}
          seriesTitle={seriesTitle}
          stripMode={stripMode}
          grabHandle={phoneLayout}
          labels={copy}
        />
      </SheetContent>
    </Sheet>
  );
}

/** The scope's quiet help line. */
function scopeHelpText(
  scope: ReaderSettingsScope,
  seriesTitle: string | undefined,
  copy: ReaderSettingsSheetLabels,
): string {
  if (scope === 'global') return copy.scopeGlobalHelp;
  if (seriesTitle !== undefined && seriesTitle !== '') return copy.scopeTitleHelpFor(seriesTitle);
  return copy.scopeTitleHelp;
}

function GrabHandle() {
  return (
    <div
      aria-hidden="true"
      data-testid="reader-settings-grab"
      className="mx-auto -mt-1 mb-3 h-1.5 w-10 shrink-0 rounded-badge bg-stage-foreground/35"
    />
  );
}

function ReadingSection({
  selected,
  stripMode,
  change,
  copy,
}: {
  readonly selected: ReaderSettings;
  readonly stripMode: boolean;
  readonly change: (patch: Partial<ReaderSettings>) => void;
  readonly copy: ReaderSettingsSheetLabels;
}) {
  const layoutHint = stripMode ? (
    <Hint>{copy.layoutStripHint}</Hint>
  ) : selected.pageLayout === 'smartSpread' ? (
    <Hint>{copy.currentChoice(copy.pageLayouts.smartSpread)}</Hint>
  ) : null;
  return (
    <SheetSection title={copy.readingSection} first>
      <SegmentRow
        label={copy.readingMode}
        grid
        options={READING_MODE_VALUES.map((value) => ({
          value,
          label: copy.readingModes[value],
        }))}
        value={selected.readingMode}
        onChange={(readingMode) => change({ readingMode })}
      />
      <SegmentRow
        label={copy.pageLayout}
        options={PAGE_LAYOUT_VALUES.map((value) => ({
          value,
          label: copy.pageLayouts[value],
        }))}
        value={selected.pageLayout}
        disabled={stripMode}
        onChange={(pageLayout) => change({ pageLayout })}
        hint={layoutHint}
      />
    </SheetSection>
  );
}

function FitSection({
  fitMode,
  change,
  copy,
}: {
  readonly fitMode: ReaderSettings['fitMode'];
  readonly change: (patch: Partial<ReaderSettings>) => void;
  readonly copy: ReaderSettingsSheetLabels;
}) {
  return (
    <SheetSection title={copy.fitMode}>
      <RadioGroup
        aria-label={copy.fitMode}
        value={fitMode}
        onValueChange={(next: ReaderSettings['fitMode'] | null) => {
          if (next !== null) change({ fitMode: next });
        }}
        className="grid grid-cols-3"
      >
        {FIT_MODE_VALUES.map((value) => {
          const Icon = FIT_ICONS[value];
          return (
            <RadioCard key={value} value={value} tone="stage">
              <Icon aria-hidden="true" />
              <span className="type-meta">{copy.fitModes[value]}</span>
            </RadioCard>
          );
        })}
      </RadioGroup>
    </SheetSection>
  );
}

function StripGapSection({
  value,
  change,
  copy,
}: {
  readonly value: number;
  readonly change: (patch: Partial<ReaderSettings>) => void;
  readonly copy: ReaderSettingsSheetLabels;
}) {
  return (
    <SheetSection title={copy.stripGap}>
      <Slider
        label={copy.stripGap}
        value={value}
        min={0}
        max={READER_STRIP_GAP_MAX}
        step={1}
        format={(gap) => `${gap}px`}
        tone="stage"
        valueTone="stage"
        onValueChange={(verticalGapPx) => change({ verticalGapPx })}
      />
    </SheetSection>
  );
}

function BackgroundSection({
  value,
  change,
  copy,
}: {
  readonly value: string;
  readonly change: (patch: Partial<ReaderSettings>) => void;
  readonly copy: ReaderSettingsSheetLabels;
}) {
  return (
    <SheetSection title={copy.backgroundColor}>
      <BackgroundSwatches
        label={copy.backgroundColor}
        value={value}
        labels={copy}
        onChange={(backgroundColor) => change({ backgroundColor })}
      />
    </SheetSection>
  );
}

function KeyboardSection({
  onOpenShortcuts,
  moreSettingsLink,
  copy,
}: {
  readonly onOpenShortcuts: (() => void) | undefined;
  readonly moreSettingsLink: ReactNode;
  readonly copy: ReaderSettingsSheetLabels;
}) {
  return (
    <SheetSection title={copy.keyboardShortcuts}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {onOpenShortcuts ? (
          <button
            type="button"
            className={cn(STAGE_TEXT_BUTTON, '-ml-3')}
            aria-keyshortcuts="?"
            onClick={onOpenShortcuts}
          >
            {copy.keyboardShortcuts}
            <Kbd tone="stage">?</Kbd>
          </button>
        ) : null}
        {moreSettingsLink}
      </div>
    </SheetSection>
  );
}

function SettingsFooter({
  scope,
  onResetTitleSettings,
  onDone,
  copy,
}: {
  readonly scope: ReaderSettingsScope;
  readonly onResetTitleSettings: (() => void) | undefined;
  readonly onDone: () => void;
  readonly copy: ReaderSettingsSheetLabels;
}) {
  return (
    <SheetFooter>
      <div className="flex items-center justify-between gap-2 border-t border-glass-edge pt-3">
        {/* Only the title is reset here; the defaults reset lives in More settings. */}
        {scope === 'title' && onResetTitleSettings ? (
          <button type="button" className={STAGE_TEXT_BUTTON} onClick={onResetTitleSettings}>
            <RotateCcw className="size-4" aria-hidden="true" />
            {copy.resetTitleSettings}
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          className="inline-flex h-11 items-center justify-center rounded-control bg-stage-selected px-5 type-label text-stage-selected-foreground outline-none transition-transform hover:opacity-90 focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-transparent active:scale-96 motion-reduce:active:scale-100"
          onClick={onDone}
        >
          {copy.done}
        </button>
      </div>
    </SheetFooter>
  );
}

/**
 * The quick panel. It mounts with the sheet, so its scope starts at "This
 * title" every time the panel opens and is never persisted. The scope comes
 * first: it governs every section below it.
 */
function QuickSettings({
  settings,
  globalSettings,
  onChangeSettings,
  onResetTitleSettings,
  moreSettingsLink,
  onOpenShortcuts,
  onDone,
  seriesTitle,
  stripMode,
  grabHandle,
  labels: copy,
}: {
  readonly settings: ReaderSettings;
  readonly globalSettings: ReaderSettings;
  readonly onChangeSettings: ReaderSettingsChangeHandler | undefined;
  readonly onResetTitleSettings: (() => void) | undefined;
  readonly moreSettingsLink: ReactNode;
  readonly onOpenShortcuts: (() => void) | undefined;
  readonly onDone: () => void;
  readonly seriesTitle: string | undefined;
  readonly stripMode: boolean;
  readonly grabHandle: boolean;
  readonly labels: ReaderSettingsSheetLabels;
}) {
  const [scope, setScope] = useStateReducer<ReaderSettingsScope, ReaderSettingsScope>(
    (_current, next) => next,
    'title',
  );
  const change = (patch: Partial<ReaderSettings>) => onChangeSettings?.(patch, scope);
  const selected = scope === 'title' ? settings : globalSettings;
  const keyboardRow = Boolean(onOpenShortcuts) || Boolean(moreSettingsLink);
  return (
    <>
      {grabHandle ? <GrabHandle /> : null}
      <SheetHeader>
        <SheetTitle>{copy.settingsTitle}</SheetTitle>
        <div className="mt-2 flex flex-col gap-2">
          <SegmentedControl
            label={copy.appliesTo}
            value={scope}
            options={[
              { value: 'title', label: copy.scopeTitle },
              { value: 'global', label: copy.scopeGlobal },
            ]}
            onChange={setScope}
            tone="stage"
            fill
          />
          <SheetDescription>{scopeHelpText(scope, seriesTitle, copy)}</SheetDescription>
        </div>
      </SheetHeader>
      <div aria-hidden="true" className="mt-4 flex">
        <Separator tone="stage" decorative />
      </div>
      <SheetBody>
        <div className="flex flex-col gap-5 py-4">
          <ReadingSection selected={selected} stripMode={stripMode} change={change} copy={copy} />
          <FitSection fitMode={selected.fitMode} change={change} copy={copy} />
          {stripMode ? (
            <StripGapSection value={selected.verticalGapPx} change={change} copy={copy} />
          ) : null}
          <BackgroundSection value={selected.backgroundColor} change={change} copy={copy} />
          {keyboardRow ? (
            <KeyboardSection
              onOpenShortcuts={onOpenShortcuts}
              moreSettingsLink={moreSettingsLink}
              copy={copy}
            />
          ) : null}
        </div>
      </SheetBody>
      <SettingsFooter
        scope={scope}
        onResetTitleSettings={onResetTitleSettings}
        onDone={onDone}
        copy={copy}
      />
    </>
  );
}

export function ReaderDiagnosticsPanel({
  diagnostics,
  onClear,
  labels,
}: {
  diagnostics: ReaderMetricsSnapshot;
  onClear?: (() => void) | undefined;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ReaderDiagnosticsPanelLabels> | undefined;
}) {
  const copy = withLabelDefaults(DEFAULT_READER_DIAGNOSTICS_PANEL_LABELS, labels);
  const rows: readonly [string, string][] = [
    [copy.pagesLoaded, String(diagnostics.pageLoads)],
    [copy.pageFailures, String(diagnostics.pageFailures)],
    [copy.cacheHits, String(diagnostics.cacheHits)],
    [copy.cacheMisses, String(diagnostics.cacheMisses)],
    [copy.lastPageLoad, `${diagnostics.lastLoadMs} ms`],
    [copy.slowestPageLoad, `${diagnostics.maxLoadMs} ms`],
    [copy.prefetchRuns, String(diagnostics.prefetchRuns)],
    [copy.prefetchedPages, String(diagnostics.prefetchPages)],
    [copy.prefetchFailures, String(diagnostics.prefetchFailures)],
    [copy.prefetchedBytes, formatBytes(diagnostics.prefetchedBytes)],
    [copy.lastPrefetch, `${diagnostics.lastPrefetchMs} ms`],
  ];

  return (
    <section
      aria-label={copy.diagnosticsTitle}
      data-testid="reader-diagnostics"
      className="flex flex-col gap-3"
    >
      <div>
        <p className="text-sm font-medium text-stage-foreground">{copy.diagnosticsTitle}</p>
        <p className="text-sm text-stage-muted-foreground">{copy.diagnosticsDescription}</p>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-2">
            <dt className="text-stage-muted-foreground">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {diagnostics.events.length > 0 ? (
        <ol
          className="scroll-fade-y max-h-40 flex flex-col gap-1 overflow-y-auto text-xs"
          aria-label={copy.recentEvents}
        >
          {diagnostics.events.slice(0, 6).map((event) => (
            <li key={event.id} className="flex justify-between gap-2">
              <span>
                {event.kind === 'page'
                  ? copy.pageEvent(event.pageIndex === undefined ? undefined : event.pageIndex + 1)
                  : copy.prefetchEvent(event.pages ?? 0)}
              </span>
              <span className="text-stage-muted-foreground tabular-nums">
                {copy.eventStatuses[event.status]} · {event.durationMs} ms
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {onClear ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground"
          onClick={onClear}
        >
          {copy.clearDiagnostics}
        </Button>
      ) : null}
    </section>
  );
}
