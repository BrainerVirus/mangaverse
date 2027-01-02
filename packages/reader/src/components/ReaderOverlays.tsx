import { useCallback, useRef, type ReactNode, type Ref, type RefObject } from 'react';
import { withLabelDefaults } from '../ui/label-defaults.js';
import {
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  GlassSurface,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  SheetSection,
  useStateReducer,
} from '@app/design-system';
import {
  BookOpen,
  Check,
  CheckCheck,
  CircleDashed,
  EyeOff,
  ListChecks,
  Maximize2,
  X,
} from '@app/design-system/icons';
import { chapterNumberLabel, chapterNumberValue } from '../ui/reading-label.js';
import {
  READER_STAGE_BUTTON_CLASS,
  READER_STAGE_FILLED_BUTTON_CLASS,
  READER_STAGE_OUTLINE_BUTTON_CLASS,
} from '../ui/stage-button.js';
import { ReaderBackPill } from '../ui/reader-back-pill.js';
import {
  buildReaderTitleMeta,
  ReaderChrome,
  DEFAULT_READER_CHROME_LABELS,
  type ReaderChromeLabels,
} from '../ui/reader-chrome.js';
import type { KeyboardShortcut, ReaderSettings } from '@app/shared';
import { DEFAULT_TAP_ZONE_HINT_LABELS, type TapZoneHintLabels } from './TapZoneHint.js';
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
    ReaderShortcutsDialogLabels,
    TapZoneHintLabels {
  readonly chapterActionsTitle: string;
  readonly markChapterRead: string;
  readonly markChapterUnread: string;
  readonly markPreviousChaptersRead: string;
  /** Retained for host label maps; the chapter actions no longer show a Cancel. */
  readonly cancel: string;
  readonly progressGroup: string;
  readonly privacyGroup: string;
  readonly incognitoMode: string;
  readonly incognitoOn: string;
  readonly incognitoOff: string;
  readonly caughtUp: string;
  readonly chapterComplete: string;
  readonly readyForNextChapter: string;
  readonly lastAvailableChapter: string;
  readonly markReadAndClose: string;
  readonly backToChapter: string;
  readonly readNextChapter: string;
  /** The end-of-chapter eyebrow, e.g. "CHAPTER 12 COMPLETE". */
  readonly chapterCompleteEyebrow: (chapterNumber: string) => string;
  /** The next-chapter primary label, e.g. "Read Ch. 13". */
  readonly readChapterNumber: (chapterNumber: string) => string;
  /** The next chapter's page-count meta, e.g. "37 pages · read". */
  readonly pagesRead: (pageCount: number) => string;
  /** The next chapter meta when its page count is not stored on this device yet. */
  readonly nextUp: string;
}

