import { useId, useRef, type ReactNode, type RefObject } from 'react';
import { withLabelDefaults } from '../ui/label-defaults.js';
import {
  Button,
  Input,
  Kbd,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Slider,
  ToggleGroup,
  ToggleGroupItem,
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

export interface ReaderSettingsSheetLabels {
  readonly close: string;
  readonly settingsTitle: string;
  readonly settingsDescription: string;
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
  readonly scopeTitleHelp: string;
  readonly scopeGlobalHelp: string;
  readonly resetTitleSettings: string;
  readonly keyboardShortcuts: string;
}

export const DEFAULT_READER_SETTINGS_SHEET_LABELS: ReaderSettingsSheetLabels = {
  close: 'Close',
  settingsTitle: 'Reader settings',
  settingsDescription: 'Quick choices for this title, on the reading stage.',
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
  scopeGlobalHelp:
    'Changes update your defaults for every title. Title overrides still apply. To reset the defaults, open More settings.',
  resetTitleSettings: 'Reset title settings',
  keyboardShortcuts: READER_SETTING_PRESENTATION.keyboardShortcuts.label,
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

/** One labelled row of toggle buttons; the pressed one is the saved value. */
function ChoiceGroup<T extends string>({
  label,
  choices,
  value,
  onChoose,
  currentText,
}: {
  readonly label: string;
  readonly choices: readonly (readonly [T, string])[];
  readonly value: T;
  readonly onChoose: (value: T) => void;
  readonly currentText?: string | undefined;
}) {
  const labelId = useId();
  return (
    <div>
      <p id={labelId} className="mb-2 text-sm font-medium text-stage-foreground">
        {label}
      </p>
      <ToggleGroup
        label={label}
        labelId={labelId}
        value={value}
        onChange={onChoose}
        spacing="loose"
        className="flex-wrap"
      >
        {choices.map(([choice, text]) => (
          <ToggleGroupItem key={choice} value={choice} size="sm" tone="stage">
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {currentText ? (
        <p className="mt-2 text-sm text-stage-muted-foreground">{currentText}</p>
      ) : null}
    </div>
  );
}

/** A labelled slider with its current value beside the label. */
function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly format: (value: number) => string;
  readonly onChange: (value: number) => void;
}) {
  return (
    <Slider
      label={label}
      value={value}
      min={min}
      max={max}
      step={step}
      format={format}
      valueTone="stage"
      onValueChange={onChange}
    />
  );
}

/** The reader background, picked with the platform's colour input. */
function ColorRow({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <label htmlFor={id} className="text-sm font-medium text-stage-foreground">
        {label}
      </label>
      <Input
        id={id}
        type="color"
        value={value}
        className="h-10 w-20 cursor-pointer p-1"
        onChange={(event) => onChange(event.target.value)}
      />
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
  labels,
}: ReaderSettingsSheetProps) {
  const copy = withLabelDefaults(DEFAULT_READER_SETTINGS_SHEET_LABELS, labels);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRequestedRef = useRef(false);
  const reducedMotion = useReducedMotion();
  useGsapContext(sheetRef, () => {
    if (!open || sheetRef.current === null) return;
    settingsDrawerTransition(sheetRef.current, 'open', { reducedMotion });
  }, [open, reducedMotion]);
  // The parent unmounts the sheet when `open` flips, so the exit transition has
  // to finish first. Escape, the backdrop and the Close button all land here.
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
    const tween = settingsDrawerTransition(sheetRef.current, 'close', { reducedMotion });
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
        side="right"
        aria-label={copy.settingsTitle}
        closeLabel={copy.close}
        surface="reader"
        className="overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          settingsButtonRef?.current?.focus();
        }}
      >
        <SheetHeader>
          <SheetTitle>{copy.settingsTitle}</SheetTitle>
          <SheetDescription>{copy.settingsDescription}</SheetDescription>
        </SheetHeader>
        <QuickSettings
          settings={settings}
          globalSettings={globalSettings ?? settings}
          onChangeSettings={onChangeSettings}
          onResetTitleSettings={onResetTitleSettings}
          moreSettingsLink={moreSettingsLink}
          onOpenShortcuts={onOpenShortcuts}
          labels={copy}
        />
      </SheetContent>
    </Sheet>
  );
}

