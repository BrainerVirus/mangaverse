import { useRef, type ReactNode, type RefObject } from 'react';
import { withLabelDefaults } from '../ui/label-defaults.js';
import {
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  GlassSurface,
} from '@app/design-system';
import {
  Check,
  CheckCheck,
  CircleDashed,
  Columns2,
  ListChecks,
  Maximize2,
  RectangleVertical,
  Rows3,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import {
  READER_STAGE_BUTTON_CLASS,
  READER_STAGE_FILLED_BUTTON_CLASS,
  READER_STAGE_OUTLINE_BUTTON_CLASS,
} from '../ui/stage-button.js';
import { ReaderBackPill, type ReaderBackPillLabels } from '../ui/reader-back-pill.js';
import {
  ReaderChrome,
  DEFAULT_READER_CHROME_LABELS,
  type ReaderChromeLabels,
} from '../ui/reader-chrome.js';
import type { KeyboardShortcut, ReaderSettings } from '@app/shared';
import type { ReaderMetricsSnapshot } from '../core/reader-metrics.js';
import type { ReaderStatusMessage } from './use-reader-status.js';
import {
  ReaderDiagnosticsPanel,
  ReaderSettingsSheet,
  DEFAULT_READER_DIAGNOSTICS_PANEL_LABELS,
  DEFAULT_READER_SETTINGS_SHEET_LABELS,
  type ReaderDiagnosticsPanelLabels,
  type ReaderSettingsSheetLabels,
  type ReaderSettingsChangeHandler,
} from './reader-settings-sheet.js';
import {
  ReaderShortcutsDialog,
  DEFAULT_READER_SHORTCUTS_DIALOG_LABELS,
  type ReaderShortcutsDialogLabels,
} from './reader-shortcuts-dialog.js';

export interface ReaderOverlaysLabels
  extends
    ReaderChromeLabels,
    ReaderSettingsSheetLabels,
    ReaderDiagnosticsPanelLabels,
    ReaderShortcutsDialogLabels {
  readonly chapterActionsTitle: string;
  readonly markChapterRead: string;
  readonly markChapterUnread: string;
  readonly markPreviousChaptersRead: string;
  /** Retained for host label maps; the chapter actions no longer show a Cancel. */
  readonly cancel: string;
  readonly pageGroup: string;
  readonly progressGroup: string;
  readonly caughtUp: string;
  readonly chapterComplete: string;
  readonly readyForNextChapter: string;
  readonly lastAvailableChapter: string;
  readonly markReadAndClose: string;
  readonly backToChapter: string;
  readonly readNextChapter: string;
}

export const DEFAULT_READER_OVERLAYS_LABELS: ReaderOverlaysLabels = {
  ...DEFAULT_READER_CHROME_LABELS,
  ...DEFAULT_READER_SETTINGS_SHEET_LABELS,
  ...DEFAULT_READER_DIAGNOSTICS_PANEL_LABELS,
  ...DEFAULT_READER_SHORTCUTS_DIALOG_LABELS,
  chapterActionsTitle: 'Chapter actions',
  markChapterRead: 'Mark chapter read',
  markChapterUnread: 'Mark chapter unread',
  markPreviousChaptersRead: 'Mark previous chapters read',
  cancel: 'Cancel',
  pageGroup: 'Page',
  progressGroup: 'Progress',
  caughtUp: 'You’re caught up',
  chapterComplete: 'Chapter complete',
  readyForNextChapter: 'Ready for the next chapter?',
  lastAvailableChapter: 'You reached the last available chapter.',
  markReadAndClose: 'Mark read & close',
  backToChapter: 'Back to chapter',
  readNextChapter: 'Read next chapter',
};

export interface ReaderOverlaysProps {
  readonly chapterTitle: string;
  readonly seriesTitle: string | undefined;
  readonly sourceName: string | undefined;
  /** The open chapter is fully saved and the connection is offline. */
  readonly offline?: boolean;
  readonly currentPage: number;
  readonly totalPages: number;
  readonly visible: boolean;
  /** The phone class (< `md`) from the measured viewport; see ReaderChrome. */
  readonly phoneLayout: boolean;
  readonly mode: 'single' | 'double' | 'scroll';
  readonly settingsOpen: boolean;
  readonly settings: ReaderSettings;
  readonly globalSettings: ReaderSettings | undefined;
  readonly moreSettingsLink: ReactNode;
  readonly status: ReaderStatusMessage | null;
  readonly chapterEndOpen: boolean;
  readonly chapterActionsOpen: boolean;
  readonly shortcutsOpen: boolean;
  readonly diagnostics: ReaderMetricsSnapshot | undefined;
  readonly settingsButtonRef: RefObject<HTMLButtonElement | null>;
  readonly onClose: (() => void) | undefined;
  readonly onPageChange: (page: number) => void;
  readonly renderPagePreview: (page: number) => ReactNode;
  readonly onModeChange: (mode: 'single' | 'double' | 'scroll' | 'webtoon') => void;
  readonly onOpenSettings: () => void;
  readonly onOpenChapterActions: () => void;
  readonly onToggleFullscreen: () => void;
  /** The configured bindings (defaults filled in) behind the chrome Kbd hints. */
  readonly shortcuts: readonly KeyboardShortcut[];
  readonly onCloseSettings: () => void;
  readonly onShortcutsOpenChange: (open: boolean) => void;
  readonly onOpenShortcuts: () => void;
  readonly onChangeSettings: ReaderSettingsChangeHandler | undefined;
  readonly onResetTitleSettings: (() => void) | undefined;
  readonly onClearDiagnostics: () => void;
  readonly onChapterEndOpenChange: (open: boolean) => void;
  readonly onChapterActionsOpenChange: (open: boolean) => void;
  readonly onNextChapter: (() => void) | undefined;
  readonly onPreviousChapter: (() => void) | undefined;
  readonly onMarkRead: ((completed: boolean) => void | Promise<void>) | undefined;
  readonly onMarkPreviousRead: (() => void | Promise<void>) | undefined;
  /** Caller-supplied copy; each key falls back to the English default. */
  readonly labels?: Partial<ReaderOverlaysLabels> | undefined;
}

/** Chrome, sheets and dialogs: everything that floats above the reading surface. */
export function ReaderOverlays({
  chapterTitle,
  seriesTitle,
  sourceName,
  offline = false,
  currentPage,
  totalPages,
  visible,
  mode,
  settingsOpen,
  settings,
  globalSettings,
  moreSettingsLink,
  status,
  chapterEndOpen,
  chapterActionsOpen,
  shortcutsOpen,
  diagnostics,
  phoneLayout,
  settingsButtonRef,
  onClose,
  onPageChange,
  renderPagePreview,
  onModeChange,
  onOpenSettings,
  onOpenChapterActions,
  onToggleFullscreen,
  shortcuts,
  onCloseSettings,
  onShortcutsOpenChange,
  onOpenShortcuts,
  onChangeSettings,
  onResetTitleSettings,
  onClearDiagnostics,
  onChapterEndOpenChange,
  onChapterActionsOpenChange,
  onNextChapter,
  onPreviousChapter,
  onMarkRead,
  onMarkPreviousRead,
  labels,
}: ReaderOverlaysProps) {
  const copy = withLabelDefaults(DEFAULT_READER_OVERLAYS_LABELS, labels);
  const chapterActionsButtonRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <ReaderChrome
        visible={visible}
        labels={copy}
        phoneLayout={phoneLayout}
        onClose={onClose}
        // With the transition screen off, the last page's Next has nowhere to go.
        onChapterEnd={
          settings.showChapterTransition ? () => onChapterEndOpenChange(true) : undefined
        }
        chapterTitle={chapterTitle}
        seriesTitle={seriesTitle}
        {...(sourceName !== undefined ? { sourceName } : {})}
        offline={offline}
        currentPage={currentPage}
        totalPages={totalPages}
        showPageNumber={settings.showPageNumber}
        onPageChange={onPageChange}
        renderPagePreview={renderPagePreview}
        mode={mode}
        onModeChange={onModeChange}
        onOpenSettings={onOpenSettings}
        onOpenChapterActions={onOpenChapterActions}
        chapterActionsButtonRef={chapterActionsButtonRef}
        settingsButtonRef={settingsButtonRef}
        onToggleFullscreen={onToggleFullscreen}
        onPreviousChapter={onPreviousChapter}
        onNextChapter={onNextChapter}
        onOpenShortcuts={onOpenShortcuts}
        shortcuts={shortcuts}
      />

      <ReaderSettingsSheet
        labels={copy}
        open={settingsOpen}
        seriesTitle={seriesTitle}
        stripMode={mode === 'scroll'}
        phoneLayout={phoneLayout}
        settings={settings}
        globalSettings={globalSettings}
        onChangeSettings={onChangeSettings}
        onResetTitleSettings={onResetTitleSettings}
        onClose={onCloseSettings}
        settingsButtonRef={settingsButtonRef}
        moreSettingsLink={moreSettingsLink}
        onOpenShortcuts={onOpenShortcuts}
      />
      <ReaderShortcutsDialog
        open={shortcutsOpen}
        shortcuts={shortcuts}
        onOpenChange={onShortcutsOpenChange}
        labels={copy}
      />
      <ReaderStatus status={status} reservePhoneChrome={visible && phoneLayout} />
      <ChapterActions
        open={chapterActionsOpen}
        trigger={chapterActionsButtonRef}
        onOpenChange={onChapterActionsOpenChange}
        onMarkRead={onMarkRead}
        onMarkPreviousRead={onMarkPreviousRead}
        diagnostics={diagnostics}
        onClearDiagnostics={onClearDiagnostics}
        labels={copy}
        compactControls={
          <CompactReaderActions
            mode={mode}
            onModeChange={onModeChange}
            onToggleFullscreen={onToggleFullscreen}
            onPrevious={currentPage > 1 ? () => onPageChange(currentPage - 1) : undefined}
            onNext={
              currentPage < totalPages
                ? () => onPageChange(currentPage + 1)
                : settings.showChapterTransition
                  ? () => onChapterEndOpenChange(true)
                  : undefined
            }
            onClose={() => onChapterActionsOpenChange(false)}
            labels={copy}
          />
        }
      />
      <HiddenReaderExit visible={visible && !phoneLayout} onClose={onClose} labels={copy} />
      {chapterEndOpen ? (
        <ChapterTransition
          onOpenChange={onChapterEndOpenChange}
          onNextChapter={onNextChapter}
          onPreviousChapter={onPreviousChapter}
          onClose={onClose}
          onMarkRead={onMarkRead}
          labels={copy}
        />
      ) : null}
    </>
  );
}

