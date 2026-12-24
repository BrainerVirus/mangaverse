/* oxlint-disable shadcn/no-inline-styles -- the custom swatch previews the saved colour, a runtime CSS value that cannot be a static class. */
import { useId, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { withLabelDefaults } from '../ui/label-defaults.js';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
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
  Sheet,
  SheetBody,
  SheetClose,
  SheetLabel,
  SheetSection,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Slider,
  GearIcon,
  TapIcon,
  cn,
  sheetRowClass,
  useStateReducer,
} from '@app/design-system';
import { fadeIn, fadeOut, useGsapContext, useReducedMotion } from '@app/design-system/motion';
import {
  KEYBOARD_SHORTCUT_ACTION_LABELS,
  READER_FIT_LABELS,
  READER_LAYOUT_LABELS,
  READER_MODE_LABELS,
  READER_SETTING_PRESENTATION,
  READER_STRIP_GAP_MAX,
  defaultKeyboardShortcuts,
  formatKeyboardShortcut,
  type KeyboardShortcut,
  type KeyboardShortcutAction,
  type ReaderSettings,
} from '@app/shared';
import { READER_STAGE_BUTTON_CLASS } from '../ui/stage-button.js';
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
  /** The phone's short sheet: its title and its two rows. */
  readonly view: string;
  /** Draws the tap zones over the page again. */
  readonly showTapZones: string;
  readonly settings: string;
  readonly readingMode: string;
  readonly pageLayout: string;
  readonly fitMode: string;
  readonly stripGap: string;
  readonly backgroundColor: string;
  /** What the background colour changes, shown under the swatches. */
  readonly backgroundColorHint?: string;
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
  /** The Keyboard section's heading (short, like the book's "Keyboard"). */
  readonly keyboardSection?: string;
  /** The Page layout tiles, in the short form the tiles carry. */
  readonly layoutTiles?: Readonly<Record<'auto' | 'single' | 'double', string>>;
  /** The key-hint rows' action names (the same copy the `?` help shows). */
  readonly shortcutActions: Readonly<Record<KeyboardShortcutAction, string>>;
  /** The key-hint row for the previous/next page pair. */
  readonly turnPage?: string;
  /** The last key-hint row, which opens the `?` help. */
  readonly allShortcuts?: string;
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
  view: 'View',
  showTapZones: 'Show tap zones',
  settings: 'Settings',
  readingMode: READER_SETTING_PRESENTATION.readingMode.label,
  pageLayout: READER_SETTING_PRESENTATION.pageLayout.label,
  fitMode: READER_SETTING_PRESENTATION.fitMode.label,
  stripGap: READER_SETTING_PRESENTATION.verticalGapPx.label,
  backgroundColor: READER_SETTING_PRESENTATION.backgroundColor.label,
  backgroundColorHint: READER_SETTING_PRESENTATION.backgroundColor.description,
  readingModes: READER_MODE_LABELS,
  pageLayouts: READER_LAYOUT_LABELS,
  fitModes: READER_FIT_LABELS,
  currentChoice: (choice) => `Current choice: ${choice}`,
  scopeTitle: 'This title',
  scopeGlobal: 'All titles',
  appliesTo: 'Applies to',
  scopeTitleHelp: 'Changes apply to this title only.',
  scopeTitleHelpFor: (title) => `Changes apply to ${title} only.`,
  scopeGlobalHelp: 'Changes your defaults for every title. Title overrides still win.',
  resetTitleSettings: 'Reset title settings',
  keyboardShortcuts: READER_SETTING_PRESENTATION.keyboardShortcuts.label,
  keyboardSection: 'Keyboard',
  layoutTiles: { auto: 'Auto', single: 'Single', double: 'Double' },
  shortcutActions: KEYBOARD_SHORTCUT_ACTION_LABELS,
  turnPage: 'Turn page',
  allShortcuts: 'All shortcuts',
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
  /** The reader's own sections (view tools, a phone's chapter actions), after the settings. */
  extraSections?: ReactNode;
  /**
   * Draws the tap zones over the page; the host closes the sheet. With it, a phone's sheet opens on
   * the short View page, whose Settings row turns the same sheet to the full settings.
   */
  onShowTapZones?: (() => void) | undefined;
  /** Opens the `?` shortcuts help; the sheet closes first (top-layer stacking). */
  onOpenShortcuts?: (() => void) | undefined;
  /** The series being read, named in the title scope's help. */
  seriesTitle?: string | undefined;
  /**
   * Whether the reader is showing the vertical strip now (the resolved mode). The strip gap
   * shows only then, and Layout, which only pages use, is disabled with a reason.
   */
  stripMode?: boolean | undefined;
  /** The configured bindings for the key hints; defaults for the reading mode when omitted. */
  shortcuts?: readonly KeyboardShortcut[] | undefined;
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