/**
 * The quick panel. It mounts with the sheet, so its scope starts at "This
 * title" every time the panel opens and is never persisted.
 */
function QuickSettings({
  settings,
  globalSettings,
  onChangeSettings,
  onResetTitleSettings,
  moreSettingsLink,
  onOpenShortcuts,
  labels: copy,
}: {
  readonly settings: ReaderSettings;
  readonly globalSettings: ReaderSettings;
  readonly onChangeSettings: ReaderSettingsChangeHandler | undefined;
  readonly onResetTitleSettings: (() => void) | undefined;
  readonly moreSettingsLink: ReactNode;
  readonly onOpenShortcuts: (() => void) | undefined;
  readonly labels: ReaderSettingsSheetLabels;
}) {
  const [scope, setScope] = useStateReducer<ReaderSettingsScope, ReaderSettingsScope>(
    (_current, next) => next,
    'title',
  );
  const change = (patch: Partial<ReaderSettings>) => onChangeSettings?.(patch, scope);
  const selected = scope === 'title' ? settings : globalSettings;
  const readingModeChoices = READING_MODE_VALUES.map(
    (value) => [value, copy.readingModes[value]] as const,
  );
  const pageLayoutChoices = PAGE_LAYOUT_VALUES.map(
    (value) => [value, copy.pageLayouts[value]] as const,
  );
  const fitModeChoices = FIT_MODE_VALUES.map((value) => [value, copy.fitModes[value]] as const);
  const scopeChoices = [
    ['title', copy.scopeTitle],
    ['global', copy.scopeGlobal],
  ] as const;

  return (
    <div className="mt-6 flex flex-col gap-6">
      <ChoiceGroup
        label={copy.readingMode}
        choices={readingModeChoices}
        value={selected.readingMode}
        onChoose={(readingMode) => change({ readingMode })}
      />
      <ChoiceGroup
        label={copy.pageLayout}
        choices={pageLayoutChoices}
        value={selected.pageLayout}
        currentText={
          selected.pageLayout === 'smartSpread'
            ? copy.currentChoice(copy.pageLayouts.smartSpread)
            : undefined
        }
        onChoose={(pageLayout) => change({ pageLayout })}
      />
      <ChoiceGroup
        label={copy.fitMode}
        choices={fitModeChoices}
        value={selected.fitMode}
        onChoose={(fitMode) => change({ fitMode })}
      />
      <SliderRow
        label={copy.stripGap}
        value={selected.verticalGapPx}
        min={0}
        max={READER_STRIP_GAP_MAX}
        step={1}
        format={(value) => `${value}px`}
        onChange={(verticalGapPx) => change({ verticalGapPx })}
      />
      <ColorRow
        label={copy.backgroundColor}
        value={selected.backgroundColor}
        onChange={(backgroundColor) => change({ backgroundColor })}
      />
      <div className="flex flex-col gap-2">
        <ChoiceGroup
          label={copy.appliesTo}
          choices={scopeChoices}
          value={scope}
          onChoose={setScope}
        />
        <p className="text-sm text-stage-muted-foreground">
          {scope === 'title' ? copy.scopeTitleHelp : copy.scopeGlobalHelp}
        </p>
        {/* Only the title is reset here; the defaults reset lives in More settings. */}
        {scope === 'title' && onResetTitleSettings ? (
          <Button
            variant="ghost"
            size="sm"
            className="self-start text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground"
            onClick={onResetTitleSettings}
          >
            {copy.resetTitleSettings}
          </Button>
        ) : null}
      </div>
      {onOpenShortcuts ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start gap-2 text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground"
          aria-keyshortcuts="?"
          onClick={onOpenShortcuts}
        >
          {copy.keyboardShortcuts}
          <Kbd tone="stage">?</Kbd>
        </Button>
      ) : null}
      {moreSettingsLink}
    </div>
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
