import { useId, useRef, type ReactNode, type RefObject } from 'react';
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
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function choiceEntries<T extends string>(labels: Readonly<Record<T, string>>) {
  const choices: (readonly [T, string])[] = [];
  for (const key in labels) {
    if (Object.hasOwn(labels, key)) choices.push([key, labels[key]]);
  }
  return choices;
}

const READING_MODE_CHOICES = choiceEntries(READER_MODE_LABELS);
const PAGE_LAYOUT_CHOICES = choiceEntries(READER_LAYOUT_LABELS).filter(
  ([choice]) => choice !== 'smartSpread',
);
const FIT_MODE_CHOICES = choiceEntries(READER_FIT_LABELS);

const SCOPE_CHOICES = [
  ['title', 'This title'],
  ['global', 'All titles'],
] as const;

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
}: ReaderSettingsSheetProps) {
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
        aria-label="Reader settings"
        surface="reader"
        className="overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          settingsButtonRef?.current?.focus();
        }}
      >
        <SheetHeader>
          <SheetTitle>Reader settings</SheetTitle>
          <SheetDescription>Quick choices for this title, on the reading stage.</SheetDescription>
        </SheetHeader>
        <QuickSettings
          settings={settings}
          globalSettings={globalSettings ?? settings}
          onChangeSettings={onChangeSettings}
          onResetTitleSettings={onResetTitleSettings}
          moreSettingsLink={moreSettingsLink}
          onOpenShortcuts={onOpenShortcuts}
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
}: {
  readonly settings: ReaderSettings;
  readonly globalSettings: ReaderSettings;
  readonly onChangeSettings: ReaderSettingsChangeHandler | undefined;
  readonly onResetTitleSettings: (() => void) | undefined;
  readonly moreSettingsLink: ReactNode;
  readonly onOpenShortcuts: (() => void) | undefined;
}) {
  const [scope, setScope] = useStateReducer<ReaderSettingsScope, ReaderSettingsScope>(
    (_current, next) => next,
    'title',
  );
  const change = (patch: Partial<ReaderSettings>) => onChangeSettings?.(patch, scope);
  const selected = scope === 'title' ? settings : globalSettings;

  return (
    <div className="mt-6 flex flex-col gap-6">
      <ChoiceGroup
        label={READER_SETTING_PRESENTATION.readingMode.label}
        choices={READING_MODE_CHOICES}
        value={selected.readingMode}
        onChoose={(readingMode) => change({ readingMode })}
      />
      <ChoiceGroup
        label={READER_SETTING_PRESENTATION.pageLayout.label}
        choices={PAGE_LAYOUT_CHOICES}
        value={selected.pageLayout}
        currentText={
          selected.pageLayout === 'smartSpread'
            ? `Current choice: ${READER_LAYOUT_LABELS.smartSpread}`
            : undefined
        }
        onChoose={(pageLayout) => change({ pageLayout })}
      />
      <ChoiceGroup
        label={READER_SETTING_PRESENTATION.fitMode.label}
        choices={FIT_MODE_CHOICES}
        value={selected.fitMode}
        onChoose={(fitMode) => change({ fitMode })}
      />
      <SliderRow
        label={READER_SETTING_PRESENTATION.verticalGapPx.label}
        value={selected.verticalGapPx}
        min={0}
        max={READER_STRIP_GAP_MAX}
        step={1}
        format={(value) => `${value}px`}
        onChange={(verticalGapPx) => change({ verticalGapPx })}
      />
      <ColorRow
        label={READER_SETTING_PRESENTATION.backgroundColor.label}
        value={selected.backgroundColor}
        onChange={(backgroundColor) => change({ backgroundColor })}
      />
      <div className="flex flex-col gap-2">
        <ChoiceGroup label="Applies to" choices={SCOPE_CHOICES} value={scope} onChoose={setScope} />
        <p className="text-sm text-stage-muted-foreground">
          {scope === 'title'
            ? 'Changes apply to this title only.'
            : 'Changes update your defaults for every title. Title overrides still apply. To reset the defaults, open More settings.'}
        </p>
        {/* Only the title is reset here; the defaults reset lives in More settings. */}
        {scope === 'title' && onResetTitleSettings ? (
          <Button
            variant="ghost"
            size="sm"
            className="self-start text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground"
            onClick={onResetTitleSettings}
          >
            Reset title settings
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
          Keyboard shortcuts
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
}: {
  diagnostics: ReaderMetricsSnapshot;
  onClear?: (() => void) | undefined;
}) {
  const rows: readonly [string, string][] = [
    ['Pages loaded', String(diagnostics.pageLoads)],
    ['Page failures', String(diagnostics.pageFailures)],
    ['Cache hits', String(diagnostics.cacheHits)],
    ['Cache misses', String(diagnostics.cacheMisses)],
    ['Last page load', `${diagnostics.lastLoadMs} ms`],
    ['Slowest page load', `${diagnostics.maxLoadMs} ms`],
    ['Prefetch runs', String(diagnostics.prefetchRuns)],
    ['Prefetched pages', String(diagnostics.prefetchPages)],
    ['Prefetch failures', String(diagnostics.prefetchFailures)],
    ['Prefetched bytes', formatBytes(diagnostics.prefetchedBytes)],
    ['Last prefetch', `${diagnostics.lastPrefetchMs} ms`],
  ];

  return (
    <section
      aria-label="Reader diagnostics"
      data-testid="reader-diagnostics"
      className="flex flex-col gap-3"
    >
      <div>
        <p className="text-sm font-medium text-stage-foreground">Reader diagnostics</p>
        <p className="text-sm text-stage-muted-foreground">
          Page, cache, and prefetch timings for this reading session.
        </p>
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
          aria-label="Recent events"
        >
          {diagnostics.events.slice(0, 6).map((event) => (
            <li key={event.id} className="flex justify-between gap-2">
              <span>
                {event.kind === 'page'
                  ? `Page ${event.pageIndex !== undefined ? event.pageIndex + 1 : '?'}`
                  : `Prefetch ${event.pages ?? 0}`}
              </span>
              <span className="text-stage-muted-foreground tabular-nums">
                {event.status} · {event.durationMs} ms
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
          Clear diagnostics
        </Button>
      ) : null}
    </section>
  );
}