/** A labelled stage tile row: the label names the radio group it sits over. */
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
  readonly options: readonly { value: T; label: string; icon?: ReactNode }[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
  /** Two columns (four long options) instead of one row. */
  readonly grid?: boolean;
  readonly hint?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <SheetLabel>{label}</SheetLabel>
      {/* A disabled group dims as one, its checked tile included (it must not read as active). */}
      <SegmentedControl
        label={label}
        value={value}
        options={options}
        onChange={onChange}
        disabled={disabled}
        tone="stage"
        fill
        {...(grid ? { className: 'grid-flow-row grid-cols-2' } : {})}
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
 * The background swatches as one native radio group (one tab stop, arrow keys), the custom tile
 * included: a visually hidden native colour input behind a swatch, exposed as a radio of the same
 * group so assistive technology reports which option is checked. Every tile is `relative`, so its
 * visually hidden input sits in its own tile and a focused swatch scrolls into view.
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
  // A custom colour paints its own dot so the picker previews the chosen value;
  // the fixed swatches stay on their static CSS fills.
  const customStyle: CSSProperties | undefined =
    checked === 'custom' ? { backgroundColor: value, backgroundImage: 'none' } : undefined;
  const tile =
    'relative flex min-h-16 cursor-pointer flex-col items-center gap-1.5 rounded-control py-1 type-micro font-semibold text-stage-muted-foreground has-checked:text-stage-foreground';
  const dot =
    'size-8.5 rounded-full ring-1 ring-stage-foreground/30 peer-checked:outline-2 peer-checked:outline-offset-3 peer-checked:outline-stage-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-stage-foreground peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-black/90';
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid grid-cols-6 gap-1.5"
      data-testid="reader-background-swatches"
    >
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
      <label htmlFor={customId} className={tile}>
        <input
          id={customId}
          type="color"
          role="radio"
          aria-checked={checked === 'custom'}
          aria-label={copy.backgrounds.custom}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          data-reader-swatch="custom"
          {...(customStyle === undefined ? {} : { style: customStyle })}
          className={cn(
            dot,
            checked === 'custom' && 'outline-2 outline-offset-3 outline-stage-foreground',
          )}
        />
        <span>{copy.backgrounds.custom}</span>
      </label>
    </div>
  );
}

/** The checked option of the first group: where focus lands when the full settings show. */
const FIRST_CHOICE = '[data-slot="segmented-control-item"][data-checked]';

/** Mounted while open, so a phone's sheet starts on its View page every time. */
export function ReaderSettingsSheet({ open, ...props }: ReaderSettingsSheetProps) {
  return open ? <OpenReaderSettingsSheet {...props} /> : null;
}