/** A stage tile: icon over label, 44px or more, the plate-tint fill the settings sheet uses. */
const STAGE_TILE =
  'flex min-h-17 flex-1 flex-col items-center justify-center gap-1.5 rounded-control bg-stage-foreground/10 px-2 type-label text-stage-foreground outline-none transition-transform hover:bg-stage-foreground/20 focus-visible:ring-2 focus-visible:ring-stage-foreground active:scale-96 disabled:pointer-events-none disabled:opacity-30 motion-reduce:active:scale-100 [&_svg]:size-5';

const MODE_TILE_ICONS = {
  single: RectangleVertical,
  double: Columns2,
  scroll: Rows3,
} as const;

/** A section heading in the sheet's stage style. */
function StageSectionHeading({ children }: { readonly children: ReactNode }) {
  return (
    <h3 className="type-label font-bold tracking-wider text-stage-muted-foreground uppercase">
      {children}
    </h3>
  );
}

/**
 * Phone extras in the More dialog: the view as three tiles, then the page steps and fullscreen as
 * icon-over-label tiles.
 */
function CompactReaderActions({
  mode,
  onModeChange,
  onToggleFullscreen,
  onPrevious,
  onNext,
  onClose,
  labels: copy,
}: {
  readonly mode: ReaderOverlaysProps['mode'];
  readonly onModeChange: ReaderOverlaysProps['onModeChange'];
  readonly onToggleFullscreen: () => void;
  readonly onPrevious: (() => void) | undefined;
  readonly onNext: (() => void) | undefined;
  readonly onClose: () => void;
  readonly labels: ReaderOverlaysLabels;
}) {
  const run = (action: (() => void) | undefined) => {
    onClose();
    action?.();
  };
  return (
    <div className="flex flex-col gap-4 md:hidden">
      <section className="flex flex-col gap-2">
        {/* The group carries the same name; the visible caption is for sighted readers. */}
        <StageSectionHeading>{copy.view}</StageSectionHeading>
        <fieldset aria-label={copy.view} className="flex min-w-0 gap-1.5 border-0 p-0">
          {(['single', 'double', 'scroll'] as const).map((value) => {
            const Icon = MODE_TILE_ICONS[value];
            const selected = mode === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                className={cn(
                  STAGE_TILE,
                  selected &&
                    'bg-stage-selected text-stage-selected-foreground hover:bg-stage-selected focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-black',
                )}
                onClick={() => run(() => onModeChange(value))}
              >
                <Icon aria-hidden="true" />
                {copy.modes[value]}
              </button>
            );
          })}
        </fieldset>
      </section>
      <section className="flex flex-col gap-2">
        <StageSectionHeading>{copy.pageGroup}</StageSectionHeading>
        <div className="flex gap-1.5">
          <button
            type="button"
            className={STAGE_TILE}
            disabled={!onPrevious}
            onClick={() => run(onPrevious)}
          >
            <SkipBack aria-hidden="true" />
            {copy.previousPage}
          </button>
          <button
            type="button"
            className={STAGE_TILE}
            disabled={!onNext}
            onClick={() => run(onNext)}
          >
            <SkipForward aria-hidden="true" />
            {copy.nextPage}
          </button>
          <button type="button" className={STAGE_TILE} onClick={() => run(onToggleFullscreen)}>
            <Maximize2 aria-hidden="true" />
            {copy.maximize}
          </button>
        </div>
      </section>
    </div>
  );
}

