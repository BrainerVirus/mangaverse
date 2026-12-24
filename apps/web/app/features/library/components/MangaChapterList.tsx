import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  useCallback,
  useRef,
  type CSSProperties,
  type Key,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import type { VirtualItem } from '@tanstack/react-virtual';
import {
  ArrowUpDown,
  Check,
  CheckCheck,
  CircleAlert,
  Clock,
  Download,
  Languages,
  LoaderCircle,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  TriangleAlert,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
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
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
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
  readChapterIds,
  selectChapters,
  type ChapterFilter,
  type ChapterSort,
} from '../chapter-list.js';
import { chapterAgeLabel, chapterLabel } from '../chapter-label.js';
import { chapterRows, type ChapterRow } from '../chapter-rows.js';
import { useChapterVirtualizer } from '../hooks/use-chapter-virtualizer.js';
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
  /** The chapter languages in effect, in priority order: a row opens the first it has. */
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
}

/**
 * The rows to mount: every chapter in the plain path, the virtualizer's window
 * otherwise. Kept out of the component so its render branches stay shallow.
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

  return window.rows.flatMap((row) => {
    const chapter = chapters[row.index];
    if (chapter === undefined) return [];
    return [
      {
        key: row.key,
        chapter,
        position: row.index,
        dataIndex: row.index,
        measure: window.measureRow,
        style: {
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          transform: `translateY(${row.start - window.scrollMargin}px)`,
        },
      } satisfies ChapterListRow,
    ];
  });
}

interface ChapterRowContentProps {
  readonly row: ChapterRow;
  readonly isFirst: boolean;
  readonly download: ChapterDownloadState | undefined;
  readonly isPending: boolean;
  readonly isDownloadPending: boolean;
  onOpenChapter: (chapterId: ChapterId) => void;
  onSetChapterRead: ((chapterId: ChapterId, read: boolean) => Promise<void> | void) | undefined;
  onMarkPreviousRead: ((chapterId: ChapterId) => Promise<void> | void) | undefined;
  onDownloadCommand: ((chapterId: ChapterId, command: DownloadCommand) => void) | undefined;
  run: (action: () => Promise<void> | void) => void;
}

interface DownloadPresentationCommand {
  readonly command: DownloadCommand;
  readonly label: string;
  /** A paused download resumes with Play; a failed page retry keeps RotateCcw. */
  readonly resume?: boolean;
}

interface DownloadPresentation {
  readonly badge: {
    readonly label: string;
    /** Stands in for the full label on a phone, beside the icon. */
    readonly shortLabel?: string;
    readonly icon?: LucideIcon;
    readonly variant: 'secondary' | 'outline' | 'destructive';
  };
  readonly title: string;
  readonly commands: readonly DownloadPresentationCommand[];
}