function OpenReaderSettingsSheet({
  settings,
  globalSettings,
  onChangeSettings,
  onResetTitleSettings,
  onClose,
  settingsButtonRef,
  moreSettingsLink,
  extraSections,
  onShowTapZones,
  onOpenShortcuts,
  seriesTitle,
  stripMode = false,
  shortcuts,
  phoneLayout = false,
  labels,
}: Omit<ReaderSettingsSheetProps, 'open'>) {
  const copy = withLabelDefaults(DEFAULT_READER_SETTINGS_SHEET_LABELS, labels);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRequestedRef = useRef(false);
  const reducedMotion = useReducedMotion();
  const side = phoneLayout ? 'bottom' : 'right';
  const [full, setFull] = useStateReducer<boolean, boolean>((_current, next) => next, false);
  const viewPage = phoneLayout && onShowTapZones !== undefined && !full;
  const showFullSettings = () => {
    // The pressed row leaves with its page, so focus moves on to the new page's first choice.
    flushSync(() => setFull(true));
    sheetRef.current?.querySelector<HTMLElement>(FIRST_CHOICE)?.focus();
  };
  useGsapContext(sheetRef, () => {
    if (sheetRef.current === null) return;
    fadeIn(sheetRef.current, { reducedMotion });
  }, [reducedMotion, side]);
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
    const tween = fadeOut(sheetRef.current, { reducedMotion, overwrite: 'auto' });
    // The public options type loses GSAP's callback keys in its declaration
    // emit, so attach the completion after the tween is built.
    tween.eventCallback('onComplete', () => {
      closeRequestedRef.current = false;
      onClose();
    });
  };

  return (
    <Sheet open onOpenChange={handleOpenChange}>
      <SheetContent
        ref={sheetRef}
        side={side}
        layout="fixed"
        aria-label={viewPage ? copy.view : copy.settingsTitle}
        closeLabel={copy.close}
        surface={viewPage ? 'default' : 'reader'}
        slide={false}
        {...(viewPage ? {} : { initialFocus: FIRST_CHOICE })}
        data-reader-settings-side={side}
        {...(phoneLayout ? {} : { className: 'max-w-md' })}
        // A sheet control's pointer release must never reach a reader surface
        // gesture handler, even if a host ever nests the sheet inside the surface.
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          settingsButtonRef?.current?.focus();
        }}
      >
        {viewPage ? (
          <>
            <SheetHeader>
              <SheetTitle>{copy.view}</SheetTitle>
            </SheetHeader>
            <div className="flex flex-col divide-y divide-border">
              <div>
                <button type="button" className={sheetRowClass} onClick={onShowTapZones}>
                  <TapIcon aria-hidden="true" />
                  {copy.showTapZones}
                </button>
              </div>
              <div>
                <button type="button" className={sheetRowClass} onClick={showFullSettings}>
                  <GearIcon aria-hidden="true" />
                  {copy.settings}
                </button>
              </div>
            </div>
          </>
        ) : (
          <QuickSettings
            settings={settings}
            globalSettings={globalSettings ?? settings}
            onChangeSettings={onChangeSettings}
            onResetTitleSettings={onResetTitleSettings}
            moreSettingsLink={moreSettingsLink}
            extraSections={extraSections}
            onOpenShortcuts={onOpenShortcuts}
            onDone={() => handleOpenChange(false)}
            seriesTitle={seriesTitle}
            stripMode={stripMode}
            shortcuts={shortcuts}
            grabHandle={phoneLayout}
            labels={copy}
          />
        )}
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
      className="mx-auto mt-2 mb-0.5 h-1.5 w-10 shrink-0 rounded-badge bg-stage-foreground/35"
    />
  );
}

