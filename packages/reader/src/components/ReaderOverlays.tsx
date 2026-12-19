import { useRef, type ReactNode, type RefObject } from 'react';
import { withLabelDefaults } from '../ui/label-defaults.js';
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  GlassSurface,
} from '@app/design-system';
import { ReaderBackPill, type ReaderBackPillLabels } from '../ui/reader-back-pill.js';
import {
  ReaderChrome,
  ReaderViewToggle,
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
  readonly cancel: string;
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

/** A flat stage text button for the stage dialogs: stage ink, plate-tint hover, ring, scale press. */
const STAGE_TEXT_BUTTON =
  'inline-flex h-11 items-center justify-center gap-2 rounded-control px-3 type-label text-stage-foreground outline-none transition-transform hover:bg-stage-foreground/10 focus-visible:ring-2 focus-visible:ring-stage-foreground active:scale-96 disabled:pointer-events-none disabled:opacity-30 motion-reduce:active:scale-100';

/**
 * Phone extras in the More dialog: the same view toggle as the `md` bar (icons and labels), then
 * the page steps and fullscreen as flat stage buttons.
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
      <div className="flex flex-col gap-2">
        {/* The toggle group carries the same name; the visible caption is for sighted readers. */}
        <p aria-hidden="true" className="type-label text-stage-muted-foreground">
          {copy.view}
        </p>
        <ReaderViewToggle
          mode={mode}
          onModeChange={(next) => run(() => onModeChange(next))}
          labels={copy}
          showLabels="always"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={STAGE_TEXT_BUTTON}
          disabled={!onPrevious}
          onClick={() => run(onPrevious)}
        >
          {copy.previousPage}
        </button>
        <button
          type="button"
          className={STAGE_TEXT_BUTTON}
          disabled={!onNext}
          onClick={() => run(onNext)}
        >
          {copy.nextPage}
        </button>
        <button type="button" className={STAGE_TEXT_BUTTON} onClick={() => run(onToggleFullscreen)}>
          {copy.maximize}
        </button>
      </div>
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent tone="reader" size="md" finalFocus={trigger} closeLabel={copy.close}>
        <DialogHeader>
          <DialogTitle>{copy.chapterActionsTitle}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {compactControls}
          {onMarkRead ? (
            <>
              <Button
                variant="ghost"
                className={'text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground'}
                onClick={() => {
                  void onMarkRead(true);
                  onOpenChange(false);
                }}
              >
                {copy.markChapterRead}
              </Button>
              <Button
                variant="ghost"
                className={'text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground'}
                onClick={() => {
                  void onMarkRead(false);
                  onOpenChange(false);
                }}
              >
                {copy.markChapterUnread}
              </Button>
            </>
          ) : null}
          {onMarkPreviousRead ? (
            <Button
              variant="ghost"
              className={'text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground'}
              onClick={() => {
                void onMarkPreviousRead();
                onOpenChange(false);
              }}
            >
              {copy.markPreviousChaptersRead}
            </Button>
          ) : null}
          {diagnostics ? (
            <ReaderDiagnosticsPanel
              diagnostics={diagnostics}
              onClear={onClearDiagnostics}
              labels={copy}
            />
          ) : null}
          <Button
            variant="ghost"
            className="text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground"
            onClick={() => onOpenChange(false)}
          >
            {copy.cancel}
          </Button>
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
  const stageButton = 'text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground';
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent tone="reader" size="sm" closeLabel={copy.close}>
        <DialogHeader>
          <DialogTitle>{copy.chapterComplete}</DialogTitle>
          <DialogDescription>
            {onNextChapter ? copy.readyForNextChapter : copy.lastAvailableChapter}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          {onMarkRead ? (
            <Button
              variant="ghost"
              className={stageButton}
              onClick={() => {
                void onMarkRead(true);
                onOpenChange(false);
              }}
            >
              {copy.markReadAndClose}
            </Button>
          ) : null}
          {onClose ? (
            <Button variant="ghost" className={stageButton} onClick={onClose}>
              {copy.closeReader}
            </Button>
          ) : null}
          <Button variant="ghost" className={stageButton} onClick={() => onOpenChange(false)}>
            {copy.backToChapter}
          </Button>
          {onPreviousChapter ? (
            <Button variant="ghost" className={stageButton} onClick={onPreviousChapter}>
              {copy.previousChapter}
            </Button>
          ) : null}
          {onNextChapter ? <Button onClick={onNextChapter}>{copy.readNextChapter}</Button> : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
