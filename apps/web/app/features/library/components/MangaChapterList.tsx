import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  Fragment,
  useCallback,
  useRef,
  type CSSProperties,
  type FocusEvent,
  type Key,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useMemo,
} from 'react';
import { createPortal } from 'react-dom';
import type { VirtualItem } from '@tanstack/react-virtual';
import {
  ArrowDownToLine,
  ArrowDownUp,
  Check,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  Clock,
  Languages,
  LoaderCircle,
  Ellipsis,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  TriangleAlert,
  Undo2,
  X,
  type IconComponent,
} from '@app/design-system/icons';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  ActionMenu,
  type ActionMenuEntry,
  EmptyNote,
  LoadingState,
  SegmentedControl,
  type SegmentedControlOption,
  Tooltip,
  cn,
  useStateReducer,
} from '@app/design-system';
import { EmptyState } from '@/components/LocalizedStates';
import { ThemedStatusPage } from '@/components/StatusPage.js';
import { useGSAP } from '@gsap/react';
import {
  captureFlipReflow,
  flipReflowChangeCount,
  playFlipReflow,
  useReducedMotion,
  FLIP_REFLOW_MAX_CHANGES,
} from '@app/design-system/motion';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  normalizeChapterLanguage,
  type Chapter,
  type ChapterId,
  type ChapterReadState,
  type ProviderMappingId,
} from '@app/shared';
import type {
  ChapterDownloadState,
  DownloadCommand,
  DownloadProgress,
} from '@/features/downloads/types.js';
import {
  chaptersForMapping,
  selectChapters,
  type ChapterFilter,
  type ChapterSort,
} from '../chapter-list.js';
import { chapterAgeLabel, chapterLabel } from '../chapter-label.js';
import { chapterRowCounter, chapterRows, type ChapterRow } from '../chapter-rows.js';
import { useChapterVirtualizer } from '../hooks/use-chapter-virtualizer.js';
import { createLongPress } from '@/lib/long-press.js';
import { createTouchTapGuard } from '@/lib/touch-tap-guard.js';
import { userFailureMessage } from '../failure-message.js';
import type { ChapterLanguageChoice } from '../types.js';
import {
  ChapterLanguagePicker,
  ChapterLanguageText,
  useChapterLanguageName,
} from './ChapterLanguagePicker.js';

export interface MangaChapterListProps {
  readonly chapters: readonly Chapter[];
  readonly readStates?: readonly ChapterReadState[];
  readonly downloads?: readonly ChapterDownloadState[];
  readonly downloadProgress?: DownloadProgress | null;
  readonly mappingId?: ProviderMappingId;
  readonly isPending?: boolean;
  readonly isLoading?: boolean;
  readonly isDownloadPending?: boolean;
  readonly loadError?: string;
  /** Typed no-match from the one content-selection resolution. */
  readonly contentNoMatch?: { readonly available: readonly string[] } | undefined;
  readonly availableLanguages?: readonly string[] | undefined;
  readonly unknownLanguageCount?: number | undefined;
  readonly localChapterCount?: number | undefined;
  readonly filteredByLanguage?: boolean | undefined;
  /** Every saved chapter of the source: a row names each language its chapter is saved in. */
  readonly localChapters?: readonly Chapter[] | undefined;
  /** Languages in priority order: a row opens, and is named by, the first it has. */
  readonly languageOrder?: readonly string[] | undefined;
  /** The title's language chip; absent when there is only one language or none is known yet. */
  readonly language?: ChapterLanguageChoice | undefined;
  onOpenChapter: (chapterId: ChapterId) => void;
  onRetryLoad?: () => void;
  onSetChapterRead?: (chapterId: ChapterId, read: boolean) => Promise<void> | void;
  onMarkPreviousRead?: (chapterId: ChapterId) => Promise<void> | void;
  onDownloadCommand?: (chapterId: ChapterId, command: DownloadCommand) => void;
  /**
   * Where the language / sort / download / filter controls render. `undefined` keeps it inline above the list;
   * an element portals it there (the detail page's sticky tab bar); `null` waits for that
   * element to mount.
   */
  readonly controlsSlot?: HTMLElement | null | undefined;
}

interface ChapterListRow {
  readonly key: Key;
  readonly chapter: Chapter;
  readonly position: number;
  readonly dataIndex: number | undefined;
  readonly measure: ((node: Element | null) => void) | undefined;
  readonly style: CSSProperties | undefined;
}

interface ChapterWindow {
  readonly rows: readonly VirtualItem[];
  readonly scrollMargin: number;
  readonly measureRow: (node: Element | null) => void;
  readonly isVirtualized: boolean;
  readonly columns: number;
}

/**
 * The rows to mount: every chapter in the plain path, the virtualizer's window of
 * lines otherwise, each line its chapters from left to right. Kept out of the component so its render branches stay shallow.
 */
function buildChapterRows(
  chapters: readonly Chapter[],
  window: ChapterWindow,
): readonly ChapterListRow[] {
  if (!window.isVirtualized) {
    return chapters.map((chapter, position) => ({
      key: chapter.id,
      chapter,
      position,
      dataIndex: undefined,
      measure: undefined,
      style: undefined,
    }));
  }

  const { columns } = window;
  return window.rows.flatMap((line) => {
    const first = line.index * columns;
    return chapters.slice(first, first + columns).map(
      (chapter, column) =>
        ({
          key: chapter.id,
          chapter,
          position: first + column,
          dataIndex: line.index,
          // A line's chapters are all one height, so its first one stands for it.
          measure: column === 0 ? window.measureRow : undefined,
          style: {
            position: 'absolute',
            top: 0,
            left: `${(column * 100) / columns}%`,
            width: `${100 / columns}%`,
            transform: `translateY(${line.start - window.scrollMargin}px)`,
          },
        }) satisfies ChapterListRow,
    );
  });
}

interface ChapterRowContentProps {
  readonly row: ChapterRow;
  readonly isFirst: boolean;
  readonly isPending: boolean;
  readonly isDownloadPending: boolean;
  onOpenChapter: (chapterId: ChapterId) => void;
  onSetChapterRead: ((chapterId: ChapterId, read: boolean) => Promise<void> | void) | undefined;
  onMarkPreviousRead: ((chapterId: ChapterId) => Promise<void> | void) | undefined;
  onDownloadCommand: ((chapterId: ChapterId, command: DownloadCommand) => void) | undefined;
  run: (action: () => Promise<void> | void) => void;
}

interface DownloadTarget {
  readonly chapterId: ChapterId;
  readonly command: DownloadCommand;
}

interface DownloadPresentationCommand {
  readonly command: DownloadCommand;
  readonly label: string;
  /** A paused download resumes with Play; a failed page retry keeps RotateCcw. */
  readonly resume?: boolean;
}

interface DownloadPresentation {
  readonly label: string;
  readonly icon: IconComponent;
  readonly title: string;
  readonly commands: readonly DownloadPresentationCommand[];
}