export const DEFAULT_READER_OVERLAYS_LABELS: ReaderOverlaysLabels = {
  ...DEFAULT_READER_CHROME_LABELS,
  ...DEFAULT_READER_SETTINGS_SHEET_LABELS,
  ...DEFAULT_READER_DIAGNOSTICS_PANEL_LABELS,
  ...DEFAULT_READER_SHORTCUTS_DIALOG_LABELS,
  ...DEFAULT_TAP_ZONE_HINT_LABELS,
  chapterActionsTitle: 'Chapter actions',
  markChapterRead: 'Mark chapter read',
  markChapterUnread: 'Mark chapter unread',
  markPreviousChaptersRead: 'Mark previous chapters read',
  cancel: 'Cancel',
  progressGroup: 'Progress',
  privacyGroup: 'Privacy',
  incognitoMode: 'Incognito mode',
  incognitoOn: 'On',
  incognitoOff: 'Off',
  caughtUp: 'You’re caught up',
  chapterComplete: 'Chapter complete',
  readyForNextChapter: 'Ready for the next chapter?',
  lastAvailableChapter: 'You reached the last available chapter.',
  markReadAndClose: 'Mark read & close',
  backToChapter: 'Back to chapter',
  readNextChapter: 'Read next chapter',
  chapterCompleteEyebrow: (chapterNumber) => `CHAPTER ${chapterNumber} COMPLETE`,
  readChapterNumber: (chapterNumber) => `Read Ch. ${chapterNumber}`,
  pagesRead: (pageCount) => `${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · read`,
  nextUp: 'Next up',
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
  /** Briefly keep the back pill expanded right after a chapter opens. */
  readonly backPillPeek?: boolean | undefined;
  /** The phone class (< `md`) from the measured viewport; see ReaderChrome. */
  readonly phoneLayout: boolean;
  /** The phone deck's box, for the host that lays the page out above it. */
  readonly phoneDeckRef?: Ref<HTMLDivElement> | undefined;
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
  readonly renderPageThumbnail: (page: number) => ReactNode;
  /** The open chapter's language tag, when its source reports one. */
  readonly chapterLanguage: string | undefined;
  /** Opens the host's chapter and language picker; absent when it has none. */
  readonly onOpenChapters: (() => void) | undefined;
  readonly chaptersButtonRef: Ref<HTMLButtonElement>;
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
  /** The next chapter's title and page count, for the end-of-chapter card. */
  readonly nextChapter?:
    | {
        readonly id?: string | undefined;
        readonly title: string;
        readonly pageCount: number;
      }
    | undefined;
  readonly onMarkRead: ((completed: boolean) => void | Promise<void | boolean>) | undefined;
  readonly onMarkPreviousRead: (() => void | Promise<void | boolean>) | undefined;
  /** Session-only private reading mode (pauses progress and history writes). */
  readonly incognito?: boolean | undefined;
  readonly onToggleIncognito?: (() => void) | undefined;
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
  backPillPeek = false,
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
  phoneDeckRef,
  settingsButtonRef,
  onClose,
  onPageChange,
  renderPagePreview,
  renderPageThumbnail,
  chapterLanguage,
  onOpenChapters,
  chaptersButtonRef,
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
  nextChapter,
  onMarkRead,
  onMarkPreviousRead,
  incognito = false,
  onToggleIncognito,
  labels,
}: ReaderOverlaysProps) {
  const copy = withLabelDefaults(DEFAULT_READER_OVERLAYS_LABELS, labels);
  const chapterActionsButtonRef = useRef<HTMLButtonElement>(null);
  const hasChapterActions =
    onMarkRead !== undefined ||
    onMarkPreviousRead !== undefined ||
    onToggleIncognito !== undefined ||
    diagnostics !== undefined;
  const chapterActions = {
    onMarkRead,
    onMarkPreviousRead,
    incognito,
    onToggleIncognito,
    diagnostics,
    onClearDiagnostics,
    labels: copy,
  };
  const persistentExitPill = onClose !== undefined;
  const handleChapterEnd = useCallback(
    () => onChapterEndOpenChange(true),
    [onChapterEndOpenChange],
  );
  return (
    <>
      <ReaderExitPill
        visible={visible}
        peek={backPillPeek}
        phoneLayout={phoneLayout}
        chapterTitle={chapterTitle}
        seriesTitle={seriesTitle}
        sourceName={sourceName}
        offline={offline}
        incognito={incognito}
        currentPage={currentPage}
        totalPages={totalPages}
        showPageNumber={settings.showPageNumber}
        onClose={onClose}
        labels={copy}
      />
      <ReaderChrome
        visible={visible}
        hideTitleControl={persistentExitPill}
        labels={copy}
        phoneLayout={phoneLayout}
        phoneDeckRef={phoneDeckRef}
        onClose={onClose}
        // With the transition screen off, the last page's Next has nowhere to go.
        onChapterEnd={settings.showChapterTransition ? handleChapterEnd : undefined}
        chapterTitle={chapterTitle}
        seriesTitle={seriesTitle}
        {...(sourceName !== undefined ? { sourceName } : {})}
        offline={offline}
        incognito={incognito}
        currentPage={currentPage}
        totalPages={totalPages}
        showPageNumber={settings.showPageNumber}
        onPageChange={onPageChange}
        renderPagePreview={renderPagePreview}
        mode={mode}
        onModeChange={onModeChange}
        onOpenSettings={onOpenSettings}
        onOpenChapterActions={hasChapterActions ? onOpenChapterActions : undefined}
        chapterActionsButtonRef={chapterActionsButtonRef}
        onOpenChapters={onOpenChapters}
        chaptersButtonRef={chaptersButtonRef}
        chapterLanguage={chapterLanguage}
        renderPageThumbnail={renderPageThumbnail}
        settingsButtonRef={settingsButtonRef}
        onToggleFullscreen={onToggleFullscreen}
        onPreviousChapter={onPreviousChapter}
        onNextChapter={onNextChapter}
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
        extraSections={
          <>
            {/* From `md` up fullscreen has its own button in the top plate. */}
            {phoneLayout ? (
              <SheetSection title={copy.view}>
                <button
                  type="button"
                  className={STAGE_ROW}
                  onClick={() => {
                    onCloseSettings();
                    onToggleFullscreen();
                  }}
                >
                  <Maximize2 aria-hidden="true" />
                  {copy.maximize}
                </button>
              </SheetSection>
            ) : null}
            {phoneLayout && hasChapterActions ? (
              <SheetSection title={copy.chapterActionsTitle}>
                <ChapterActionRows {...chapterActions} titled={false} onDone={onCloseSettings} />
              </SheetSection>
            ) : null}
          </>
        }
      />
      <ReaderShortcutsDialog
        open={shortcutsOpen}
        shortcuts={shortcuts}
        onOpenChange={onShortcutsOpenChange}
        labels={copy}
      />
      <ReaderStatus status={status} reservePhoneChrome={visible && phoneLayout} />
      {phoneLayout ? null : (
        <ChapterActions
          open={chapterActionsOpen}
          trigger={chapterActionsButtonRef}
          onOpenChange={onChapterActionsOpenChange}
          {...chapterActions}
        />
      )}
      {chapterEndOpen ? (
        <ChapterTransition
          chapterTitle={chapterTitle}
          nextChapter={nextChapter}
          onOpenChange={onChapterEndOpenChange}
          onNextChapter={onNextChapter}
          onClose={onClose}
          onMarkRead={onMarkRead}
          labels={copy}
        />
      ) : null}
    </>
  );
}