const READING_MODE_ICONS: Readonly<Record<ReaderSettings['readingMode'], typeof Sparkles>> = {
  auto: Sparkles,
  rtl: ArrowLeft,
  ltr: ArrowRight,
  vertical: ArrowDown,
};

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
    <SheetSection title={copy.readingSection}>
      <SegmentRow
        label={copy.readingMode}
        grid
        options={READING_MODE_VALUES.map((value) => {
          const Icon = READING_MODE_ICONS[value];
          return {
            value,
            label: copy.readingModes[value],
            icon: <Icon aria-hidden="true" />,
          };
        })}
        value={selected.readingMode}
        onChange={(readingMode) => change({ readingMode })}
      />
      <SegmentRow
        label={copy.pageLayout}
        options={PAGE_LAYOUT_VALUES.map((value) => ({
          value,
          label: copy.layoutTiles?.[value] ?? copy.pageLayouts[value],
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
        layout="tiles"
      >
        {FIT_MODE_VALUES.map((value) => {
          const Icon = FIT_ICONS[value];
          return (
            <RadioCard key={value} value={value} tone="stage">
              <Icon aria-hidden="true" />
              <span>{copy.fitModes[value]}</span>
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
    <SheetSection title={copy.stripGap} aside={<SheetLabel as="span">{value}px</SheetLabel>}>
      {/* The heading row carries the label and the value; the slider names itself invisibly. */}
      <Slider
        label={copy.stripGap}
        hideLabel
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
      {copy.backgroundColorHint === undefined ? null : <Hint>{copy.backgroundColorHint}</Hint>}
    </SheetSection>
  );
}

/** The configured keycaps of one action (every binding, joined as separate caps). */
function keycaps(
  shortcuts: readonly KeyboardShortcut[],
  actions: readonly KeyboardShortcutAction[],
): string[] {
  return actions.flatMap((action) => {
    const found = shortcuts.find((candidate) => candidate.action === action);
    return found === undefined ? [] : [formatKeyboardShortcut(found)];
  });
}

const KEY_ROW =
  'flex min-h-9 items-center justify-between gap-3 type-stage-label font-normal text-stage-muted-foreground';

/**
 * The Keyboard section (§7.6): key-hint rows from the configured bindings, label left and
 * keycaps right, then the row that opens the `?` help. "More settings" is its own full-width
 * outlined row at the bottom of the body, not part of this list.
 */
function KeyboardSection({
  shortcuts,
  onOpenShortcuts,
  copy,
}: {
  readonly shortcuts: readonly KeyboardShortcut[];
  readonly onOpenShortcuts: (() => void) | undefined;
  readonly copy: ReaderSettingsSheetLabels;
}) {
  const rows: readonly (readonly [string, string[]])[] = [
    [copy.turnPage ?? copy.shortcutActions.nextPage, keycaps(shortcuts, ['prevPage', 'nextPage'])],
    [copy.shortcutActions.toggleChrome, keycaps(shortcuts, ['toggleChrome'])],
    [copy.shortcutActions.toggleFullscreen, keycaps(shortcuts, ['toggleFullscreen'])],
  ];
  return (
    <SheetSection title={copy.keyboardSection ?? copy.keyboardShortcuts}>
      <ul className="flex flex-col gap-0.5" data-testid="reader-settings-keys">
        {rows
          .filter(([, keys]) => keys.length > 0)
          .map(([label, keys]) => (
            <li key={label} className={KEY_ROW}>
              <span>{label}</span>
              <span className="flex gap-1">
                {keys.map((key) => (
                  <Kbd key={key} tone="stage" size="lg">
                    {key}
                  </Kbd>
                ))}
              </span>
            </li>
          ))}
        {onOpenShortcuts ? (
          <li>
            <button
              type="button"
              className={cn(
                KEY_ROW,
                'w-full rounded-control px-2 outline-none hover:bg-stage-tile focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-black/90',
              )}
              aria-keyshortcuts="?"
              onClick={onOpenShortcuts}
            >
              <span>{copy.allShortcuts ?? copy.keyboardShortcuts}</span>
              <Kbd tone="stage" size="lg">
                ?
              </Kbd>
            </button>
          </li>
        ) : null}
      </ul>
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
      {/* Only the title is reset here; the defaults reset lives in More settings. */}
      {scope === 'title' && onResetTitleSettings ? (
        <button type="button" className={READER_STAGE_BUTTON_CLASS} onClick={onResetTitleSettings}>
          <RotateCcw className="size-4" aria-hidden="true" />
          {copy.resetTitleSettings}
        </button>
      ) : (
        <span />
      )}
      <button
        type="button"
        className="inline-flex h-11 items-center justify-center rounded-control bg-stage-selected px-5 type-label text-stage-selected-foreground outline-none transition-transform hover:opacity-90 focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-black/90 active:scale-96 motion-reduce:active:scale-100"
        onClick={onDone}
      >
        {copy.done}
      </button>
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
  extraSections,
  onOpenShortcuts,
  onDone,
  seriesTitle,
  stripMode,
  shortcuts,
  grabHandle,
  labels: copy,
}: {
  readonly settings: ReaderSettings;
  readonly globalSettings: ReaderSettings;
  readonly onChangeSettings: ReaderSettingsChangeHandler | undefined;
  readonly onResetTitleSettings: (() => void) | undefined;
  readonly moreSettingsLink: ReactNode;
  readonly extraSections: ReactNode;
  readonly onOpenShortcuts: (() => void) | undefined;
  readonly onDone: () => void;
  readonly seriesTitle: string | undefined;
  readonly stripMode: boolean;
  readonly shortcuts: readonly KeyboardShortcut[] | undefined;
  readonly grabHandle: boolean;
  readonly labels: ReaderSettingsSheetLabels;
}) {
  const [scope, setScope] = useStateReducer<ReaderSettingsScope, ReaderSettingsScope>(
    (_current, next) => next,
    'title',
  );
  const change = (patch: Partial<ReaderSettings>) => onChangeSettings?.(patch, scope);
  const selected = scope === 'title' ? settings : globalSettings;
  const bindings =
    shortcuts ??
    (settings.keyboardShortcuts.length > 0
      ? settings.keyboardShortcuts
      : defaultKeyboardShortcuts(settings.readingMode === 'rtl' ? 'rtl' : 'ltr'));
  return (
    <>
      {grabHandle ? <GrabHandle /> : null}
      <SheetHeader>
        {/* The 44px close sits in the title row, so the title and the button share one centre. */}
        <div className="flex items-center justify-between gap-2">
          <SheetTitle>{copy.settingsTitle}</SheetTitle>
          <SheetClose label={copy.close} className="-me-3" />
        </div>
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
        {/* Two lines are always reserved, so switching the scope never resizes the header. */}
        <SheetDescription>{scopeHelpText(scope, seriesTitle, copy)}</SheetDescription>
      </SheetHeader>
      <SheetBody>
        <div className="flex flex-col pt-3.5 pb-3.5">
          <ReadingSection selected={selected} stripMode={stripMode} change={change} copy={copy} />
          <FitSection fitMode={selected.fitMode} change={change} copy={copy} />
          {stripMode ? (
            <StripGapSection value={selected.verticalGapPx} change={change} copy={copy} />
          ) : null}
          <BackgroundSection value={selected.backgroundColor} change={change} copy={copy} />
          {/* Phones have no keyboard to hint at; `?` still opens the help on an attached one. */}
          {!grabHandle && (onOpenShortcuts || bindings.length > 0) ? (
            <KeyboardSection shortcuts={bindings} onOpenShortcuts={onOpenShortcuts} copy={copy} />
          ) : null}
          {extraSections}
          {moreSettingsLink ? (
            <div className="*:w-full *:justify-center border-t border-stage-foreground/10 pt-3.5">
              {moreSettingsLink}
            </div>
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
    <section aria-label={copy.diagnosticsTitle}>
      <details
        data-testid="reader-diagnostics"
        className="group border-t border-stage-foreground/10 pt-1 open:pb-1"
      >
        <summary
          data-testid="reader-diagnostics-toggle"
          className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-control px-1 text-stage-foreground outline-none hover:bg-stage-tile focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-black/90 [&::-webkit-details-marker]:hidden"
        >
          <span className="type-stage-heading text-stage-muted-foreground">
            {copy.diagnosticsTitle}
          </span>
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-stage-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
        </summary>
        <div className="flex flex-col gap-3 pt-2">
          <p className="type-meta text-stage-muted-foreground">{copy.diagnosticsDescription}</p>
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
                      ? copy.pageEvent(
                          event.pageIndex === undefined ? undefined : event.pageIndex + 1,
                        )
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
        </div>
      </details>
    </section>
  );
}