/**
 * The floating round exit (§7.6): while the chrome is hidden at every width, and always on
 * phones, where the bottom band carries no title bar (the top inset reserves its corner).
 */
function HiddenReaderExit({
  visible,
  onClose,
  labels,
}: {
  /** Whether a title control already offers the way out. */
  visible: boolean;
  onClose: (() => void) | undefined;
  labels: ReaderBackPillLabels;
}) {
  if (visible || !onClose) return null;
  return (
    // Where the pending stage put it, below the desktop title bar.
    <div data-testid="reader-exit" className="below-title-bar fixed left-4 z-50 mt-3">
      <ReaderBackPill variant="round" onClick={onClose} labels={labels} />
    </div>
  );
}

/**
 * Transient reader feedback; the reading surface stays where it is. The live
 * region is always mounted so a message is announced when it arrives and the
 * pill sits above the phone chrome band while that chrome is showing.
 */
function ReaderStatus({
  status,
  reservePhoneChrome,
}: {
  readonly status: ReaderStatusMessage | null;
  readonly reservePhoneChrome: boolean;
}) {
  return (
    <output
      data-testid="reader-status"
      aria-live="polite"
      className={cn(
        'dark pointer-events-none fixed inset-x-0 z-50 mx-auto block w-fit',
        reservePhoneChrome ? 'safe-area-bottom bottom-32' : 'bottom-12',
      )}
    >
      {status === null ? null : (
        <div
          key={status.id}
          data-testid="reader-status-pill"
          data-tone={status.tone}
          className="relative isolate overflow-hidden rounded-full"
        >
          <GlassSurface
            level="stage"
            tone="reader"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
          />
          <span className="relative block px-3 py-1 type-meta text-stage-foreground">
            {status.message}
          </span>
        </div>
      )}
    </output>
  );
}

