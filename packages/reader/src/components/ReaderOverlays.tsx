import { useRef, type ReactNode, type RefObject } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  GlassSurface,
} from '@app/design-system';
import { ReaderBackPill } from '../ui/reader-back-pill.js';
import { ReaderChrome, readerModes } from '../ui/reader-chrome.js';
import type { KeyboardShortcut, ReaderSettings } from '@app/shared';
import type { ReaderMetricsSnapshot } from '../core/reader-metrics.js';
import {
  ReaderDiagnosticsPanel,
  ReaderSettingsSheet,
  type ReaderSettingsChangeHandler,
} from './reader-settings-sheet.js';
import { ReaderShortcutsDialog } from './reader-shortcuts-dialog.js';

export interface ReaderOverlaysProps {
  readonly chapterTitle: string;
  readonly seriesTitle: string | undefined;
  readonly sourceName: string | undefined;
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
  readonly status: string | null;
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
}

/** Chrome, sheets and dialogs: everything that floats above the reading surface. */
export function ReaderOverlays({
  chapterTitle,
  seriesTitle,
  sourceName,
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
}: ReaderOverlaysProps) {
  const chapterActionsButtonRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <ReaderChrome
        visible={visible}
        phoneLayout={phoneLayout}
        onClose={onClose}
        // With the transition screen off, the last page's Next has nowhere to go.
        onChapterEnd={
          settings.showChapterTransition ? () => onChapterEndOpenChange(true) : undefined
        }
        chapterTitle={chapterTitle}
        seriesTitle={seriesTitle}
        {...(sourceName !== undefined ? { sourceName } : {})}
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
        open={settingsOpen}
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
      />
      <ReaderStatus message={status} />
      <ChapterActions
        open={chapterActionsOpen}
        trigger={chapterActionsButtonRef}
        onOpenChange={onChapterActionsOpenChange}
        onMarkRead={onMarkRead}
        onMarkPreviousRead={onMarkPreviousRead}
        diagnostics={diagnostics}
        onClearDiagnostics={onClearDiagnostics}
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
          />
        }
      />
      <HiddenReaderExit visible={visible} onClose={onClose} />
      {chapterEndOpen ? (
        <ChapterTransition
          onOpenChange={onChapterEndOpenChange}
          onNextChapter={onNextChapter}
          onPreviousChapter={onPreviousChapter}
          onClose={onClose}
          onMarkRead={onMarkRead}
        />
      ) : null}
    </>
  );
}

function CompactReaderActions({
  mode,
  onModeChange,
  onToggleFullscreen,
  onPrevious,
  onNext,
  onClose,
}: {
  readonly mode: ReaderOverlaysProps['mode'];
  readonly onModeChange: ReaderOverlaysProps['onModeChange'];
  readonly onToggleFullscreen: () => void;
  readonly onPrevious: (() => void) | undefined;
  readonly onNext: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const run = (action: (() => void) | undefined) => {
    onClose();
    action?.();
  };
  return (
    <div className="flex flex-col gap-4 md:hidden">
      <fieldset>
        <legend className="mb-2 type-label">Page layout</legend>
        <div className="flex flex-wrap gap-2">
          {readerModes.map(({ value, label }) => (
            <Button
              key={value}
              variant={mode === value ? 'default' : 'ghost'}
              className={
                mode === value
                  ? 'min-h-11'
                  : 'min-h-11 text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground'
              }
              aria-pressed={mode === value}
              onClick={() => run(() => onModeChange(value))}
            >
              {label}
            </Button>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="ghost"
          className="min-h-11 text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground"
          disabled={!onPrevious}
          onClick={() => run(onPrevious)}
        >
          Previous page
        </Button>
        <Button
          variant="ghost"
          className="min-h-11 text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground"
          disabled={!onNext}
          onClick={() => run(onNext)}
        >
          Next page
        </Button>
        <Button
          variant="ghost"
          className="min-h-11 text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground"
          onClick={() => run(onToggleFullscreen)}
        >
          Maximize
        </Button>
      </div>
    </div>
  );
}

function HiddenReaderExit({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: (() => void) | undefined;
}) {
  if (visible || !onClose) return null;
  return (
    // Where the pending stage put it, below the desktop title bar.
    <div data-testid="reader-exit" className="below-title-bar fixed left-4 z-50 mt-3">
      <ReaderBackPill variant="round" onClick={onClose} />
    </div>
  );
}

/** Chapter action feedback; the reading surface stays where it is. */
function ReaderStatus({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <output
      data-testid="reader-status"
      className="dark pointer-events-none fixed inset-x-0 bottom-12 z-50 mx-auto block w-fit"
    >
      <div className="relative isolate overflow-hidden rounded-full">
        <GlassSurface
          level="stage"
          tone="reader"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        />
        <span className="relative block px-3 py-1 text-xs text-white">{message}</span>
      </div>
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
}: {
  open: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
  onOpenChange: (open: boolean) => void;
  onMarkRead?: ((completed: boolean) => void | Promise<void>) | undefined;
  onMarkPreviousRead?: (() => void | Promise<void>) | undefined;
  diagnostics: ReaderMetricsSnapshot | undefined;
  onClearDiagnostics: () => void;
  compactControls: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent tone="reader" size="md" finalFocus={trigger}>
        <DialogHeader>
          <DialogTitle>Chapter actions</DialogTitle>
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
                Mark chapter read
              </Button>
              <Button
                variant="ghost"
                className={'text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground'}
                onClick={() => {
                  void onMarkRead(false);
                  onOpenChange(false);
                }}
              >
                Mark chapter unread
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
              Mark previous chapters read
            </Button>
          ) : null}
          {diagnostics ? (
            <ReaderDiagnosticsPanel diagnostics={diagnostics} onClear={onClearDiagnostics} />
          ) : null}
          <Button
            variant="ghost"
            className="text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground"
            onClick={() => onOpenChange(false)}
          >
            Cancel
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
}: {
  onOpenChange: (open: boolean) => void;
  onNextChapter: (() => void) | undefined;
  onPreviousChapter: (() => void) | undefined;
  onClose: (() => void) | undefined;
  onMarkRead: ((completed: boolean) => void | Promise<void>) | undefined;
}) {
  const stageButton = 'text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground';
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent tone="reader" size="sm">
        <DialogHeader>
          <DialogTitle>Chapter complete</DialogTitle>
          <DialogDescription>
            {onNextChapter
              ? 'Ready for the next chapter?'
              : 'You reached the last available chapter.'}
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
              Mark read &amp; close
            </Button>
          ) : null}
          {onClose ? (
            <Button variant="ghost" className={stageButton} onClick={onClose}>
              Close reader
            </Button>
          ) : null}
          <Button variant="ghost" className={stageButton} onClick={() => onOpenChange(false)}>
            Back to chapter
          </Button>
          {onPreviousChapter ? (
            <Button variant="ghost" className={stageButton} onClick={onPreviousChapter}>
              Previous chapter
            </Button>
          ) : null}
          {onNextChapter ? <Button onClick={onNextChapter}>Read next chapter</Button> : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