/** A saved or running download in words, its icon, and the actions that fit its status. */
function downloadPresentation(download: ChapterDownloadState, i18n: I18n): DownloadPresentation {
  const cancelLabel = i18n._(msg({ id: 'sync.cancel', message: 'Cancel' }));
  const removeLabel = i18n._(msg({ id: 'chapters.download.remove', message: 'Remove' }));
  const completedPages = download.completedPages;
  const pageCount = download.pageCount;
  const failedPages = download.failedPages;
  switch (download.status) {
    case 'queued':
      return {
        label: i18n._(msg({ id: 'chapters.download.queued', message: 'Queued' })),
        icon: Clock,
        title: i18n._(msg({ id: 'chapters.download.waiting', message: 'Waiting to download' })),
        commands: [{ command: 'cancel', label: cancelLabel }],
      };
    case 'downloading':
      return {
        label: i18n._(
          msg({
            id: 'chapters.download.downloading',
            comment: 'Completed pages over total pages for a running chapter download.',
            message: `Downloading ${completedPages}/${pageCount}`,
          }),
        ),
        icon: LoaderCircle,
        title: i18n._(
          msg({
            id: 'chapters.download.downloadingTitle',
            message: 'Downloading this chapter',
          }),
        ),
        commands: [{ command: 'cancel', label: cancelLabel }],
      };
    case 'complete':
      return {
        label: i18n._(msg({ id: 'chapters.download.offline', message: 'Offline' })),
        icon: CircleCheck,
        title: i18n._(
          msg({
            id: 'chapters.download.downloadedTitle',
            message: 'Downloaded on this device',
          }),
        ),
        commands: [{ command: 'remove', label: removeLabel }],
      };
    case 'partial':
      return {
        label: i18n._(
          msg({
            id: 'chapters.download.partial',
            comment: 'Completed pages over total pages for a partial chapter download.',
            message: `Partial ${completedPages}/${pageCount}`,
          }),
        ),
        icon: CircleAlert,
        title: i18n._(
          msg({
            id: 'chapters.download.failedPages',
            message: plural(failedPages, {
              one: '# page could not be downloaded',
              other: '# pages could not be downloaded',
            }),
          }),
        ),
        commands: [
          { command: 'retry', label: i18n._(msg({ id: 'sync.retry', message: 'Retry' })) },
          { command: 'remove', label: removeLabel },
        ],
      };
    case 'cancelled':
      return {
        label: i18n._(msg({ id: 'chapters.download.paused', message: 'Download paused' })),
        icon: Pause,
        title: i18n._(
          msg({ id: 'chapters.download.stopped', message: 'The download was stopped' }),
        ),
        commands: [
          {
            command: 'retry',
            label: i18n._(msg({ id: 'chapters.download.resume', message: 'Resume' })),
            resume: true,
          },
          { command: 'remove', label: removeLabel },
        ],
      };
    case 'failed':
      return {
        label: i18n._(msg({ id: 'chapters.download.failed', message: 'Download failed' })),
        icon: TriangleAlert,
        title: i18n._(msg({ id: 'chapters.download.failedTitle', message: 'The download failed' })),
        commands: [
          { command: 'retry', label: i18n._(msg({ id: 'sync.retry', message: 'Retry' })) },
          { command: 'remove', label: removeLabel },
        ],
      };
  }
}

/**
 * The downloads a row shows: the one that says most and, beside a saved one, every other release
 * that is still on its way or stopped, so it can be cancelled or tried again.
 */
function shownDownloads(row: ChapterRow): readonly ChapterDownloadState[] {
  const [first, ...rest] = row.downloads;
  if (first === undefined) return [];
  const isSaved = ({ status }: ChapterDownloadState) =>
    status === 'complete' || status === 'partial';
  return isSaved(first) ? [first, ...rest.filter((download) => !isSaved(download))] : [first];
}

/** The icon that says what a download command does; a paused download resumes with Play. */
function downloadCommandIcon(command: DownloadCommand, resume: boolean): ReactNode {
  switch (command) {
    case 'download':
      return <ArrowDownToLine className="size-4" />;
    case 'cancel':
      return <X className="size-4" />;
    case 'remove':
      return <Trash2 className="size-4" />;
    case 'retry':
      return resume ? <Play className="size-4" /> : <RotateCcw className="size-4" />;
  }
}

/** "Read in {language}" for each release in another language, then this language's other ones. */
function useOtherReleaseActions({ chapter, others }: ChapterRow): ActionMenuEntry[] {
  const { t } = useLingui();
  const languageName = useChapterLanguageName('inline');
  const own = normalizeChapterLanguage(chapter.language);
  // The release the row opens is the first version of its own language.
  const seen = new Map([[own, 1]]);
  return others.map((release) => {
    const tag = normalizeChapterLanguage(release.language);
    const language = languageName(tag);
    const version = (seen.get(tag) ?? 0) + 1;
    seen.set(tag, version);
    return {
      value: `open:${release.id}`,
      label:
        tag === own
          ? t({
              id: 'chapters.action.readVersion',
              comment:
                'Opens another release of the same chapter in the same language; a number follows.',
              message: `Read version ${version}`,
            })
          : version > 1
            ? t({
                id: 'chapters.action.readInVersion',
                comment:
                  'Opens another release of this one chapter in another language: its name, then a number.',
                message: `Read in ${language}, version ${version}`,
              })
            : t({
                id: 'chapters.action.readIn',
                comment: 'Opens this one chapter in another language; the language name follows.',
                message: `Read in ${language}`,
              }),
      icon: <Languages className="size-4" />,
    };
  });
}

/** Joins the groups that have entries, with a separator between them. */
function separateGroups(groups: readonly (readonly ActionMenuEntry[])[]): ActionMenuEntry[] {
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) => (index === 0 ? group : [{ type: 'separator' as const }, ...group]));
}

/**
 * Everything a row does besides opening and downloading. Holding the row or right-clicking it opens
 * this menu, as on a cover; its button shows on hover or focus with a fine pointer, and on touch it
 * is there for screen readers and keyboard focus only.
 */