/** A section heading in the sheet's stage style. */
function StageSectionHeading({ children }: { readonly children: ReactNode }) {
  return (
    <h3 className="type-label font-bold tracking-wider text-stage-muted-foreground uppercase">
      {children}
    </h3>
  );
}

function resolveReaderExitMeta({
  onTopPlate,
  chapterTitle,
  seriesTitle,
  sourceName,
  offline,
  incognito,
  currentPage,
  totalPages,
  showPageNumber,
  copy,
}: {
  readonly onTopPlate: boolean;
  readonly chapterTitle: string;
  readonly seriesTitle: string | undefined;
  readonly sourceName: string | undefined;
  readonly offline: boolean;
  readonly incognito: boolean;
  readonly currentPage: number;
  readonly totalPages: number;
  readonly showPageNumber: boolean;
  readonly copy: ReaderChromeLabels;
}): {
  readonly heading: string;
  readonly meta: string | undefined;
  readonly metaContent: ReactNode | undefined;
  readonly metaKey: string;
} {
  const hasSeries = seriesTitle !== undefined && seriesTitle !== '';
  const heading = hasSeries ? seriesTitle : chapterTitle;
  const chapter = hasSeries
    ? (chapterNumberLabel(chapterTitle, copy.chapterNumber) ?? chapterTitle)
    : undefined;
  if (!onTopPlate) {
    return { heading, meta: chapter, metaContent: undefined, metaKey: chapter ?? '' };
  }
  const richMeta = buildReaderTitleMeta({
    chapter,
    page: showPageNumber ? `${currentPage} / ${totalPages}` : undefined,
    sourceName,
    offline,
    incognito,
    copy,
  });
  const metaContent =
    richMeta.nodes.length > 0
      ? richMeta.nodes.flatMap((part, index) =>
          index === 0
            ? [part]
            : [
                <span key={`sep-${index}`} aria-hidden="true" className="shrink-0">
                  ·
                </span>,
                part,
              ],
        )
      : undefined;
  return { heading, meta: undefined, metaContent, metaKey: richMeta.summary };
}