/** One row's download badge and the actions that fit its status. */
function downloadPresentation(
  download: ChapterDownloadState | undefined,
  i18n: I18n,
): DownloadPresentation | undefined {
  const cancelLabel = i18n._(msg({ id: 'sync.cancel', message: 'Cancel' }));
  const removeLabel = i18n._(msg({ id: 'chapters.download.remove', message: 'Remove' }));
  const completedPages = download?.completedPages ?? 0;
  const pageCount = download?.pageCount ?? 0;
  const failedPages = download?.failedPages ?? 0;
  if (download === undefined) {
    return {
      badge: {
        label: i18n._(msg({ id: 'chapters.download.notDownloaded', message: 'Not downloaded' })),
        variant: 'outline',
      },
      title: i18n._(
        msg({
          id: 'chapters.download.offlineHint',
          message: 'Download this chapter for offline reading',
        }),
      ),
      commands: [
        {
          command: 'download',
          label: i18n._(msg({ id: 'chapters.download.download', message: 'Download' })),
        },
      ],
    };
  }
  switch (download.status) {
    case 'queued':
      return {
        badge: {
          label: i18n._(msg({ id: 'chapters.download.queued', message: 'Queued' })),
          icon: Clock,
          variant: 'secondary',
        },
        title: i18n._(msg({ id: 'chapters.download.waiting', message: 'Waiting to download' })),
        commands: [{ command: 'cancel', label: cancelLabel }],
      };
    case 'downloading':
      return {
        badge: {
          label: i18n._(
            msg({
              id: 'chapters.download.downloading',
              comment: 'Completed pages over total pages for a running chapter download.',
              message: `Downloading ${completedPages}/${pageCount}`,
            }),
          ),
          shortLabel: `${completedPages}/${pageCount}`,
          icon: LoaderCircle,
          variant: 'secondary',
        },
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
        badge: {
          label: i18n._(msg({ id: 'chapters.download.offline', message: 'Offline' })),
          icon: Download,
          variant: 'secondary',
        },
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
        badge: {
          label: i18n._(
            msg({
              id: 'chapters.download.partial',
              comment: 'Completed pages over total pages for a partial chapter download.',
              message: `Partial ${completedPages}/${pageCount}`,
            }),
          ),
          shortLabel: `${completedPages}/${pageCount}`,
          icon: CircleAlert,
          variant: 'outline',
        },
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
        badge: {
          label: i18n._(msg({ id: 'chapters.download.paused', message: 'Download paused' })),
          shortLabel: i18n._(msg({ id: 'storage.downloadStatus.cancelled', message: 'Paused' })),
          icon: Pause,
          variant: 'outline',
        },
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
        badge: {
          label: i18n._(msg({ id: 'chapters.download.failed', message: 'Download failed' })),
          shortLabel: i18n._(msg({ id: 'storage.downloadStatus.failed', message: 'Failed' })),
          icon: TriangleAlert,
          variant: 'destructive',
        },
        title: i18n._(msg({ id: 'chapters.download.failedTitle', message: 'The download failed' })),
        commands: [
          { command: 'retry', label: i18n._(msg({ id: 'sync.retry', message: 'Retry' })) },
          { command: 'remove', label: removeLabel },
        ],
      };
  }
}

/** The icon that says what a download command does; a paused download resumes with Play. */
function downloadCommandIcon(command: DownloadCommand, resume: boolean): ReactNode {
  switch (command) {
    case 'download':
      return <Download className="size-4" />;
    case 'cancel':
      return <X className="size-4" />;
    case 'remove':
      return <Trash2 className="size-4" />;
    case 'retry':
      return resume ? <Play className="size-4" /> : <RotateCcw className="size-4" />;
  }
}

/** "Read in {language}" per other language, then this language's other releases. */
function useOtherReleaseActions({ chapter, others }: ChapterRow): ActionMenuEntry[] {
  const { t } = useLingui();
  const languageName = useChapterLanguageName('inline');
  const own = normalizeChapterLanguage(chapter.language);
  const versions = others.filter((release) => normalizeChapterLanguage(release.language) === own);
  return others.map((release) => {
    const tag = normalizeChapterLanguage(release.language);
    const language = languageName(tag);
    const version = versions.indexOf(release) + 2;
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
          : t({
              id: 'chapters.action.readIn',
              comment: 'Opens this one chapter in another language; the language name follows.',
              message: `Read in ${language}`,
            }),
      icon: <Languages className="size-4" />,
    };
  });
}

function downloadActionsFor(
  presentation: DownloadPresentation | undefined,
  disabled: boolean,
): ActionMenuEntry[] {
  return (presentation?.commands ?? []).map((action) => ({
    value: `download:${action.command}`,
    label: action.label,
    icon: downloadCommandIcon(action.command, action.resume === true),
    disabled,
  }));
}

/** Joins the groups that have entries, with a separator between them. */
function separateGroups(groups: readonly (readonly ActionMenuEntry[])[]): ActionMenuEntry[] {
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) => (index === 0 ? group : [{ type: 'separator' as const }, ...group]));
}