function ChapterActions({
  row,
  isFirst,
  isPending,
  alwaysShown,
  onOpenChapter,
  onSetChapterRead,
  onMarkPreviousRead,
  run,
  triggerRef,
}: {
  readonly row: ChapterRow;
  readonly isFirst: boolean;
  readonly isPending: boolean;
  /** With no download button to show, this one stands in its place. */
  readonly alwaysShown: boolean;
  onOpenChapter: (chapterId: ChapterId) => void;
  onSetChapterRead: ((chapterId: ChapterId, read: boolean) => Promise<void> | void) | undefined;
  onMarkPreviousRead: ((chapterId: ChapterId) => Promise<void> | void) | undefined;
  run: (action: () => Promise<void> | void) => void;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const { t, i18n } = useLingui();
  const { chapter, isRead } = row;
  const otherReleaseActions = useOtherReleaseActions(row);
  const readActions: ActionMenuEntry[] = [];
  if (onSetChapterRead !== undefined) {
    readActions.push({
      value: 'toggle-read',
      label: isRead
        ? t({ id: 'chapters.action.markUnread', message: 'Mark unread' })
        : t({ id: 'chapters.action.markRead', message: 'Mark read' }),
      icon: isRead ? <Undo2 className="size-4" /> : <Check className="size-4" />,
      disabled: isPending,
    });
  }
  if (onMarkPreviousRead !== undefined && !isFirst) {
    readActions.push({
      value: 'mark-previous-read',
      label: t({
        id: 'chapters.action.markPreviousRead',
        message: 'Mark previous read',
      }),
      icon: <CheckCheck className="size-4" />,
      disabled: isPending,
    });
  }
  const actions = separateGroups([otherReleaseActions, readActions]);
  if (actions.length === 0) return null;

  return (
    <div
      data-chapter-menu=""
      className={cn(
        !alwaysShown &&
          // The open sheet is this element's descendant, so it must not inherit `sr-only`'s nowrap.
          'opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:not-has-focus-visible:sr-only pointer-coarse:not-has-focus-visible:whitespace-normal',
      )}
    >
      <ActionMenu
        items={actions}
        label={t({
          id: 'chapters.actionsFor',
          comment: 'Accessible name of a chapter row actions menu; chapter number follows.',
          message: `Chapter ${chapter.index} actions`,
        })}
        description={t({
          id: 'chapters.actionsForTitle',
          comment: 'Chapter row actions menu description; chapter title follows.',
          message: `Actions for ${chapterLabel(chapter.title, i18n)}.`,
        })}
        onAction={(value) => {
          if (value === 'toggle-read') {
            if (onSetChapterRead !== undefined) run(() => onSetChapterRead(chapter.id, !isRead));
          } else if (value === 'mark-previous-read') {
            if (onMarkPreviousRead !== undefined) run(() => onMarkPreviousRead(chapter.id));
          } else if (value.startsWith('open:')) {
            onOpenChapter(value.slice('open:'.length) as ChapterId);
          }
        }}
        trigger={
          <Button
            ref={triggerRef}
            type="button"
            size="icon"
            variant="ghost"
            aria-label={t({
              id: 'chapters.moreActions',
              comment: 'Chapter row overflow button accessible name; chapter number follows.',
              message: `More actions for chapter ${chapter.index}`,
            })}
            aria-describedby={`chapter-title-${chapter.id}`}
            onClick={(event) => event.stopPropagation()}
          >
            <Ellipsis aria-hidden className="size-4" />
          </Button>
        }
      />
    </div>
  );
}

/**
 * The row's download as one 20px icon that says its state. Nothing saved downloads at once and a
 * running one stops at once; a saved or stopped one asks first, since removing cannot be undone.
 */
function ChapterDownloadButton({
  row,
  presentations,
  disabled,
  onDownloadCommand,
}: {
  readonly row: ChapterRow;
  /** One for each of the row's `shownDownloads`, in the same order. */
  readonly presentations: readonly DownloadPresentation[];
  readonly disabled: boolean;
  onDownloadCommand: (chapterId: ChapterId, command: DownloadCommand) => void;
}) {
  const { t, i18n } = useLingui();
  const { chapter, downloads } = row;
  const [shown] = downloads;
  const [presentation, beside] = presentations;
  // A finished download swaps this button for a menu's: keep the keyboard where it was.
  const hasFocus = useRef(false);
  const focusProps = {
    ref: (node: HTMLButtonElement | null) => {
      if (node !== null && hasFocus.current && document.activeElement === document.body) {
        node.focus({ preventScroll: true });
      }
    },
    onFocus: () => {
      hasFocus.current = true;
    },
    onBlur: (event: FocusEvent<HTMLButtonElement>) => {
      if (event.currentTarget.isConnected) hasFocus.current = false;
    },
  };

  /** Remove and Cancel reach every release of the row; Retry the ones it shows. */
  const send = (command: DownloadCommand) => {
    if (shown === undefined || command === 'download') {
      onDownloadCommand(chapter.id, 'download');
      return;
    }
    for (const download of command === 'retry' ? shownDownloads(row) : downloads) {
      const { commands } = downloadPresentation(download, i18n);
      if (commands.some((entry) => entry.command === command)) {
        onDownloadCommand(download.chapterId, command);
      }
    }
  };

  if (shown === undefined || presentation === undefined) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="tool"
        {...focusProps}
        disabled={disabled}
        aria-label={t({
          id: 'detail.download.download',
          comment: 'Accessible name of a download button for a chapter; chapter number follows.',
          message: `Download chapter ${chapter.index}`,
        })}
        onClick={() => send('download')}
      >
        <ArrowDownToLine aria-hidden />
      </Button>
    );
  }
  const Icon = presentation.icon;
  const icon = (
    <Icon
      aria-hidden
      className={
        shown.status === 'downloading' ? 'animate-spin motion-reduce:animate-none' : undefined
      }
    />
  );
  if (shown.status === 'queued' || shown.status === 'downloading') {
    return (
      <Button
        type="button"
        variant="ghost"
        size="tool"
        {...focusProps}
        disabled={disabled}
        aria-label={t({
          id: 'detail.download.cancel',
          comment:
            'Accessible name of a button that cancels a chapter download; chapter number follows.',
          message: `Cancel download: chapter ${chapter.index}`,
        })}
        onClick={() => send('cancel')}
      >
        {icon}
      </Button>
    );
  }
  const status =
    beside === undefined ? presentation.label : `${presentation.label} · ${beside.label}`;
  const offered = presentations.flatMap((entry) => entry.commands);
  const commands: readonly DownloadPresentationCommand[] = [
    // The same command of two releases is one entry that reaches both.
    ...offered.filter(
      (entry, index) => offered.findIndex(({ command }) => command === entry.command) === index,
    ),
    // Another release is the saved one; the one this row opens can still be fetched.
    ...(downloads.some((entry) => entry.chapterId === chapter.id)
      ? []
      : [
          {
            command: 'download' as const,
            label: t({ id: 'chapters.download.download', message: 'Download' }),
          },
        ]),
  ];
  return (
    <ActionMenu
      items={commands.map(({ command, label, resume }) => ({
        value: command,
        label,
        icon: downloadCommandIcon(command, resume === true),
        disabled,
      }))}
      label={t({
        id: 'chapters.download.manage',
        comment:
          'Button on a chapter row with a saved or stopped download, and the title of its menu: chapter number, then the state, such as "Offline" or "Download failed".',
        message: `Download of chapter ${chapter.index}: ${status}`,
      })}
      description={
        beside === undefined ? presentation.title : `${presentation.title} · ${beside.title}`
      }
      onAction={(command) => send(command as DownloadCommand)}
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="tool"
          {...focusProps}
          aria-label={t({
            id: 'chapters.download.manage',
            message: `Download of chapter ${chapter.index}: ${status}`,
          })}
        >
          {icon}
        </Button>
      }
    />
  );
}

