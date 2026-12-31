import { msg, plural } from '@lingui/core/macro';
import type { I18n } from '@lingui/core';
import { useLingui } from '@lingui/react/macro';
import { useId, useMemo, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { BookOpen, Info, ListChecks, Trash2 } from '@app/design-system/icons';
import { type ActionMenuEntry, Button, Checkbox, cn } from '@app/design-system';
import { pressCover } from '@app/design-system/motion';
import { CachedCoverImage } from '@/components/manga/CachedCoverImage.js';
import { CoverInitial } from '@/components/manga/CoverInitial.js';
import { OverflowMenu } from '@/components/manga/manga-card.js';
import { createLongPress } from '@/lib/long-press.js';
import { createTouchTapGuard } from '@/lib/touch-tap-guard.js';
import { chapterLabel as numberedLabel } from '../chapter-label.js';
import {
  formatReadingHistoryTime,
  readingRunRange,
  type ReadingHistoryListItem,
  type ReadingHistoryRun,
} from '../reading-history.js';

const COVER = 'h-15 w-10 shrink-0 rounded-control';

function itemLabel(item: ReadingHistoryListItem, i18n: I18n): string {
  const title = item.chapterTitle?.trim();
  if (title !== undefined && title.length > 0) return numberedLabel(title, i18n);
  if (item.chapterIndex !== undefined) {
    return i18n._(msg({ id: 'history.chapterFallback', message: `Chapter ${item.chapterIndex}` }));
  }
  return i18n._(msg({ id: 'history.chapterUntitled', message: 'Chapter' }));
}

function runLabel(run: ReadingHistoryRun, i18n: I18n): string {
  if (run.items.length === 1) return itemLabel(run.items[0], i18n);
  const range = readingRunRange(run);
  if (range !== undefined) {
    return i18n._(
      msg({
        id: 'history.row.chapterRange',
        comment: 'Chapters read one after another: first and last number.',
        message: `Chapters ${range.from}–${range.to}`,
      }),
    );
  }
  return i18n._(
    msg({
      id: 'history.row.chapterCount',
      message: plural(run.items.length, { one: '# chapter', other: '# chapters' }),
    }),
  );
}

function RowCover({ item }: { readonly item: ReadingHistoryListItem }) {
  if (item.coverImageUrl === undefined || item.providerId === undefined) {
    return <CoverInitial title={item.mangaTitle} className={COVER} />;
  }
  return (
    <span data-flip-id={item.mangaId} className="flex shrink-0 rounded-control">
      <CachedCoverImage
        providerId={item.providerId}
        mangaId={item.mangaId}
        remoteUrl={item.coverImageUrl}
        alt={item.mangaTitle}
        decorative
        userProvided={item.customCover === true}
        className={cn(COVER, 'object-cover')}
      />
    </span>
  );
}

export interface HistoryRowProps {
  readonly run: ReadingHistoryRun;
  readonly timeZone: string;
  readonly locale: string;
  readonly selecting: boolean;
  readonly selected: boolean;
  readonly busy: boolean;
  readonly onToggleSelected: (id: string) => void;
  readonly onResume: (item: ReadingHistoryListItem) => void;
  readonly onOpenManga: (item: ReadingHistoryListItem) => void;
  readonly onSelect: (id: string) => void;
  /** Removes the row at once. */
  readonly onDelete: (run: ReadingHistoryRun) => void;
  /** Slides the swiped row out first. */
  readonly onDismiss: (row: HTMLElement) => void;
}

/** What a swipe uncovers. `invisible` also keeps it from keyboards and screen readers until then. */
function RowTray({
  onOpenManga,
  onDismiss,
}: {
  readonly onOpenManga: () => void;
  readonly onDismiss: () => void;
}) {
  const { t } = useLingui();
  const action =
    'flex w-23 flex-col items-center justify-center gap-1 type-meta font-semibold transition-transform group-data-armed:scale-115 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';
  return (
    <>
      <div className="invisible absolute inset-0 flex justify-start bg-foreground text-background group-data-swipe-start:visible">
        <button type="button" tabIndex={-1} className={action} onClick={onOpenManga}>
          <Info aria-hidden className="size-5" />
          {t({ id: 'history.row.titlePage', message: 'Title page' })}
        </button>
      </div>
      <div className="invisible absolute inset-0 flex justify-end bg-destructive text-destructive-foreground group-data-swipe-end:visible">
        <button type="button" className={action} onClick={onDismiss}>
          <Trash2 aria-hidden className="size-5" />
          {t({ id: 'history.row.delete', message: 'Delete' })}
        </button>
      </div>
    </>
  );
}

function RowText({ run, timeZone, locale }: Pick<HistoryRowProps, 'run' | 'timeZone' | 'locale'>) {
  const { i18n } = useLingui();
  const [newest] = run.items;
  return (
    <>
      <RowCover item={newest} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate type-label text-foreground">{newest.mangaTitle}</span>
        <span className="truncate type-meta text-muted-foreground">{runLabel(run, i18n)}</span>
      </span>
      <time dateTime={newest.readAt} className="type-meta tabular-nums text-muted-foreground">
        {formatReadingHistoryTime(newest.readAt, { timeZone, locale })}
      </time>
    </>
  );
}

// The start padding is the target's own, so all of the row's fill before the actions is pressable.
const ROW_CONTENT = 'flex min-w-0 flex-1 items-center gap-3 py-2 ps-4 text-start tablet:ps-3';

function SelectableContent(props: HistoryRowProps & { readonly children: ReactNode }) {
  const { t, i18n } = useLingui();
  const { run, selected, busy, onToggleSelected, children } = props;
  const id = useId();
  const [newest] = run.items;
  const chapterLabel = runLabel(run, i18n);
  return (
    <label htmlFor={id} className={cn(ROW_CONTENT, 'cursor-pointer')}>
      <Checkbox
        id={id}
        checked={selected}
        disabled={busy}
        aria-label={t({
          id: 'history.row.selectAria',
          comment: 'Checkbox accessible name; manga title then chapter title.',
          message: `Select ${newest.mangaTitle}, ${chapterLabel}`,
        })}
        onCheckedChange={() => onToggleSelected(run.id)}
      />
      {children}
    </label>
  );
}

/** Tap, hold, right-click and keys on the row's main button. */
function useRowPress(onOpen: () => void, onDelete: () => void) {
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const longPress = useMemo(() => createLongPress(), []);
  const tapGuard = useMemo(() => createTouchTapGuard<HTMLButtonElement>(), []);
  const openMenu = () => menuTrigger.current?.click();
  return {
    menuTrigger,
    /** On the face, which also sees the finger once a swipe has captured it. */
    face: {
      onPointerMove: longPress.onPointerMove,
      onPointerUp: longPress.onPointerEnd,
      onPointerCancel: longPress.onPointerEnd,
    },
    button: {
      ...tapGuard.handlers,
      onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
        tapGuard.onPointerDown(event);
        longPress.onPointerDown(event, openMenu);
      },
      onContextMenu: (event: MouseEvent<HTMLButtonElement>) =>
        longPress.onContextMenu(event, openMenu),
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        const scrolled = tapGuard.shouldSuppressClick(event);
        const held = longPress.swallowsClick(event);
        if (!scrolled && !held) onOpen();
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
          event.preventDefault();
          openMenu();
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          // A key held down would empty the list one row after another.
          if (!event.repeat) onDelete();
        }
      },
    },
  };
}