/** A 48px progress row: 20px icon, 12px gap, left-aligned 14/500 label. */
const STAGE_ROW =
  'flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-start text-sm font-medium text-stage-foreground outline-none transition-transform hover:bg-stage-foreground/10 focus-visible:ring-2 focus-visible:ring-stage-foreground active:scale-96 motion-reduce:active:scale-100 [&_svg]:size-5 [&_svg]:shrink-0';

function ChapterActions({
  open,
  trigger,
  onOpenChange,
  onMarkRead,
  onMarkPreviousRead,
  diagnostics,
  onClearDiagnostics,
  compactControls,
  labels: copy,
}: {
  open: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
  onOpenChange: (open: boolean) => void;
  onMarkRead?: ((completed: boolean) => void | Promise<void>) | undefined;
  onMarkPreviousRead?: (() => void | Promise<void>) | undefined;
  diagnostics: ReaderMetricsSnapshot | undefined;
  onClearDiagnostics: () => void;
  compactControls: ReactNode;
  labels: ReaderOverlaysLabels;
}) {
  const done = (action: () => void | Promise<void>) => () => {
    void action();
    onOpenChange(false);
  };
  const hasProgress = onMarkRead !== undefined || onMarkPreviousRead !== undefined;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent tone="reader" size="sm" finalFocus={trigger} closeLabel={copy.close}>
        <DialogHeader>
          <DialogTitle>{copy.chapterActionsTitle}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {compactControls}
          {hasProgress ? (
            <section className="flex flex-col gap-1">
              <StageSectionHeading>{copy.progressGroup}</StageSectionHeading>
              {onMarkRead ? (
                <>
                  <button
                    type="button"
                    className={STAGE_ROW}
                    onClick={done(() => onMarkRead(true))}
                  >
                    <CheckCheck aria-hidden="true" />
                    {copy.markChapterRead}
                  </button>
                  <button
                    type="button"
                    className={STAGE_ROW}
                    onClick={done(() => onMarkRead(false))}
                  >
                    <CircleDashed aria-hidden="true" />
                    {copy.markChapterUnread}
                  </button>
                </>
              ) : null}
              {onMarkPreviousRead ? (
                <button type="button" className={STAGE_ROW} onClick={done(onMarkPreviousRead)}>
                  <ListChecks aria-hidden="true" />
                  {copy.markPreviousChaptersRead}
                </button>
              ) : null}
            </section>
          ) : null}
          {diagnostics ? (
            <ReaderDiagnosticsPanel
              diagnostics={diagnostics}
              onClear={onClearDiagnostics}
              labels={copy}
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ChapterTransition({
  onOpenChange,
  onNextChapter,
  onPreviousChapter,
  onClose,
  onMarkRead,
  labels: copy,
}: {
  onOpenChange: (open: boolean) => void;
  onNextChapter: (() => void) | undefined;
  onPreviousChapter: (() => void) | undefined;
  onClose: (() => void) | undefined;
  onMarkRead: ((completed: boolean) => void | Promise<void>) | undefined;
  labels: ReaderOverlaysLabels;
}) {
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent tone="reader" size="sm" closeLabel={copy.close}>
        <DialogHeader className="items-center text-center sm:text-center">
          {onNextChapter ? null : (
            <span
              aria-hidden="true"
              data-testid="reader-caught-up-seal"
              className="mx-auto flex size-14 -rotate-6 items-center justify-center rounded-full border-2 border-stage-foreground/60 text-stage-foreground"
            >
              <Check className="size-7" />
            </span>
          )}
          <DialogTitle>{copy.chapterComplete}</DialogTitle>
          {onNextChapter ? (
            <DialogDescription>{copy.readyForNextChapter}</DialogDescription>
          ) : (
            <>
              <p className="text-lg font-semibold text-stage-foreground">{copy.caughtUp}</p>
              <DialogDescription>{copy.lastAvailableChapter}</DialogDescription>
            </>
          )}
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {onNextChapter ? (
            <button
              type="button"
              className={cn(READER_STAGE_FILLED_BUTTON_CLASS, 'w-full')}
              onClick={onNextChapter}
            >
              {copy.readNextChapter}
            </button>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={cn(READER_STAGE_OUTLINE_BUTTON_CLASS, 'w-full')}
              onClick={() => onOpenChange(false)}
            >
              {copy.backToChapter}
            </button>
            {onMarkRead ? (
              <button
                type="button"
                className={cn(READER_STAGE_OUTLINE_BUTTON_CLASS, 'w-full')}
                onClick={() => {
                  void onMarkRead(true);
                  onOpenChange(false);
                }}
              >
                {copy.markReadAndClose}
              </button>
            ) : null}
          </div>
          {onPreviousChapter ? (
            <button
              type="button"
              className={cn(READER_STAGE_OUTLINE_BUTTON_CLASS, 'w-full')}
              onClick={onPreviousChapter}
            >
              {copy.previousChapter}
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              className={cn(READER_STAGE_BUTTON_CLASS, 'w-full text-stage-muted-foreground')}
              onClick={onClose}
            >
              {copy.closeReader}
            </button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