/** One overflow stop for every action on a chapter row. */
function ChapterActions({
  row,
  isFirst,
  isPending,
  isDownloadPending,
  presentation,
  onOpenChapter,
  onSetChapterRead,
  onMarkPreviousRead,
  onDownloadCommand,
  run,
  triggerRef,
}: {
  readonly row: ChapterRow;
  readonly isFirst: boolean;
  readonly isPending: boolean;
  readonly isDownloadPending: boolean;
  readonly presentation: DownloadPresentation | undefined;
  onOpenChapter: (chapterId: ChapterId) => void;
  onSetChapterRead: ((chapterId: ChapterId, read: boolean) => Promise<void> | void) | undefined;
  onMarkPreviousRead: ((chapterId: ChapterId) => Promise<void> | void) | undefined;
  onDownloadCommand: ((chapterId: ChapterId, command: DownloadCommand) => void) | undefined;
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
  const downloadActions =
    onDownloadCommand === undefined ? [] : downloadActionsFor(presentation, isDownloadPending);
  const actions = separateGroups([otherReleaseActions, readActions, downloadActions]);
  if (actions.length === 0) return null;

  return (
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
        } else if (value.startsWith('download:') && onDownloadCommand !== undefined) {
          onDownloadCommand(chapter.id, value.slice('download:'.length) as DownloadCommand);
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
          <MoreHorizontal aria-hidden className="size-4" />
        </Button>
      }
    />
  );
}

/** The saved state on one line: an icon with a short text on a phone, the full text from tablet. */
function ChapterDownloadBadge({
  id,
  badge,
  title,
}: {
  readonly id: string;
  readonly badge: DownloadPresentation['badge'];
  readonly title: string;
}) {
  const { icon: Icon, label, shortLabel, variant } = badge;
  return (
    <Badge
      as="span"
      id={id}
      variant={variant}
      title={title}
      aria-label={label}
      className="min-w-0"
      icon={Icon === undefined ? undefined : <Icon aria-hidden className="tablet:hidden" />}
    >
      {shortLabel === undefined ? (
        <span className="min-w-0 truncate">{label}</span>
      ) : (
        <>
          <span aria-hidden className="min-w-0 truncate tablet:hidden">
            {shortLabel}
          </span>
          <span className="min-w-0 truncate max-tablet:hidden">{label}</span>
        </>
      )}
    </Badge>
  );
}