/**
 * The persistent top-left `ReaderBackPill` (§7.6):
 * Stays mounted in place at every width across intro peek, hidden chrome, and open chrome so the
 * single `<button>` morphs smoothly between `round` and `pill` without remounting or duplicating
 * the title/exit control. On phones it floats over the stage (`bare={false}`) to complement the
 * bottom `ReaderPhoneDeck`; from `md` up it aligns with `SplitPlateChrome`'s `max-w-page` row and
 * hands off its floating glass to the top plate (`bare={onTopPlate}`).
 */
function ReaderExitPill({
  visible,
  peek,
  phoneLayout,
  chapterTitle,
  seriesTitle,
  sourceName,
  offline,
  incognito,
  currentPage,
  totalPages,
  showPageNumber,
  onClose,
  labels: copy,
}: {
  readonly visible: boolean;
  readonly peek: boolean;
  readonly phoneLayout: boolean;
  readonly chapterTitle: string;
  readonly seriesTitle: string | undefined;
  readonly sourceName: string | undefined;
  readonly offline: boolean;
  readonly incognito: boolean;
  readonly currentPage: number;
  readonly totalPages: number;
  readonly showPageNumber: boolean;
  readonly onClose: (() => void) | undefined;
  readonly labels: ReaderChromeLabels;
}) {
  if (!onClose) return null;
  const onTopPlate = visible && !phoneLayout;
  const { heading, meta, metaContent, metaKey } = resolveReaderExitMeta({
    onTopPlate,
    chapterTitle,
    seriesTitle,
    sourceName,
    offline,
    incognito,
    currentPage,
    totalPages,
    showPageNumber,
    copy,
  });

  return (
    // Where the pending stage put it, below the desktop title bar and clear of a phone's notch.
    // `mt-1.5` keeps the exit on the same 18px anchor as the chrome's top row (12px safe-area-top
    // + 6px row pad), and `mx-auto w-full max-w-page` aligns it with `SplitPlateChrome` on
    // ultrawide displays. The wrapper stays `pointer-events-none`; only the pill button takes taps.
    <div
      data-testid="reader-exit"
      className="below-title-bar safe-area-x safe-area-top pointer-events-none fixed inset-x-0 z-50 mt-1.5"
    >
      <div className="mx-auto flex w-full max-w-page">
        <div
          className={cn(
            'flex min-w-0 flex-1 items-start',
            onTopPlate && 'max-w-xs lg:max-w-sm desktop:max-w-md',
          )}
        >
          <ReaderBackPill
            variant={visible || peek ? 'pill' : 'round'}
            bare={onTopPlate}
            {...(onTopPlate ? { 'data-reader-title': '' } : {})}
            label={heading}
            meta={meta}
            metaContent={metaContent}
            metaKey={metaKey}
            onClick={onClose}
            labels={copy}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Transient reader feedback; the reading surface stays where it is. The live
 * region is always mounted so a message is announced when it arrives and the
 * pill sits above the phone deck while it is showing.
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
        reservePhoneChrome ? 'safe-area-bottom bottom-56' : 'bottom-12',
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

interface ChapterActionRowsProps {
  readonly onMarkRead: ((completed: boolean) => void | Promise<void | boolean>) | undefined;
  readonly onMarkPreviousRead: (() => void | Promise<void | boolean>) | undefined;
  readonly incognito: boolean;
  readonly onToggleIncognito: (() => void) | undefined;
  readonly diagnostics: ReaderMetricsSnapshot | undefined;
  readonly onClearDiagnostics: () => void;
  readonly labels: ReaderOverlaysLabels;
}

/** The chapter's read state, privacy toggle, and this session's timings. */
function ChapterActionRows({
  onMarkRead,
  onMarkPreviousRead,
  incognito,
  onToggleIncognito,
  diagnostics,
  onClearDiagnostics,
  titled = true,
  onDone,
  labels: copy,
}: ChapterActionRowsProps & {
  /** False where the rows already sit under a heading of their own. */
  readonly titled?: boolean;
  readonly onDone: () => void;
}) {
  const done = (action: () => void | Promise<void | boolean>) => () => {
    void action();
    onDone();
  };
  return (
    <>
      {onToggleIncognito !== undefined ? (
        <section className="flex flex-col gap-1">
          {titled ? <StageSectionHeading>{copy.privacyGroup}</StageSectionHeading> : null}
          <button
            type="button"
            className={STAGE_ROW}
            aria-pressed={incognito}
            data-testid="reader-incognito-toggle"
            onClick={done(onToggleIncognito)}
          >
            <EyeOff aria-hidden="true" />
            <span className="min-w-0 flex-1">{copy.incognitoMode}</span>
            <span className="type-meta text-stage-muted-foreground">
              {incognito ? copy.incognitoOn : copy.incognitoOff}
            </span>
          </button>
        </section>
      ) : null}
      {onMarkRead !== undefined || onMarkPreviousRead !== undefined ? (
        <section className="flex flex-col gap-1">
          {titled ? <StageSectionHeading>{copy.progressGroup}</StageSectionHeading> : null}
          {onMarkRead ? (
            <>
              <button type="button" className={STAGE_ROW} onClick={done(() => onMarkRead(true))}>
                <CheckCheck aria-hidden="true" />
                {copy.markChapterRead}
              </button>
              <button type="button" className={STAGE_ROW} onClick={done(() => onMarkRead(false))}>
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
    </>
  );
}

/** From `md` up: the same rows in a popover under More. Phones list them in the settings sheet. */
function ChapterActions({
  open,
  trigger,
  onOpenChange,
  ...rows
}: ChapterActionRowsProps & {
  readonly open: boolean;
  readonly trigger: RefObject<HTMLButtonElement | null>;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const copy = rows.labels;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent
        tone="reader"
        side="bottom"
        align="end"
        sideOffset={8}
        {...(trigger.current !== null ? { anchor: trigger.current } : {})}
        finalFocus={() => trigger.current}
        aria-label={copy.chapterActionsTitle}
        className="w-95 max-w-none"
        data-testid="reader-chapter-actions"
      >
        <div className="flex max-h-120 flex-col gap-4 overflow-y-auto overscroll-contain">
          <div className="flex items-center justify-between gap-2">
            <PopoverTitle tone="reader">{copy.chapterActionsTitle}</PopoverTitle>
            <PopoverClose asChild>
              <button
                type="button"
                aria-label={copy.close}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-stage-foreground outline-none transition-colors hover:bg-stage-tile focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-black/90"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </PopoverClose>
          </div>
          <ChapterActionRows {...rows} onDone={() => onOpenChange(false)} />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ChapterTransition({
  chapterTitle,
  nextChapter,
  onOpenChange,
  onNextChapter,
  onClose,
  onMarkRead,
  labels: copy,
}: {
  chapterTitle: string;
  nextChapter:
    | {
        readonly id?: string | undefined;
        readonly title: string;
        readonly pageCount: number;
      }
    | undefined;
  onOpenChange: (open: boolean) => void;
  onNextChapter: (() => void) | undefined;
  onClose: (() => void) | undefined;
  onMarkRead: ((completed: boolean) => void | Promise<void | boolean>) | undefined;
  labels: ReaderOverlaysLabels;
}) {
  const [markingRead, setMarkingRead] = useStateReducer<boolean, boolean>((_, next) => next, false);
  const currentNumber = chapterNumberValue(chapterTitle);
  const nextNumber = chapterNumberValue(nextChapter?.title);
  const eyebrow =
    currentNumber === undefined ? copy.chapterComplete : copy.chapterCompleteEyebrow(currentNumber);
  const hasNext = onNextChapter !== undefined;
  const primaryLabel =
    nextNumber === undefined ? copy.readNextChapter : copy.readChapterNumber(nextNumber);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        tone="reader"
        size="sm"
        closeLabel={copy.close}
        data-testid="reader-chapter-end"
      >
        <DialogHeader className="items-start text-start sm:text-left">
          <p
            data-testid="reader-end-eyebrow"
            className="type-stage-heading text-stage-muted-foreground"
          >
            {eyebrow}
          </p>
          {hasNext ? (
            nextChapter === undefined ? (
              <DialogTitle>{copy.readyForNextChapter}</DialogTitle>
            ) : (
              <DialogTitle>
                <span data-testid="reader-next-chapter-title">{nextChapter.title}</span>
              </DialogTitle>
            )
          ) : (
            <>
              <span
                aria-hidden="true"
                data-testid="reader-caught-up-seal"
                className="mt-1 flex size-14 -rotate-6 items-center justify-center rounded-full border-2 border-stage-foreground/60 text-stage-foreground"
              >
                <Check className="size-7" />
              </span>
              <DialogTitle>{copy.caughtUp}</DialogTitle>
              <DialogDescription>{copy.lastAvailableChapter}</DialogDescription>
            </>
          )}
        </DialogHeader>
        {hasNext && nextChapter !== undefined ? (
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              data-testid="reader-next-chapter-cover"
              className="flex h-17 w-12 shrink-0 items-center justify-center rounded-control border border-stage-foreground/15 bg-stage-tile text-stage-muted-foreground"
            >
              <BookOpen className="size-5" />
            </span>
            <p className="type-meta text-stage-muted-foreground">
              {nextChapter.pageCount > 0 ? copy.pagesRead(nextChapter.pageCount) : copy.nextUp}
            </p>
          </div>
        ) : null}
        <div className="flex flex-col gap-2">
          {hasNext ? (
            <button
              type="button"
              className={cn(READER_STAGE_FILLED_BUTTON_CLASS, 'w-full')}
              onClick={onNextChapter}
            >
              {primaryLabel}
            </button>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={cn(
                READER_STAGE_OUTLINE_BUTTON_CLASS,
                'w-full',
                !onMarkRead && 'col-span-2',
              )}
              onClick={() => onOpenChange(false)}
            >
              {copy.backToChapter}
            </button>
            {onMarkRead ? (
              <button
                type="button"
                className={cn(READER_STAGE_OUTLINE_BUTTON_CLASS, 'w-full')}
                disabled={markingRead}
                onClick={() => {
                  if (markingRead) return;
                  setMarkingRead(true);
                  void Promise.resolve()
                    .then(() => onMarkRead(true))
                    .then((saved) => {
                      setMarkingRead(false);
                      if (saved === false) return;
                      onOpenChange(false);
                      onClose?.();
                    })
                    .catch(() => {
                      setMarkingRead(false);
                    });
                }}
              >
                {copy.markReadAndClose}
              </button>
            ) : null}
          </div>
          {onClose ? (
            <button
              type="button"
              className={cn(
                READER_STAGE_BUTTON_CLASS,
                'w-full text-stage-muted-foreground underline underline-offset-4',
              )}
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