function PressableContent(props: HistoryRowProps & { readonly children: ReactNode }) {
  const { t } = useLingui();
  const { run, busy, onResume, onOpenManga, onSelect, onDelete, children } = props;
  const [newest] = run.items;
  const title = newest.mangaTitle;
  const press = useRowPress(
    () => onResume(newest),
    () => onDelete(run),
  );
  const titlePage = t({ id: 'history.row.titlePage', message: 'Title page' });
  const remove = t({ id: 'history.row.delete', message: 'Delete' });
  const items: readonly ActionMenuEntry[] = [
    {
      value: 'resume',
      label: t({ id: 'history.row.continue', message: 'Continue reading' }),
      icon: <BookOpen aria-hidden className="size-4" />,
    },
    { value: 'title', label: titlePage, icon: <Info aria-hidden className="size-4" /> },
    {
      value: 'select',
      label: t({ id: 'history.select', message: 'Select' }),
      icon: <ListChecks aria-hidden className="size-4" />,
    },
    { type: 'separator' },
    {
      value: 'delete',
      label: remove,
      icon: <Trash2 aria-hidden className="size-4" />,
      destructive: true,
      disabled: busy,
    },
  ];
  const actions: Readonly<Record<string, () => void>> = {
    resume: () => onResume(newest),
    title: () => onOpenManga(newest),
    select: () => onSelect(run.id),
    delete: () => onDelete(run),
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1" {...press.face}>
      <button
        type="button"
        data-history-open
        className={cn(ROW_CONTENT, 'cursor-pointer focus-visible:outline-none')}
        {...press.button}
      >
        {children}
      </button>
      {/* A pointer that can hover gets the actions in the row; a finger swipes or holds. They step
          aside for the menu button, which stands in the same place while a keyboard is on it. */}
      <div className="flex opacity-0 group-has-[[data-manga-card-menu]_:focus-visible]:opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:hidden">
        <Button
          type="button"
          size="tool"
          variant="ghost"
          aria-label={t({
            id: 'history.row.titlePageAria',
            comment: 'Opens the page of this title; the title follows.',
            message: `Title page of ${title}`,
          })}
          onClick={() => onOpenManga(newest)}
        >
          <Info aria-hidden />
        </Button>
        <Button
          type="button"
          size="tool"
          variant="ghost"
          disabled={busy}
          aria-label={t({
            id: 'history.row.deleteTitleAria',
            comment: 'Removes this row from history; the title follows.',
            message: `Delete ${title} from history`,
          })}
          onClick={() => onDelete(run)}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      <OverflowMenu
        title={title}
        items={items}
        plainSheet
        onAction={(value) => actions[value]?.()}
        triggerRef={press.menuTrigger}
        placement="quiet"
      />
    </div>
  );
}