/** One row's controls; the `<li>` and its positioning stay with the list. */
function ChapterRowContent({
  row,
  isFirst,
  download,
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
  const presentation = downloadPresentation(download, i18n);
  const downloadBadgeId = `chapter-download-${chapter.id}`;
  const metaId = `chapter-meta-${chapter.id}`;
  const menuTrigger = useRef<HTMLButtonElement>(null);
  // Open the sibling overflow menu (the same one the visible button opens) from the row press
  // area's right-click, Shift+F10 or ContextMenu key. The browser menu is suppressed only when
  // the row actually has a menu to open (proposal §5.2 and §5.3).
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
        aria-describedby={download === undefined ? metaId : `${metaId} ${downloadBadgeId}`}
        className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-3 ps-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:ps-4"
        onClick={() => onOpenChapter(chapter.id)}
        onContextMenu={(event) => {
          if (openMenu()) event.preventDefault();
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
          {/* The saved state ends the title's line, which truncates: read apart from the chapters,
              it can land late, and it never adds a line to the row. */}
          <span className="flex min-w-0 items-center gap-2">
            <span
              id={`chapter-title-${chapter.id}`}
              className={cn('min-w-0 truncate type-label', isRead && 'text-muted-foreground')}
            >
              {title}
            </span>
            {presentation !== undefined && download !== undefined ? (
              <span className="-my-1.5 flex max-w-2/3 shrink-0">
                <ChapterDownloadBadge
                  id={downloadBadgeId}
                  badge={presentation.badge}
                  title={presentation.title}
                />
              </span>
            ) : null}
          </span>
          <ChapterMeta id={metaId} row={row} />
        </span>
      </button>

      <ChapterActions
        row={row}
        isFirst={isFirst}
        isPending={isPending}
        isDownloadPending={isDownloadPending}
        presentation={presentation}
        onOpenChapter={onOpenChapter}
        onSetChapterRead={onSetChapterRead}
        onMarkPreviousRead={onMarkPreviousRead}
        onDownloadCommand={onDownloadCommand}
        run={run}
        triggerRef={menuTrigger}
      />
    </>
  );
}

/** The one quiet line under the title: "ES · EN · 3 d". The read state follows for a screen reader. */
function ChapterMeta({ id, row }: { readonly id: string; readonly row: ChapterRow }) {
  const { t } = useLingui();
  const { chapter, languages, isRead } = row;
  const codes = languages.map((tag) => tag.toUpperCase()).join(' · ');
  return (
    <span id={id} className="min-h-lh truncate type-meta text-muted-foreground">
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
      <ErrorState
        title={t({ id: 'chapters.loadError', message: 'Could not load chapters' })}
        message={loadError}
        {...(onRetry === undefined ? {} : { onRetry })}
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
    ? i18n._(msg({ id: 'chapters.emptySource', message: 'No chapters from this source yet.' }))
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
  readonly i18n: I18n;
}): LanguageNotice | undefined {
  const show =
    input.contentNoMatch !== undefined ||
    (input.filteredByLanguage &&
      input.localChapterCount > 0 &&
      input.mappingChapterCount === 0 &&
      !input.isLoading &&
      input.loadError === undefined);
  if (!show) return undefined;
  if (input.chosenForTitle) {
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
          message: 'This source has no chapters in this language. Choose another one above.',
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
            message: `This source offers: ${choices.join(', ')}.`,
          }),
        )
      : i18n._(
          msg({
            id: 'chapters.noMatch.noDeclaredLanguages',
            message: 'This source does not declare any content languages.',
          }),
        ),
    i18n._(
      msg({
        id: 'chapters.noMatch.changeLanguages',
        message:
          "Change the content languages in app settings or this source's settings to see chapters.",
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
  readonly mappingChapters: readonly Chapter[];
  /** The chapter row behind each listed chapter. */
  readonly rowOf: ReadonlyMap<ChapterId, ChapterRow>;
  readonly downloaded: ReadonlyMap<ChapterId, ChapterDownloadState>;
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
 * Roving focus across a windowed list: Tab continues into the next row even
 * when that row is not mounted yet, and the arrow keys move between rows.
 */
function chapterRowKeyDown(
  event: KeyboardEvent<HTMLLIElement>,
  position: number,
  totalCount: number,
  onFocusRow: (index: number, edge: 'first' | 'last') => void,
): void {
  const { key } = event;
  if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
    event.preventDefault();
    if (key === 'ArrowDown') onFocusRow(position + 1, 'first');
    else if (key === 'ArrowUp') onFocusRow(position - 1, 'last');
    else if (key === 'Home') onFocusRow(0, 'first');
    else onFocusRow(totalCount - 1, 'first');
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

/** The list box: plain flow rows, or absolutely positioned rows in a window. */
function ChapterRows({
  rows,
  totalCount,
  mappingChapters,
  rowOf,
  downloaded,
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
        '@container overflow-hidden rounded-box border-(length:--edge-width) border-edge bg-card shadow-sm',
        // Windowed rows are absolutely positioned inside the list; the list
        // keeps the full scroll height from the virtualizer's total size.
        isVirtualized ? 'relative' : 'divide-y divide-border',
      )}
      {...(isVirtualized ? { style: { height: totalSize } } : {})}
    >
      {rows.map(({ key, chapter, position, dataIndex, measure, style }) => (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- roving focus crosses windowed rows; the handler only forwards Tab and arrow keys to the row controls (ruling recorded)
        <li
          key={key}
          data-index={dataIndex}
          data-position={position}
          ref={measure}
          style={style}
          aria-setsize={totalCount}
          aria-posinset={position + 1}
          onKeyDown={(event) => chapterRowKeyDown(event, position, totalCount, onFocusRow)}
          className={cn(
            'flex min-h-11 items-center gap-2 pe-2 transition-colors hover:bg-muted/50 sm:pe-4',
            isVirtualized && 'border-t border-border',
          )}
        >
          <ChapterRowContent
            row={rowOf.get(chapter.id)!}
            isFirst={isFirstVisibleChapter(mappingChapters, chapter)}
            download={downloaded.get(chapter.id)}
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
): ReadonlyMap<ChapterId, ChapterDownloadState> {
  const downloaded = new Map(downloads.map((state) => [state.chapterId, state]));
  const current = progress === null ? undefined : downloaded.get(progress.chapterId);
  if (progress !== null && current?.status === 'downloading') {
    downloaded.set(progress.chapterId, {
      ...current,
      completedPages: progress.completedPages,
      pageCount: progress.pageCount,
    });
  }
  return downloaded;
}

/**
 * A row is read when any of its releases is, so unmarking it unmarks each of those. One at a time:
 * each write recounts the title's unread chapters.
 */
async function markReleasesUnread(
  [release, ...rest]: readonly Chapter[],
  readIds: ReadonlySet<ChapterId>,
  setRead: (chapterId: ChapterId, read: boolean) => Promise<void> | void,
): Promise<void> {
  if (release === undefined) return;
  if (readIds.has(release.id)) await setRead(release.id, false);
  return markReleasesUnread(rest, readIds, setRead);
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
    i18n,
  });
  const downloaded = downloadsWithProgress(downloads, downloadProgress);
  const {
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
  const downloadableUnread = select({ sort: 'number', filter: 'unread' }).flatMap((chapter) => {
    const presentation = downloadPresentation(downloaded.get(chapter.id), i18n);
    const command = presentation?.commands.find(
      (entry) => entry.command === 'download' || entry.command === 'retry',
    );
    return command === undefined ? [] : [{ chapter, command: command.command }];
  });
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
    for (const { chapter, command } of targets) onDownloadCommand(chapter.id, command);
  }

  const setRowRead =
    onSetChapterRead === undefined
      ? undefined
      : (chapterId: ChapterId, read: boolean) =>
          read
            ? onSetChapterRead(chapterId, true)
            : markReleasesUnread(
                rowOf.get(chapterId)?.releases ?? [],
                readChapterIds(readStates),
                onSetChapterRead,
              );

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
          <ChapterLanguagePicker choice={language} chapterCount={allRows.length} />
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
      aria-label={t({ id: 'chapters.title', message: 'Chapters' })}
      className="flex flex-col gap-4"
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
          mappingChapters={mappingChapters}
          rowOf={rowOf}
          downloaded={downloaded}
          containerRef={containerRef}
          isVirtualized={isVirtualized}
          totalSize={totalSize}
          isPending={isPending}
          isDownloadPending={isDownloadPending}
          onFocusRow={focusRow}
          onOpenChapter={onOpenChapter}
          onSetChapterRead={setRowRead}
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
    <div data-chapter-controls="" className="@container py-2">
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
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-9 px-0 @min-[42em]:w-auto @min-[42em]:min-w-36 @min-[42em]:justify-start @min-[42em]:px-3"
            >
              <ArrowUpDown aria-hidden className="size-4" />
              <span className="sr-only">{sortLabel}: </span>
              <span className="sr-only @min-[42em]:not-sr-only">{sortNames[sort]}</span>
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
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-9"
                  aria-label={downloadLabel}
                >
                  <Download aria-hidden className="size-4" />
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
                <MoreHorizontal aria-hidden className="size-4" />
              </Button>
            }
          />
        </div>
      ) : null}
    </div>
  );
}
