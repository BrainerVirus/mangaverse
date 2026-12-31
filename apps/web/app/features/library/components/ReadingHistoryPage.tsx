import { msg, plural } from '@lingui/core/macro';
import type { I18n } from '@lingui/core';
import { useLingui } from '@lingui/react/macro';
import { useId, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ListChecks, Trash2 } from '@app/design-system/icons';
import {
  ActionBar,
  ActionBarButton,
  ActionBarCount,
  ActionBarGroup,
  Button,
  Checkbox,
  type CheckedState,
  LoadingState,
  PageContainer,
  useStateReducer,
} from '@app/design-system';
import { ConfirmDestructiveDialog } from '@/components/ConfirmDestructiveDialog.js';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activeLocale } from '@/i18n/runtime';
import { resolveReadingRecapTimeZone, type ReadingHistoryClearPeriod } from '@app/shared';
import { useHistoryListMotion } from '../hooks/use-history-list-motion.js';
import { useSwipeRows } from '../hooks/use-swipe-rows.js';
import {
  groupReadingHistoryByDay,
  groupReadingRuns,
  readingHistoryWeek,
  type ReadingHistoryDayGroup,
  type ReadingHistoryListItem,
  type ReadingHistoryRun,
} from '../reading-history.js';
import { HistoryHeader, HistorySearchField } from './HistoryHeader.js';
import { HistoryRow } from './HistoryRow.js';
import { HistoryWeek } from './HistoryWeek.js';

export interface ReadingHistoryPageProps {
  readonly status: 'loading' | 'error' | 'ready';
  readonly items: readonly ReadingHistoryListItem[];
  readonly total: number;
  readonly hasMore?: boolean | undefined;
  readonly isLoadingMore?: boolean | undefined;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly incognito: boolean;
  readonly onIncognitoChange: (enabled: boolean) => void;
  /** Clock override for deterministic day grouping in tests. */
  readonly now?: Date | string | undefined;
  readonly timeZone?: string | undefined;
  /** A time range is being cleared. */
  readonly busy?: boolean | undefined;
  readonly clearingAll?: boolean | undefined;
  readonly onResumeChapter: (item: ReadingHistoryListItem) => void;
  readonly onOpenManga: (item: ReadingHistoryListItem) => void;
  /** Takes the entries off the page at once and offers Undo. Rejects when nothing was deleted. */
  readonly onDeleteEntries: (rowIds: readonly string[]) => void | Promise<void>;
  readonly onClearPeriod: (period: ReadingHistoryClearPeriod) => void | Promise<void>;
  readonly onLoadMore?: (() => void) | undefined;
  readonly onOpenActivity?: (() => void) | undefined;
  readonly onRetry?: (() => void) | undefined;
}

interface HistoryViewState {
  readonly selecting: boolean;
  readonly selectedIds: readonly string[];
  readonly clearAllOpen: boolean;
  readonly searchOpen: boolean;
  readonly searchPrevProp: string;
  readonly searchDraft: string;
}

const INITIAL_VIEW: HistoryViewState = {
  selecting: false,
  selectedIds: [],
  clearAllOpen: false,
  searchOpen: false,
  searchPrevProp: '',
  searchDraft: '',
};

const patchView = (state: HistoryViewState, next: Partial<HistoryViewState>): HistoryViewState => ({
  ...state,
  ...next,
});

function dayGroupHeading(group: Omit<ReadingHistoryDayGroup, 'items'>, i18n: I18n): string {
  if (group.kind === 'today') return i18n._(msg({ id: 'history.day.today', message: 'Today' }));
  if (group.kind === 'yesterday') {
    return i18n._(msg({ id: 'history.day.yesterday', message: 'Yesterday' }));
  }
  return group.dateLabel ?? group.key;
}

function resolveSearchInputValue(
  query: string,
  state: Pick<HistoryViewState, 'searchPrevProp' | 'searchDraft'>,
): string {
  if (query === state.searchPrevProp || query.trim() === state.searchDraft.trim()) {
    return state.searchDraft;
  }
  return query;
}