/**
 * One thing read. A tap goes on reading; swiping left deletes, swiping right opens the title page,
 * and a hold or right-click lists every action, so no gesture is the only way.
 */
export function HistoryRow(props: HistoryRowProps) {
  const { run, selecting, onDismiss } = props;
  const Content = selecting ? SelectableContent : PressableContent;
  const row = useRef<HTMLLIElement>(null);
  const onResume = (item: ReadingHistoryListItem) => {
    pressCover(row.current);
    props.onResume(item);
  };
  const onOpenManga = (item: ReadingHistoryListItem) => {
    pressCover(row.current);
    props.onOpenManga(item);
  };
  return (
    <li
      ref={row}
      data-history-part
      data-history-entry={run.id}
      data-swipe-row
      className="group relative overflow-hidden max-tablet:page-bleed tablet:-mx-3 tablet:rounded-control"
    >
      {selecting ? null : (
        <RowTray
          onOpenManga={() => onOpenManga(run.items[0])}
          onDismiss={() => {
            if (row.current !== null) onDismiss(row.current);
          }}
        />
      )}
      {/* The row wears the open button's focus: a ring on the button would sit under the cover. */}
      <div
        data-swipe-face
        className="swipe-face relative flex bg-background pe-4 tablet:bg-card pointer-fine:hover:bg-muted tablet:rounded-control tablet:pe-3 has-[[data-history-open]:focus-visible]:ring-2 has-[[data-history-open]:focus-visible]:ring-ring has-[[data-history-open]:focus-visible]:ring-inset"
      >
        <Content {...props} onResume={onResume} onOpenManga={onOpenManga}>
          <RowText run={run} timeZone={props.timeZone} locale={props.locale} />
        </Content>
      </div>
    </li>
  );
}