/** One row's controls; the `<li>` and its positioning stay with the list. */
function ChapterRowContent({
  row,
  isFirst,
  isPending,
  isDownloadPending,
  onOpenChapter,
  onSetChapterRead,
  onMarkPreviousRead,
  onDownloadCommand,
  run,
}: ChapterRowContentProps) {
  const { t, i18n } = useLingui();
  const { chapter, isRead } = row;
  const title = chapterLabel(chapter.title, i18n);
  const shown = shownDownloads(row);
  const presentations = shown.map((download) => downloadPresentation(download, i18n));
  const metaId = `chapter-meta-${chapter.id}`;
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const longPress = useMemo(() => createLongPress(), []);
  const tapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  // The row's hold, right-click, Shift+F10 and ContextMenu key open the menu of the sibling
  // button. The browser's own menu gives way only when the row has one to open.
  const openMenu = (): boolean => {
    const trigger = menuTrigger.current;
    if (trigger === null) return false;
    trigger.click();
    return true;
  };

  return (
    <>
      <button
        type="button"
        aria-label={t({
          id: 'chapters.open',
          comment: 'Chapter row press button accessible name; chapter title follows.',
          message: `Open ${chapterLabel(chapter.title, i18n)}`,
        })}
        aria-describedby={metaId}
        className="touch-hold flex min-w-0 flex-1 items-center gap-3 self-stretch py-3 ps-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:ps-4"
        onClick={(event) => {
          const suppressedByScroll = tapGuard.shouldSuppressClick(event);
          const swallowedByHold = longPress.swallowsClick(event);
          if (!suppressedByScroll && !swallowedByHold) onOpenChapter(chapter.id);
        }}
        onPointerDown={(event) => {
          tapGuard.onPointerDown(event);
          if (menuTrigger.current !== null) longPress.onPointerDown(event, openMenu);
        }}
        onPointerMove={(event) => {
          tapGuard.onPointerMove(event);
          longPress.onPointerMove(event);
        }}
        onPointerUp={(event) => {
          tapGuard.onPointerUp(event);
          longPress.onPointerEnd();
        }}
        onPointerCancel={(event) => {
          tapGuard.onPointerCancel(event);
          longPress.onPointerEnd();
        }}
        onPointerLeave={longPress.onPointerEnd}
        onTouchStart={tapGuard.onTouchStart}
        onTouchMove={tapGuard.onTouchMove}
        onTouchEnd={tapGuard.onTouchEnd}
        onTouchCancel={tapGuard.onTouchCancel}
        onContextMenu={(event) => {
          if (menuTrigger.current !== null) longPress.onContextMenu(event, openMenu);
        }}
        onKeyDown={(event) => {
          if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
            if (openMenu()) event.preventDefault();
          }
        }}
      >
        {/* The read state is a shape, never only a colour: a dot, or a check. The row's
            description says it in words. Both take the same room, so marking moves nothing. */}
        <span aria-hidden="true" className="grid w-3 shrink-0 place-items-center">
          {isRead ? (
            <Check className="size-3 text-muted-foreground" />
          ) : (
            <span className="size-2 rounded-full bg-primary" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            id={`chapter-title-${chapter.id}`}
            className={cn('truncate type-label', isRead && 'text-muted-foreground')}
          >
            {title}
          </span>
          <ChapterMeta
            id={metaId}
            row={row}
            downloads={shown.map(({ status }, index) => ({
              status,
              label: presentations[index]!.label,
            }))}
          />
        </span>
      </button>

      <ChapterActions
        row={row}
        isFirst={isFirst}
        isPending={isPending}
        alwaysShown={onDownloadCommand === undefined}
        onOpenChapter={onOpenChapter}
        onSetChapterRead={onSetChapterRead}
        onMarkPreviousRead={onMarkPreviousRead}
        run={run}
        triggerRef={menuTrigger}
      />
      {onDownloadCommand === undefined ? null : (
        <ChapterDownloadButton
          row={row}
          presentations={presentations}
          disabled={isDownloadPending}
          onDownloadCommand={onDownloadCommand}
        />
      )}
    </>
  );
}

/**
 * The one quiet line under the title: "ES · EN · 3 d". A download that is running or stopped comes
 * first, so it is the last thing cut; a finished one is said by its icon. The line never wraps, so
 * downloads that land late move nothing. The read state follows for a screen reader.
 */
function ChapterMeta({
  id,
  row,
  downloads,
}: {
  readonly id: string;
  readonly row: ChapterRow;
  /** The row's own download, then those of its other releases that are not saved yet. */
  readonly downloads: readonly {
    readonly status: ChapterDownloadState['status'];
    readonly label: string;
  }[];
}) {
  const { t } = useLingui();
  const { chapter, languages, isRead } = row;
  const codes = languages.map((tag) => tag.toUpperCase()).join(' · ');
  const hasMore = codes !== '' || chapter.publishedAt !== undefined;
  const saved = downloads.find(({ status }) => status === 'complete');
  // One more is enough on a line that never wraps; its menu acts on every one.
  const inWords = downloads.slice(0, 2).filter((download) => download !== saved);
  return (
    <span id={id} className="min-h-lh truncate type-meta text-muted-foreground">
      {inWords.map(({ status, label }, index) => (
        <Fragment key={status}>
          <span
            data-chapter-download=""
            className={status === 'failed' ? 'text-destructive' : 'text-foreground'}
          >
            {label}
          </span>
          {hasMore || index < inWords.length - 1 ? ' · ' : null}
        </Fragment>
      ))}
      {codes}
      {chapter.publishedAt === undefined ? null : (
        <>
          {codes === '' ? null : ' · '}
          <time dateTime={chapter.publishedAt}>{chapterAgeLabel(chapter.publishedAt)}</time>
        </>
      )}{' '}
      <span className="sr-only">
        {isRead
          ? t({ id: 'chapters.read', message: 'Read' })
          : t({ id: 'chapters.unread', message: 'Unread' })}
      </span>
      {saved !== undefined ? (
        <>
          {' '}
          <span data-chapter-download="" className="sr-only">
            {saved.label}
          </span>
        </>
      ) : null}
    </span>
  );
}

function ChapterListEmpty({
  isLoading,
  loadError,
  onRetry,
}: {
  readonly isLoading: boolean;
  readonly loadError: string | undefined;
  onRetry: (() => void) | undefined;
}) {
  const { t } = useLingui();
  if (isLoading) return <LoadingState type="list" />;
  if (loadError !== undefined) {
    return (
      <ThemedStatusPage
        scene="error"
        size="compact"
        headingLevel={2}
        title={t({ id: 'chapters.loadError', message: 'Could not load chapters' })}
        description={loadError}
        actions={
          onRetry === undefined ? undefined : (
            <Button type="button" size="lg" onClick={onRetry}>
              <RefreshCw aria-hidden />
              {t({ id: 'state.error.retry', message: 'Retry' })}
            </Button>
          )
        }
      />
    );
  }
  return <EmptyState type="no-chapters" />;
}

function isFirstVisibleChapter(chapters: readonly Chapter[], chapter: Chapter): boolean {
  return !chapters.some((item) => item.index < chapter.index && item.id !== chapter.id);
}

/** The list's state in one line, announced as it changes. */
function chapterSummaryText(
  isLoading: boolean,
  unreadCount: number,
  chapterCount: number,
  i18n: I18n,
): string {
  if (isLoading && chapterCount === 0) {
    return i18n._(msg({ id: 'chapters.loading', message: 'Loading chapters…' }));
  }
  if (unreadCount > 0) {
    const count = unreadCount;
    return i18n._(msg({ id: 'library.unreadCount', message: `${count} unread` }));
  }
  return chapterCount === 0
    ? i18n._(msg({ id: 'chapters.emptySource', message: 'No chapters from this shop yet.' }))
    : i18n._(msg({ id: 'chapters.allRead', message: 'All chapters read.' }));
}

interface LanguageNotice {
  readonly summary: string;
  readonly description: string;
}

function languageNoticeFor(input: {
  readonly contentNoMatch: { readonly available: readonly string[] } | undefined;
  readonly availableLanguages: readonly string[] | undefined;
  readonly unknownLanguageCount: number;
  readonly localChapterCount: number;
  readonly filteredByLanguage: boolean;
  readonly isLoading: boolean;
  readonly loadError: string | undefined;
  readonly mappingChapterCount: number;
  /** The empty list comes from this title's own choice, not from settings. */
  readonly chosenForTitle: boolean;
  readonly canChoose: boolean;
  readonly i18n: I18n;
}): LanguageNotice | undefined {
  const show =
    input.contentNoMatch !== undefined ||
    (input.filteredByLanguage &&
      // Nothing saved at all still says why, when the source publishes in several languages.
      (input.localChapterCount > 0 || (input.availableLanguages?.length ?? 0) > 0) &&
      input.mappingChapterCount === 0 &&
      !input.isLoading &&
      input.loadError === undefined);
  if (!show) return undefined;
  // With the language button there, the way out is that button, not settings.
  if (input.chosenForTitle || (input.canChoose && input.localChapterCount === 0)) {
    return {
      summary: input.i18n._(
        msg({
          id: 'chapters.noMatch.summary',
          message: 'No chapters in the selected languages.',
        }),
      ),
      description: input.i18n._(
        msg({
          id: 'chapters.language.empty',
          message: 'This shop has no chapters in this language. Choose another one above.',
        }),
      ),
    };
  }
  const choices = [
    ...new Set([
      ...(input.contentNoMatch?.available ?? []),
      ...(input.availableLanguages ?? []),
      ...(input.unknownLanguageCount > 0 ? ['und'] : []),
    ]),
  ];
  const { i18n } = input;
  const unknownCount = input.unknownLanguageCount;
  const unknownSentence =
    unknownCount > 0
      ? i18n._(
          msg({
            id: 'chapters.noMatch.unknownSentence',
            message: plural(unknownCount, {
              one: '# chapter has unknown language (und).',
              other: '# chapters have unknown language (und).',
            }),
          }),
        )
      : '';
  const description = [
    unknownSentence,
    choices.length > 0
      ? i18n._(
          msg({
            id: 'chapters.noMatch.sourceOffers',
            comment: 'Content language codes offered by the source.',
            message: `This shop offers: ${choices.join(', ')}.`,
          }),
        )
      : i18n._(
          msg({
            id: 'chapters.noMatch.noDeclaredLanguages',
            message: 'This shop does not declare any content languages.',
          }),
        ),
    i18n._(
      msg({
        id: 'chapters.noMatch.changeLanguages',
        message:
          "Change the content languages in app settings or this shop's settings to see chapters.",
      }),
    ),
  ]
    .filter((part) => part.length > 0)
    .join(' ');
  const summary =
    unknownCount > 0 && input.contentNoMatch === undefined
      ? i18n._(
          msg({
            id: 'chapters.noMatch.unknownSummary',
            message: plural(unknownCount, {
              one: '# chapter has unknown language.',
              other: '# chapters have unknown language.',
            }),
          }),
        )
      : i18n._(
          msg({
            id: 'chapters.noMatch.summary',
            message: 'No chapters in the selected languages.',
          }),
        );
  return { summary, description };
}

function ChapterLanguageNotice({ notice }: { readonly notice: LanguageNotice }) {
  const { t } = useLingui();
  return (
    <Alert data-testid="chapter-no-match">
      <AlertTitle>
        {t({
          id: 'chapters.noMatch.title',
          message: 'No chapters in your selected languages',
        })}
      </AlertTitle>
      <AlertDescription>{notice.description}</AlertDescription>
    </Alert>
  );
}

interface ChapterRowsProps {
  readonly rows: readonly ChapterListRow[];
  readonly totalCount: number;
  readonly columns: number;
  readonly mappingChapters: readonly Chapter[];
  /** The chapter row behind each listed chapter. */
  readonly rowOf: ReadonlyMap<ChapterId, ChapterRow>;
  readonly containerRef: RefObject<HTMLOListElement | null>;
  readonly isVirtualized: boolean;
  readonly totalSize: number;
  readonly isPending: boolean;
  readonly isDownloadPending: boolean;
  readonly onFocusRow: (index: number, edge: 'first' | 'last') => void;
  onOpenChapter: (chapterId: ChapterId) => void;
  onSetChapterRead: ((chapterId: ChapterId, read: boolean) => Promise<void> | void) | undefined;
  onMarkPreviousRead: ((chapterId: ChapterId) => Promise<void> | void) | undefined;
  onDownloadCommand: ((chapterId: ChapterId, command: DownloadCommand) => void) | undefined;
  run: (action: () => Promise<void> | void) => void;
}

/** The focusable controls inside one chapter row, in DOM order. */
function rowFocusables(row: HTMLElement): readonly HTMLElement[] {
  return Array.from(
    row.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.tabIndex >= 0);
}

/**
 * Where an arrow key goes from `position`: up and down by a line, left and right by a chapter when
 * they stand side by side. Undefined leaves the key to the browser.
 */
function arrowTarget(
  key: string,
  position: number,
  totalCount: number,
  columns: number,
): number | undefined {
  const last = totalCount - 1;
  switch (key) {
    case 'ArrowDown':
      return Math.floor(position / columns) < Math.floor(last / columns)
        ? Math.min(position + columns, last)
        : position;
    case 'ArrowUp':
      return position < columns ? position : position - columns;
    case 'ArrowRight':
      return columns > 1 ? Math.min(position + 1, last) : undefined;
    case 'ArrowLeft':
      return columns > 1 ? Math.max(position - 1, 0) : undefined;
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return undefined;
  }
}

/**
 * Roving focus across a windowed list: Tab continues into the next chapter even
 * when that row is not mounted yet, and the arrow keys move between rows.
 */
function chapterRowKeyDown(
  event: KeyboardEvent<HTMLLIElement>,
  position: number,
  totalCount: number,
  columns: number,
  onFocusRow: (index: number, edge: 'first' | 'last') => void,
): void {
  const { key } = event;
  const target = arrowTarget(key, position, totalCount, columns);
  if (target !== undefined) {
    event.preventDefault();
    onFocusRow(target, key === 'ArrowUp' ? 'last' : 'first');
    return;
  }
  if (key !== 'Tab') return;
  const focusables = rowFocusables(event.currentTarget);
  const active = document.activeElement;
  if (!event.shiftKey && active === focusables[focusables.length - 1]) {
    if (position >= totalCount - 1) return;
    event.preventDefault();
    onFocusRow(position + 1, 'first');
  } else if (event.shiftKey && active === focusables[0] && position > 0) {
    event.preventDefault();
    onFocusRow(position - 1, 'last');
  }
}

/** The plain list's columns; a windowed list places its rows itself. */
const PLAIN_COLUMNS: Readonly<Record<number, string>> = {
  2: 'grid grid-cols-2',
  3: 'grid grid-cols-3',
  4: 'grid grid-cols-4',
};

/** The list box: plain flow rows, or absolutely positioned rows in a window. */
function ChapterRows({
  rows,
  totalCount,
  columns,
  mappingChapters,
  rowOf,
  containerRef,
  isVirtualized,
  totalSize,
  isPending,
  isDownloadPending,
  onFocusRow,
  onOpenChapter,
  onSetChapterRead,
  onMarkPreviousRead,
  onDownloadCommand,
  run,
}: ChapterRowsProps) {
  const { t } = useLingui();
  return (
    <ol
      ref={containerRef}
      aria-label={t({ id: 'chapters.title', message: 'Chapters' })}
      data-virtualized={isVirtualized ? '' : undefined}
      className={cn(
        'overflow-hidden rounded-box border-(length:--edge-width) border-edge bg-card shadow-sm',
        // Windowed rows are absolutely positioned inside the list; the list
        // keeps the full scroll height from the virtualizer's total size.
        isVirtualized ? 'relative' : PLAIN_COLUMNS[columns],
      )}
      {...(isVirtualized ? { style: { height: totalSize } } : {})}
    >
      {rows.map(({ key, chapter, position, dataIndex, measure, style }) => (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- roving focus crosses windowed rows; the handler only forwards Tab and arrow keys to the row controls (ruling recorded)
        <li
          // The release a row opens can change under it, as when one is saved or removed.
          key={rowOf.get(chapter.id)?.key ?? key}
          data-index={dataIndex}
          data-position={position}
          ref={measure}
          style={style}
          aria-setsize={totalCount}
          aria-posinset={position + 1}
          onKeyDown={(event) => chapterRowKeyDown(event, position, totalCount, columns, onFocusRow)}
          className={cn(
            'group/row relative flex min-h-11 items-center gap-1 pe-2 transition-colors hover:bg-muted/50 sm:pe-4',
            'border-border',
            position >= columns && 'border-t',
            position % columns > 0 && 'border-s',
          )}
        >
          <ChapterRowContent
            row={rowOf.get(chapter.id)!}
            isFirst={isFirstVisibleChapter(mappingChapters, chapter)}
            isPending={isPending}
            isDownloadPending={isDownloadPending}
            onOpenChapter={onOpenChapter}
            onSetChapterRead={onSetChapterRead}
            onMarkPreviousRead={onMarkPreviousRead}
            onDownloadCommand={onDownloadCommand}
            run={run}
          />
        </li>
      ))}
    </ol>
  );
}

interface ChapterBodyProps extends Omit<ChapterRowsProps, 'totalCount'> {
  readonly chapterCount: number;
  readonly visibleCount: number;
  readonly filter: ChapterFilter;
  readonly isLoading: boolean;
  readonly loadError: string | undefined;
  onRetryLoad: (() => void) | undefined;
}

/** Empty, filtered-empty or rows: one of the three list states. */
function ChapterBody({
  chapterCount,
  visibleCount,
  filter,
  isLoading,
  loadError,
  onRetryLoad,
  ...rows
}: ChapterBodyProps) {
  const { t } = useLingui();
  if (chapterCount === 0) {
    return <ChapterListEmpty isLoading={isLoading} loadError={loadError} onRetry={onRetryLoad} />;
  }
  if (visibleCount === 0) {
    return (
      <EmptyNote>
        {filter === 'unread'
          ? t({ id: 'chapters.emptyUnread', message: 'No unread chapters.' })
          : t({ id: 'chapters.emptyRead', message: 'No read chapters yet.' })}
      </EmptyNote>
    );
  }
  return <ChapterRows {...rows} totalCount={visibleCount} />;
}

export function MangaChapterList(props: MangaChapterListProps) {
  return (
    <LocaleScope>
      <LocalizedMangaChapterList {...props} />
    </LocaleScope>
  );
}

/** The saved downloads, with the running one at its live page count. */
function downloadsWithProgress(
  downloads: readonly ChapterDownloadState[],
  progress: DownloadProgress | null,
): readonly ChapterDownloadState[] {
  if (progress === null) return downloads;
  const { chapterId, completedPages, pageCount } = progress;
  return downloads.map((state) =>
    state.chapterId === chapterId && state.status === 'downloading'
      ? { ...state, completedPages, pageCount }
      : state,
  );
}

/** Moves focus to a row by its place in the list, mounting it first when it is out of the window. */
function useRowFocus({
  containerRef,
  rowCount,
  isVirtualized,
  scrollToRow,
}: {
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly rowCount: number;
  readonly isVirtualized: boolean;
  readonly scrollToRow: (index: number) => void;
}): (index: number, edge: 'first' | 'last') => void {
  const pendingFocus = useRef<{ index: number; edge: 'first' | 'last' } | null>(null);

  const applyPendingFocus = useCallback((): void => {
    const pending = pendingFocus.current;
    if (pending === null) return;
    const row = containerRef.current?.querySelector<HTMLElement>(
      `li[data-position="${pending.index}"]`,
    );
    if (row === null || row === undefined) return;
    const focusables = rowFocusables(row);
    const target = pending.edge === 'last' ? focusables[focusables.length - 1] : focusables[0];
    if (target === undefined) return;
    pendingFocus.current = null;
    target.focus();
  }, [containerRef]);

  const focusAfterScroll = useCallback((): void => {
    let tries = 0;
    const step = (): void => {
      if (pendingFocus.current === null) return;
      applyPendingFocus();
      tries += 1;
      if (pendingFocus.current !== null && tries < 12) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, [applyPendingFocus]);

  function focusRow(index: number, edge: 'first' | 'last'): void {
    const last = Math.max(0, rowCount - 1);
    const target = Math.max(0, Math.min(index, last));
    pendingFocus.current = { index: target, edge };
    const mounted = containerRef.current?.querySelector(`li[data-position="${target}"]`) ?? null;
    if (isVirtualized && mounted === null) {
      // The row is outside the window: mount it, then focus when it appears.
      scrollToRow(target);
      focusAfterScroll();
      return;
    }
    applyPendingFocus();
  }

  return focusRow;
}

function LocalizedMangaChapterList({
  chapters,
  readStates,
  downloads = [],
  downloadProgress = null,
  mappingId,
  isPending = false,
  isLoading = false,
  isDownloadPending = false,
  loadError,
  contentNoMatch,
  availableLanguages,
  unknownLanguageCount = 0,
  localChapterCount = 0,
  filteredByLanguage = false,
  localChapters = [],
  languageOrder,
  language,
  onOpenChapter,
  onRetryLoad,
  onSetChapterRead,
  onMarkPreviousRead,
  onDownloadCommand,
  controlsSlot,
}: MangaChapterListProps) {
  const { t, i18n } = useLingui();
  const [sort, setSort] = useStateReducer<ChapterSort, ChapterSort>((_, next) => next, 'newest');
  const [filter, setFilter] = useStateReducer<ChapterFilter, ChapterFilter>(
    (_, next) => next,
    'all',
  );
  const [error, setError] = useStateReducer<string | undefined, string | undefined>(
    (_, next) => next,
    undefined,
  );

  // One row per chapter number: below, "chapter" is the release its row opens.
  const releases = chaptersForMapping(chapters, mappingId);
  const allRows = chapterRows(releases, {
    savedChapters: localChapters,
    languages: languageOrder,
    readStates,
    downloads: downloadsWithProgress(downloads, downloadProgress),
  });
  const rowOf = new Map(allRows.map((row) => [row.chapter.id, row]));
  const mappingChapters = allRows.map((row) => row.chapter);
  const readIds = new Set(allRows.filter((row) => row.isRead).map((row) => row.chapter.id));
  const unreadCount = allRows.length - readIds.size;
  const select = (options: { readonly sort: ChapterSort; readonly filter: ChapterFilter }) =>
    selectChapters(mappingChapters, { ...options, mappingId: undefined, readIds });
  const visibleChapters = select({ sort, filter });
  const languageNotice = languageNoticeFor({
    contentNoMatch,
    availableLanguages,
    unknownLanguageCount,
    localChapterCount,
    filteredByLanguage,
    isLoading,
    loadError,
    mappingChapterCount: mappingChapters.length,
    chosenForTitle: language?.title !== undefined,
    canChoose: language !== undefined,
    i18n,
  });
  const {
    regionRef,
    columns,
    containerRef,
    isVirtualized,
    scrollMargin,
    totalSize,
    rows: virtualRows,
    measureRow,
    scrollToRow,
  } = useChapterVirtualizer(visibleChapters.length);

  const focusRow = useRowFocus({
    containerRef,
    rowCount: visibleChapters.length,
    isVirtualized,
    scrollToRow,
  });

  const listRows = buildChapterRows(visibleChapters, {
    rows: virtualRows,
    scrollMargin,
    measureRow,
    isVirtualized,
    columns,
  });

  function run(action: () => Promise<void> | void): void {
    setError(undefined);
    void Promise.resolve(action()).catch((caught: unknown) => {
      setError(
        userFailureMessage(
          caught,
          t({ id: 'chapters.updateError', message: 'Could not update reading state.' }),
        ),
      );
    });
  }

  // Bounded Flip reflow (m9): capture the in-viewport rows before a filter/sort commit
  // (never for a windowed list — its rows own their transform — and never past 40 changed
  // items), then slide them to their new slots after it. Past the bound the list snaps and
  // the summary line is the one cue.
  const reducedMotion = useReducedMotion();
  const flipStateRef = useRef<ReturnType<typeof captureFlipReflow>>(null);

  function captureReflow(next: readonly Chapter[]): void {
    flipStateRef.current = null;
    if (isVirtualized) return;
    const changed = flipReflowChangeCount(
      visibleChapters.map((chapter) => chapter.id),
      next.map((chapter) => chapter.id),
    );
    if (changed > FLIP_REFLOW_MAX_CHANGES) return;
    const container = containerRef.current;
    if (container === null) return;
    const viewportRows = Array.from(
      container.querySelectorAll<HTMLElement>('li[data-position]'),
    ).filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < window.innerHeight;
    });
    flipStateRef.current = captureFlipReflow(viewportRows);
  }

  function applyFilter(next: ChapterFilter): void {
    captureReflow(select({ sort, filter: next }));
    setFilter(next);
  }

  function applySort(next: ChapterSort): void {
    captureReflow(select({ sort: next, filter }));
    setSort(next);
  }

  useGSAP(
    () => {
      const state = flipStateRef.current;
      flipStateRef.current = null;
      if (state === null || isVirtualized) return;
      const container = containerRef.current;
      if (container === null) return;
      const rows = Array.from(container.querySelectorAll<HTMLElement>('li[data-position]'));
      if (rows.length > 0) playFlipReflow(state, rows, { reducedMotion });
    },
    { dependencies: [filter, sort, reducedMotion] },
  );

  // The toolbar's Download menu (proposal §2.4): the unread chapters that still need a
  // download command. "Next" is reading order, whatever order the list shows.
  const downloadableUnread = select({ sort: 'number', filter: 'unread' }).flatMap(
    (chapter): readonly DownloadTarget[] => {
      // One saved or running release is enough: another language of it is not fetched again.
      const [download] = rowOf.get(chapter.id)?.downloads ?? [];
      if (download === undefined) return [{ chapterId: chapter.id, command: 'download' }];
      const canRetry = downloadPresentation(download, i18n).commands.some(
        (entry) => entry.command === 'retry',
      );
      return canRetry ? [{ chapterId: download.chapterId, command: 'retry' }] : [];
    },
  );
  const downloadMenuItems: ActionMenuEntry[] =
    onDownloadCommand === undefined
      ? []
      : [
          {
            value: 'next-5-unread',
            label: t({ id: 'chapters.downloadMenu.next5', message: 'Next 5 unread' }),
            disabled: downloadableUnread.length === 0,
          },
          {
            value: 'all-unread',
            label: t({ id: 'chapters.downloadMenu.allUnread', message: 'All unread' }),
            disabled: downloadableUnread.length === 0,
          },
        ];

  function runDownloadMenuAction(action: string): void {
    if (onDownloadCommand === undefined) return;
    const targets =
      action === 'next-5-unread' ? downloadableUnread.slice(0, 5) : downloadableUnread;
    for (const { chapterId, command } of targets) onDownloadCommand(chapterId, command);
  }

  const totalCount =
    language?.selection.kind === 'all'
      ? allRows.length
      : language?.options.every((option) => option.count !== undefined) === true
        ? chapterRowCounter(localChapters)()
        : undefined;
  const toolbar = (
    <ChapterListControls
      filter={filter}
      sort={sort}
      onFilterChange={applyFilter}
      onSortChange={applySort}
      downloadMenuItems={downloadMenuItems}
      onDownloadMenuAction={runDownloadMenuAction}
      unreadCount={unreadCount}
      languageControl={
        language === undefined ? (
          <ChapterLanguageText
            tags={[
              ...new Set(releases.map((chapter) => normalizeChapterLanguage(chapter.language))),
            ]}
            chapterCount={allRows.length}
          />
        ) : (
          <ChapterLanguagePicker
            choice={language}
            chapterCount={allRows.length}
            totalCount={totalCount}
          />
        )
      }
    />
  );
  const controls =
    controlsSlot === undefined || controlsSlot === null
      ? toolbar
      : createPortal(toolbar, controlsSlot);

  return (
    <section
      ref={regionRef}
      aria-label={t({ id: 'chapters.title', message: 'Chapters' })}
      className="flex flex-col gap-3"
    >
      {/* The filter shows the unread count and the list shows the rest; this says both aloud. */}
      <p aria-live="polite" className="sr-only" data-testid="chapter-summary">
        {languageNotice?.summary ??
          chapterSummaryText(isLoading, unreadCount, mappingChapters.length, i18n)}
      </p>
      {controlsSlot === null ? null : controls}
      {language !== undefined && loadError !== undefined && mappingChapters.length > 0 ? (
        <LanguageLoadError message={loadError} onRetry={onRetryLoad} />
      ) : null}
      {error !== undefined ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {languageNotice !== undefined ? (
        <ChapterLanguageNotice notice={languageNotice} />
      ) : (
        <ChapterBody
          chapterCount={mappingChapters.length}
          visibleCount={visibleChapters.length}
          filter={filter}
          isLoading={isLoading}
          loadError={loadError}
          onRetryLoad={onRetryLoad}
          rows={listRows}
          columns={columns}
          mappingChapters={mappingChapters}
          rowOf={rowOf}
          containerRef={containerRef}
          isVirtualized={isVirtualized}
          totalSize={totalSize}
          isPending={isPending}
          isDownloadPending={isDownloadPending}
          onFocusRow={focusRow}
          onOpenChapter={onOpenChapter}
          onSetChapterRead={onSetChapterRead}
          onMarkPreviousRead={onMarkPreviousRead}
          onDownloadCommand={onDownloadCommand}
          run={run}
        />
      )}
    </section>
  );
}

/** Saved chapters stay listed when loading the rest of the languages fails. */
function LanguageLoadError({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: (() => void) | undefined;
}) {
  const { t } = useLingui();
  return (
    <Alert>
      <AlertTitle>{t({ id: 'chapters.loadError', message: 'Could not load chapters' })}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
      {onRetry === undefined ? null : (
        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onRetry}>
          {t({ id: 'sync.retry', message: 'Retry' })}
        </Button>
      )}
    </Alert>
  );
}

const SORT_PREFIX = 'sort:';

/**
 * The controls above the list, 36px each (44px on coarse pointers). The language, Sort and
 * Download share the first row, which Sort always fills, so its height never depends on the chip;
 * the filter sits under it, and beside it from 36em. Every query is in em, so text size counts as
 * much as width: under 12em (large text on a phone) Sort and Download fold into one menu.
 */
function ChapterListControls({
  filter,
  sort,
  onFilterChange,
  onSortChange,
  downloadMenuItems,
  onDownloadMenuAction,
  unreadCount,
  languageControl,
}: {
  readonly filter: ChapterFilter;
  readonly sort: ChapterSort;
  readonly onFilterChange: (filter: ChapterFilter) => void;
  readonly onSortChange: (sort: ChapterSort) => void;
  readonly downloadMenuItems: readonly ActionMenuEntry[];
  readonly onDownloadMenuAction: (action: string) => void;
  readonly unreadCount: number;
  readonly languageControl: ReactNode;
}) {
  const { t } = useLingui();
  const filterOptions: readonly SegmentedControlOption<ChapterFilter>[] = [
    { value: 'all', label: t({ id: 'chapters.filter.all', message: 'All' }) },
    {
      value: 'unread',
      label: t({ id: 'chapters.filter.unread', message: 'Unread' }),
      ...(unreadCount > 0 ? { count: unreadCount } : {}),
    },
    { value: 'read', label: t({ id: 'chapters.filter.read', message: 'Read' }) },
  ];
  return (
    <div data-chapter-controls="" className="@container pt-1 pb-0.5">
      <div className="flex flex-col gap-2 @min-[36em]:flex-row @min-[36em]:items-center">
        <div
          data-chapter-tools=""
          className="flex min-w-0 flex-nowrap items-center gap-2 @min-[36em]:flex-1"
        >
          {languageControl}
          <ChapterTools
            sort={sort}
            onSortChange={onSortChange}
            downloadMenuItems={downloadMenuItems}
            onDownloadMenuAction={onDownloadMenuAction}
          />
        </div>
        <div className="min-w-0 @min-[36em]:w-72 @min-[36em]:shrink-0">
          <SegmentedControl
            label={t({ id: 'chapters.filterLabel', message: 'Filter chapters' })}
            value={filter}
            options={filterOptions}
            onChange={onFilterChange}
            size="sm"
            scroll
          />
        </div>
      </div>
    </div>
  );
}

/** Sort and Download as two buttons, or as one menu when large text leaves no room for both. */
function ChapterTools({
  sort,
  onSortChange,
  downloadMenuItems,
  onDownloadMenuAction,
}: {
  readonly sort: ChapterSort;
  readonly onSortChange: (sort: ChapterSort) => void;
  readonly downloadMenuItems: readonly ActionMenuEntry[];
  readonly onDownloadMenuAction: (action: string) => void;
}) {
  const { t } = useLingui();
  const sortNames: Record<ChapterSort, string> = {
    newest: t({ id: 'chapters.sort.newest', message: 'Newest first' }),
    number: t({ id: 'chapters.sort.oldest', message: 'Oldest first' }),
    latest: t({ id: 'chapters.sort.date', message: 'Release date' }),
    unread: t({ id: 'chapters.sort.unreadFirst', message: 'Unread first' }),
  };
  const sortItems: readonly ActionMenuEntry[] = (
    ['newest', 'number', 'latest', 'unread'] as const
  ).map((value) => ({
    value: `${SORT_PREFIX}${value}`,
    label: sortNames[value],
    checked: value === sort,
  }));
  const onAction = (value: string) => {
    if (value.startsWith(SORT_PREFIX)) onSortChange(value.slice(SORT_PREFIX.length) as ChapterSort);
    else onDownloadMenuAction(value);
  };
  const sortLabel = t({ id: 'chapters.sortLabel', message: 'Sort chapters' });
  const downloadLabel = t({ id: 'chapters.downloadMenu.label', message: 'Download chapters' });
  const downloadDescription = t({
    id: 'chapters.downloadMenu.description',
    message: 'Download unread chapters for offline reading.',
  });
  const toolsLabel = t({
    id: 'chapters.tools.label',
    comment: 'The one menu that holds both chapter sorting and downloads when text is large.',
    message: 'Sort and download',
  });
  const hasDownloads = downloadMenuItems.length > 0;

  return (
    <div className="ms-auto flex shrink-0 items-center">
      <div className={cn('items-center gap-2', hasDownloads ? 'hidden @min-[12em]:flex' : 'flex')}>
        <ActionMenu
          items={sortItems}
          label={sortLabel}
          description={t({
            id: 'chapters.sort.description',
            message: 'Changes the order of this list.',
          })}
          onAction={onAction}
          trigger={
            <Button type="button" variant="ghost" size="tool">
              <ArrowDownUp aria-hidden />
              <span className="sr-only">
                {sortLabel}: {sortNames[sort]}
              </span>
            </Button>
          }
        />
        {hasDownloads ? (
          <Tooltip content={downloadLabel} side="bottom">
            <ActionMenu
              items={downloadMenuItems}
              label={downloadLabel}
              description={downloadDescription}
              onAction={onAction}
              trigger={
                <Button type="button" variant="ghost" size="tool" aria-label={downloadLabel}>
                  <ArrowDownToLine aria-hidden />
                </Button>
              }
            />
          </Tooltip>
        ) : null}
      </div>
      {hasDownloads ? (
        <div className="flex @min-[12em]:hidden">
          <ActionMenu
            items={[
              { type: 'separator', label: sortLabel },
              ...sortItems,
              { type: 'separator', label: downloadLabel },
              ...downloadMenuItems,
            ]}
            label={toolsLabel}
            description={downloadDescription}
            onAction={onAction}
            trigger={
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-9"
                aria-label={toolsLabel}
              >
                <Ellipsis aria-hidden className="size-4" />
              </Button>
            }
          />
        </div>
      ) : null}
    </div>
  );
}