function SelectionHeaderRow({
  loadedCount,
  selectedCount,
  allSelected,
  busy,
  onToggleSelectAll,
  onClearSelection,
  onDone,
}: {
  readonly loadedCount: number;
  readonly selectedCount: number;
  readonly allSelected: boolean;
  readonly busy: boolean;
  readonly onToggleSelectAll: () => void;
  readonly onClearSelection: () => void;
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  const selectAllId = useId();
  const checked: CheckedState = allSelected ? true : selectedCount > 0 ? 'indeterminate' : false;

  return (
    <section
      aria-label={t({ id: 'history.selectionToolbar', message: 'History selection' })}
      className="flex flex-wrap items-center gap-3"
    >
      <label
        htmlFor={selectAllId}
        className="flex min-h-11 items-center gap-2 type-label text-foreground"
      >
        <Checkbox
          id={selectAllId}
          checked={checked}
          disabled={busy || loadedCount === 0}
          aria-label={t({
            id: 'history.selectAllAria',
            comment: 'Select-all checkbox accessible name with loaded entry count.',
            message: `Select all ${loadedCount} loaded history entries`,
          })}
          onCheckedChange={onToggleSelectAll}
        />
        {t({ id: 'history.selectAll', message: 'Select all' })}
      </label>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={busy || selectedCount === 0}
        onClick={onClearSelection}
      >
        {t({ id: 'history.clearSelection', message: 'Clear selection' })}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onDone}>
        <ListChecks aria-hidden className="size-4" />
        {t({ id: 'history.doneSelecting', message: 'Done' })}
      </Button>
    </section>
  );
}

function HistoryEmptyView({
  hasFilter,
  onClearFilter,
}: {
  readonly hasFilter: boolean;
  readonly onClearFilter: () => void;
}) {
  const { t } = useLingui();
  if (hasFilter) {
    return (
      <EmptyState
        type="no-results"
        title={t({ id: 'history.emptyFilteredTitle', message: 'No matching history' })}
        description={t({
          id: 'history.emptyFilteredDescription',
          message: 'No read chapters match that title filter.',
        })}
        action={{
          label: t({ id: 'history.clearSearch', message: 'Clear filter' }),
          onClick: onClearFilter,
        }}
      />
    );
  }
  return (
    <EmptyState
      type="no-chapters"
      title={t({ id: 'history.emptyTitle', message: 'No reading history yet' })}
      description={t({
        id: 'history.emptyDescription',
        message: 'Chapters you open appear here chronologically unless Incognito mode is on.',
      })}
    />
  );
}

interface HistoryDay extends Omit<ReadingHistoryDayGroup, 'items'> {
  readonly runs: readonly ReadingHistoryRun[];
}

function LoadMore({
  items,
  total,
  disabled,
  loading,
  onLoadMore,
}: {
  readonly items: ReadingHistoryPageProps['items'];
  readonly total: number;
  readonly disabled: boolean;
  readonly loading: boolean;
  readonly onLoadMore: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="type-meta tabular-nums text-muted-foreground">
        {t({
          id: 'history.showingCount',
          comment: 'Loaded count out of total reading history entries.',
          message: `Showing ${items.length} of ${total}`,
        })}
      </p>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onLoadMore}>
        {loading
          ? t({ id: 'history.loadingMore', message: 'Loading…' })
          : t({ id: 'history.loadMore', message: 'Load more' })}
      </Button>
    </div>
  );
}

/** The route reports a failed save itself, with a retry; the page only must not throw it again. */
function reported(save: void | Promise<void>): void {
  void Promise.resolve(save).catch(() => undefined);
}

function rowOf(page: HTMLElement | null, id: string): HTMLElement | undefined {
  const rows = [...(page?.querySelectorAll<HTMLElement>('[data-history-entry]') ?? [])];
  return rows.find((row) => row.dataset['historyEntry'] === id);
}

function focusRow(
  page: HTMLElement | null,
  run: ReadingHistoryRun | undefined,
  options?: FocusOptions,
): void {
  if (run === undefined) return;
  rowOf(page, run.id)?.querySelector<HTMLElement>('[data-history-open]')?.focus(options);
}

/** Moves to the row that stands there once `run` is gone, so a keyboard keeps its place. */
function focusNeighbour(
  list: HTMLElement | null,
  runs: readonly ReadingHistoryRun[],
  run: ReadingHistoryRun,
): void {
  if (rowOf(list, run.id)?.contains(document.activeElement) !== true) return;
  const index = runs.indexOf(run);
  const previous = runs[index - 1];
  const next = runs[index + 1];
  // With nothing between them, two rows of one title become one, and the first of them stays.
  const merges = previous !== undefined && previous.items[0].mangaId === next?.items[0].mangaId;
  focusRow(list, merges ? previous : (next ?? previous));
}

function HistoryList({
  days,
  selecting,
  selectedIds,
  busy,
  timeZone,
  locale,
  onToggleSelected,
  onSelect,
  onResumeChapter,
  onOpenManga,
  onDeleteEntries,
}: Pick<ReadingHistoryPageProps, 'onResumeChapter' | 'onOpenManga' | 'onDeleteEntries'> & {
  readonly days: readonly HistoryDay[];
  readonly selecting: boolean;
  readonly selectedIds: ReadonlySet<string>;
  readonly busy: boolean;
  readonly timeZone: string;
  readonly locale: string;
  readonly onToggleSelected: (id: string) => void;
  readonly onSelect: (id: string) => void;
}) {
  const { i18n } = useLingui();
  const listRef = useRef<HTMLDivElement>(null);
  const runs = days.flatMap((day) => day.runs);
  const captureRows = useHistoryListMotion(
    listRef,
    runs.map((run) => run.id),
  );
  const remove = (run: ReadingHistoryRun) => {
    captureRows();
    focusNeighbour(listRef.current, runs, run);
    return onDeleteEntries(run.rowIds);
  };
  const swipes = useSwipeRows(listRef, {
    enabled: !selecting && !busy,
    onAction: (row, side) => {
      const run = runs.find((candidate) => candidate.id === row.dataset['historyEntry']);
      if (run === undefined) return undefined;
      if (side === 'end') return remove(run);
      onOpenManga(run.items[0]);
      return undefined;
    },
  });
  return (
    <div ref={listRef} className="flex flex-col gap-4 tablet:gap-6">
      {days.map((day) => {
        const heading = dayGroupHeading(day, i18n);
        return (
          <section key={day.key} aria-label={heading} className="flex flex-col gap-1 surface-wide">
            <h2 data-history-part className="type-heading">
              {heading}
            </h2>
            <ul className="flex flex-col row-rules row-rules-bleed">
              {day.runs.map((run) => (
                <HistoryRow
                  key={run.id}
                  run={run}
                  timeZone={timeZone}
                  locale={locale}
                  selecting={selecting}
                  selected={selectedIds.has(run.id)}
                  busy={busy}
                  onToggleSelected={onToggleSelected}
                  onResume={onResumeChapter}
                  onOpenManga={onOpenManga}
                  onSelect={onSelect}
                  onDelete={(target) => reported(remove(target))}
                  onDismiss={(row) => swipes.current?.dismiss(row)}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** What stands in for the list while there is none, or the list itself. */
function HistoryStatus({
  status,
  empty,
  hasFilter,
  onRetry,
  onClearFilter,
  children,
}: Pick<ReadingHistoryPageProps, 'status' | 'onRetry'> & {
  readonly empty: boolean;
  readonly hasFilter: boolean;
  readonly onClearFilter: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useLingui();
  if (status === 'loading') return <LoadingState type="sections" count={3} />;
  if (status === 'error') {
    return (
      <ErrorState
        title={t({ id: 'history.loadErrorTitle', message: 'Could not load reading history' })}
        message={t({
          id: 'history.loadErrorMessage',
          message: 'Local reading history failed to load. Try again in a moment.',
        })}
        {...(onRetry === undefined ? {} : { onRetry })}
      />
    );
  }
  if (empty) return <HistoryEmptyView hasFilter={hasFilter} onClearFilter={onClearFilter} />;
  return children;
}

export function ReadingHistoryPage(props: ReadingHistoryPageProps) {
  return (
    <LocaleScope>
      <LocalizedReadingHistoryPage {...props} />
    </LocaleScope>
  );
}

function groupDays(props: ReadingHistoryPageProps, timeZone: string, locale: string): HistoryDay[] {
  return groupReadingHistoryByDay(props.items, { now: props.now, timeZone, locale }).map(
    ({ items, ...day }) => ({ ...day, runs: groupReadingRuns(items) }),
  );
}

/** The week's bars, or nothing when the loaded entries may not reach back seven days. */
function weekFor(props: ReadingHistoryPageProps, timeZone: string, hasFilter: boolean) {
  if (props.status !== 'ready' || props.items.length === 0 || hasFilter) return undefined;
  const week = readingHistoryWeek(props.items, { now: props.now, timeZone });
  // Entries come newest first, so the last one says how far back the page goes.
  const oldestInWeek = readingHistoryWeek(props.items.slice(-1), { now: props.now, timeZone }).some(
    (day) => day.chapters > 0,
  );
  return props.hasMore === true && oldestInWeek ? undefined : week;
}

type PatchView = (next: Partial<HistoryViewState>) => void;

function useHistorySearch(
  props: ReadingHistoryPageProps,
  view: HistoryViewState,
  patch: PatchView,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hasFilter = props.query.trim().length > 0;
  const open = view.searchOpen || hasFilter;
  const change = (next: string) => {
    patch({ searchDraft: next, searchPrevProp: props.query });
    props.onQueryChange(next);
  };
  const close = () => {
    patch({ searchOpen: false });
    if (hasFilter) change('');
  };
  const toggle = () => {
    if (open) {
      close();
      return;
    }
    // iOS only raises the keyboard when focus lands inside the tap itself.
    flushSync(() => patch({ searchOpen: true }));
    inputRef.current?.focus();
  };
  return { inputRef, hasFilter, open, change, close, toggle };
}

function useHistorySelection(
  runs: readonly ReadingHistoryRun[],
  view: HistoryViewState,
  patch: PatchView,
) {
  const picked = new Set(view.selectedIds);
  // A row that has gone is no longer selected.
  const selected = runs.filter((run) => picked.has(run.id));
  const ids = new Set(selected.map((run) => run.id));
  const all = runs.length > 0 && selected.length === runs.length;
  return {
    active: view.selecting && runs.length > 0,
    selected,
    ids,
    all,
    start: (id?: string) => patch({ selecting: true, selectedIds: id === undefined ? [] : [id] }),
    stop: () => patch({ selecting: false, selectedIds: [] }),
    clear: () => patch({ selectedIds: [] }),
    toggleAll: () => patch({ selectedIds: all ? [] : runs.map((run) => run.id) }),
    toggle: (id: string) =>
      patch({ selectedIds: ids.has(id) ? [...ids].filter((other) => other !== id) : [...ids, id] }),
  };
}

function LocalizedReadingHistoryPage(props: ReadingHistoryPageProps) {
  const { t } = useLingui();
  const [view, patch] = useStateReducer(patchView, INITIAL_VIEW);
  const timeZone = resolveReadingRecapTimeZone(props.timeZone);
  const locale = activeLocale();
  const search = useHistorySearch(props, view, patch);
  const days = groupDays(props, timeZone, locale);
  const runs = days.flatMap((day) => day.runs);
  const week = weekFor(props, timeZone, search.hasFilter);
  const selection = useHistorySelection(runs, view, patch);
  const selectedCount = selection.selected.length;
  const busy = props.busy === true;
  const pageRef = useRef<HTMLElement>(null);

  const deleteSelected = () => {
    if (selectedCount === 0) return;
    // The bar with the pressed button goes away, so the keyboard moves to the first row that stays.
    const from = runs.findIndex((run) => selection.ids.has(run.id));
    const stays = (run: ReadingHistoryRun) => !selection.ids.has(run.id);
    const previous = runs.slice(0, from).filter(stays).at(-1);
    const next = runs.slice(from).find(stays);
    // Two rows of one title that come together become one, and the first of them stays.
    const merges = previous !== undefined && previous.items[0].mangaId === next?.items[0].mangaId;
    const survivor = merges ? previous : (next ?? previous);
    flushSync(() => selection.stop());
    focusRow(pageRef.current, survivor, { preventScroll: true });
    reported(props.onDeleteEntries(selection.selected.flatMap((run) => run.rowIds)));
  };
  const clearPeriod = (period: ReadingHistoryClearPeriod) => {
    if (period === 'all') {
      patch({ clearAllOpen: true });
      return;
    }
    selection.stop();
    reported(props.onClearPeriod(period));
  };
  const confirmClearAll = () => {
    reported(
      Promise.resolve(props.onClearPeriod('all')).then(() =>
        patch({ clearAllOpen: false, selecting: false, selectedIds: [] }),
      ),
    );
  };

  return (
    <PageContainer variant="read" columns={week === undefined ? 1 : 2}>
      <section
        ref={pageRef}
        aria-label={t({ id: 'library.history', message: 'History' })}
        className={
          selection.active ? 'flex flex-col gap-4 pb-24 scroll-pb-24' : 'flex flex-col gap-4'
        }
      >
        <HistoryHeader
          hasItems={props.status === 'ready' && runs.length > 0}
          busy={busy}
          incognito={props.incognito}
          onIncognitoChange={props.onIncognitoChange}
          canSearch={props.status === 'ready' && (runs.length > 0 || search.open)}
          searchOpen={search.open}
          onToggleSearch={search.toggle}
          onSelect={() => selection.start()}
          onClearPeriod={clearPeriod}
          onOpenActivity={props.onOpenActivity}
        />
        {search.open ? (
          <HistorySearchField
            query={resolveSearchInputValue(props.query, view)}
            inputRef={search.inputRef}
            onQueryChange={search.change}
            onClose={search.close}
          />
        ) : null}
        <HistoryStatus
          status={props.status}
          empty={runs.length === 0}
          hasFilter={search.hasFilter}
          onRetry={props.onRetry}
          onClearFilter={search.close}
        >
          <div className="flex items-start gap-6">
            <div className="flex min-w-0 max-w-compact flex-1 flex-col gap-4">
              {selection.active ? (
                <SelectionHeaderRow
                  loadedCount={runs.length}
                  selectedCount={selectedCount}
                  allSelected={selection.all}
                  busy={busy}
                  onToggleSelectAll={selection.toggleAll}
                  onClearSelection={selection.clear}
                  onDone={selection.stop}
                />
              ) : null}
              <HistoryList
                days={days}
                selecting={selection.active}
                selectedIds={selection.ids}
                busy={busy}
                timeZone={timeZone}
                locale={locale}
                onToggleSelected={selection.toggle}
                onSelect={selection.start}
                onResumeChapter={props.onResumeChapter}
                onOpenManga={props.onOpenManga}
                onDeleteEntries={props.onDeleteEntries}
              />
              {props.hasMore === true && props.onLoadMore !== undefined ? (
                <LoadMore
                  items={props.items}
                  total={props.total}
                  loading={props.isLoadingMore === true}
                  disabled={props.isLoadingMore === true || busy}
                  onLoadMore={props.onLoadMore}
                />
              ) : null}
            </div>
            {week === undefined ? null : (
              <div className="sticky top-8 w-72 shrink-0 max-desktop:hidden">
                <HistoryWeek days={week} />
              </div>
            )}
          </div>
        </HistoryStatus>
      </section>

      <ActionBar
        label={t({ id: 'history.selectionActions', message: 'Selected history actions' })}
        open={selection.active}
      >
        <ActionBarCount>
          {t({
            id: 'history.selectedCount',
            comment: 'Count of selected reading history entries.',
            message: plural(selectedCount, {
              one: '# selected',
              other: '# selected',
            }),
          })}
        </ActionBarCount>
        <ActionBarGroup label={t({ id: 'history.bulkActions', message: 'History actions' })}>
          <ActionBarButton disabled={selectedCount === 0 || busy} onClick={deleteSelected}>
            <Trash2 aria-hidden className="size-4" />
            {t({ id: 'history.deleteSelected', message: 'Delete selected' })}
          </ActionBarButton>
        </ActionBarGroup>
      </ActionBar>

      <ConfirmDestructiveDialog
        open={view.clearAllOpen}
        title={t({ id: 'history.clearAllDialog.title', message: 'Clear all reading history?' })}
        description={t({
          id: 'history.clearAllDialog.description',
          message:
            'This removes every entry from your local reading history. Your chapter progress and library entries stay intact.',
        })}
        cancelLabel={t({ id: 'history.clearAllDialog.cancel', message: 'Keep history' })}
        actionLabel={t({ id: 'history.clearAllDialog.confirm', message: 'Clear all history' })}
        pendingLabel={t({ id: 'history.clearAllDialog.pending', message: 'Clearing…' })}
        isPending={props.clearingAll === true}
        onOpenChange={(open) => patch({ clearAllOpen: open })}
        onConfirm={confirmClearAll}
      />
    </PageContainer>
  );
}
