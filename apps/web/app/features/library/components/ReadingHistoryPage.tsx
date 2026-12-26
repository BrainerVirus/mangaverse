import { msg, plural } from '@lingui/core/macro';
import type { I18n } from '@lingui/core';
import { useLingui } from '@lingui/react/macro';
import { useId } from 'react';
import {
  Activity,
  BookOpen,
  CheckSquare,
  Clock,
  EyeOff,
  ListChecks,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ActionBar,
  ActionBarButton,
  ActionBarCount,
  ActionBarGroup,
  ActionMenu,
  type ActionMenuEntry,
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  type CheckedState,
  Input,
  ListRow,
  LoadingState,
  PageContainer,
  PageHeader,
  SettingRow,
  Switch,
  useStateReducer,
} from '@app/design-system';
import { ConfirmDestructiveDialog } from '@/components/ConfirmDestructiveDialog.js';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { CachedCoverImage } from '@/components/manga/CachedCoverImage.js';
import { CoverInitial } from '@/components/manga/CoverInitial.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activeLocale } from '@/i18n/runtime';
import {
  humanizeProviderId,
  providerDisplayName,
  resolveReadingRecapTimeZone,
  type ReadingHistoryClearPeriod,
} from '@app/shared';
import {
  formatReadingHistoryTime,
  groupReadingHistoryByDay,
  type ReadingHistoryDayGroup,
  type ReadingHistoryListItem,
} from '../reading-history.js';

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
  readonly providerLabels?: Readonly<Record<string, string>> | undefined;
  /** Clock override for deterministic day grouping in tests. */
  readonly now?: Date | string | undefined;
  readonly timeZone?: string | undefined;
  readonly busy?: boolean | undefined;
  readonly clearingAll?: boolean | undefined;
  readonly onResumeChapter: (item: ReadingHistoryListItem) => void;
  readonly onOpenManga: (item: ReadingHistoryListItem) => void;
  readonly onDeleteEntries: (rowIds: readonly string[]) => void | Promise<void>;
  readonly onClearPeriod: (period: ReadingHistoryClearPeriod) => void | Promise<void>;
  readonly onLoadMore?: (() => void) | undefined;
  readonly onOpenActivity?: (() => void) | undefined;
  readonly onBack: () => void;
  readonly onRetry?: (() => void) | undefined;
}

interface HistorySelectionState {
  readonly selecting: boolean;
  readonly selectedIds: readonly string[];
  readonly clearAllOpen: boolean;
  readonly searchPrevProp: string;
  readonly searchDraft: string;
}

type HistorySelectionEvent =
  | { readonly type: 'toggle_selecting' }
  | { readonly type: 'exit_selecting' }
  | { readonly type: 'toggle_item'; readonly id: string }
  | { readonly type: 'select_all'; readonly ids: readonly string[] }
  | { readonly type: 'clear_selection' }
  | { readonly type: 'set_clear_all_open'; readonly open: boolean }
  | { readonly type: 'set_search_draft'; readonly value: string; readonly propQuery: string };

function historySelectionReducer(
  state: HistorySelectionState,
  event: HistorySelectionEvent,
): HistorySelectionState {
  switch (event.type) {
    case 'toggle_selecting':
      return {
        ...state,
        selecting: !state.selecting,
        selectedIds: [],
      };
    case 'exit_selecting':
      return {
        ...state,
        selecting: false,
        selectedIds: [],
      };
    case 'toggle_item': {
      const exists = state.selectedIds.includes(event.id);
      return {
        ...state,
        selectedIds: exists
          ? state.selectedIds.filter((id) => id !== event.id)
          : [...state.selectedIds, event.id],
      };
    }
    case 'select_all':
      return {
        ...state,
        selectedIds: [...event.ids],
      };
    case 'clear_selection':
      return {
        ...state,
        selectedIds: [],
      };
    case 'set_clear_all_open':
      return {
        ...state,
        clearAllOpen: event.open,
      };
    case 'set_search_draft':
      return {
        ...state,
        searchPrevProp: event.propQuery,
        searchDraft: event.value,
      };
  }
}

const INITIAL_SELECTION_STATE: HistorySelectionState = {
  selecting: false,
  selectedIds: [],
  clearAllOpen: false,
  searchPrevProp: '',
  searchDraft: '',
};

function sourceName(
  providerId: string | undefined,
  labels: Readonly<Record<string, string>> | undefined,
): string | undefined {
  if (providerId === undefined) return undefined;
  return providerDisplayName(providerId, labels) ?? humanizeProviderId(providerId);
}

function chapterLabelFor(item: ReadingHistoryListItem, i18n: I18n): string {
  const title = item.chapterTitle?.trim();
  if (title !== undefined && title.length > 0) return title;
  if (item.chapterIndex !== undefined) {
    return i18n._(msg({ id: 'history.chapterFallback', message: `Chapter ${item.chapterIndex}` }));
  }
  return i18n._(msg({ id: 'history.chapterUntitled', message: 'Chapter' }));
}

function dayGroupHeading(group: ReadingHistoryDayGroup, i18n: I18n): string {
  if (group.kind === 'today') return i18n._(msg({ id: 'history.day.today', message: 'Today' }));
  if (group.kind === 'yesterday') {
    return i18n._(msg({ id: 'history.day.yesterday', message: 'Yesterday' }));
  }
  return group.dateLabel ?? group.key;
}

function HistoryHeader({
  status,
  hasItems,
  selecting,
  busy,
  onToggleSelecting,
  onClearPeriod,
  onRequestClearAll,
  onOpenActivity,
  onBack,
}: {
  readonly status: ReadingHistoryPageProps['status'];
  readonly hasItems: boolean;
  readonly selecting: boolean;
  readonly busy: boolean;
  readonly onToggleSelecting: () => void;
  readonly onClearPeriod: (period: Exclude<ReadingHistoryClearPeriod, 'all'>) => void;
  readonly onRequestClearAll: () => void;
  readonly onOpenActivity: (() => void) | undefined;
  readonly onBack: () => void;
}) {
  const { t } = useLingui();
  const clearItems: readonly ActionMenuEntry[] = [
    {
      value: 'hour',
      label: t({ id: 'history.clear.hour', message: 'Clear last hour' }),
      icon: <Clock aria-hidden className="size-4" />,
    },
    {
      value: 'today',
      label: t({ id: 'history.clear.today', message: 'Clear today' }),
      icon: <Clock aria-hidden className="size-4" />,
    },
    {
      value: '7d',
      label: t({ id: 'history.clear.7d', message: 'Clear last 7 days' }),
      icon: <Clock aria-hidden className="size-4" />,
    },
    {
      value: '30d',
      label: t({ id: 'history.clear.30d', message: 'Clear last 30 days' }),
      icon: <Clock aria-hidden className="size-4" />,
    },
    { type: 'separator' },
    {
      value: 'all',
      label: t({ id: 'history.clear.all', message: 'Clear all history…' }),
      icon: <Trash2 aria-hidden className="size-4" />,
      destructive: true,
    },
  ];

  const actions =
    status !== 'ready' && onOpenActivity === undefined ? undefined : (
      <>
        {onOpenActivity === undefined ? null : (
          <Button type="button" variant="outline" size="sm" onClick={onOpenActivity}>
            <Activity aria-hidden />
            {t({ id: 'library.activity', message: 'Activity' })}
          </Button>
        )}
        {status === 'ready' && hasItems ? (
          <>
            <Button
              type="button"
              variant={selecting ? 'secondary' : 'outline'}
              size="sm"
              disabled={busy}
              onClick={onToggleSelecting}
            >
              <CheckSquare aria-hidden />
              {selecting
                ? t({ id: 'history.doneSelecting', message: 'Done' })
                : t({ id: 'history.select', message: 'Select' })}
            </Button>
            <ActionMenu
              items={clearItems}
              label={t({ id: 'history.clear.menuLabel', message: 'Clear reading history' })}
              description={t({
                id: 'history.clear.menuDescription',
                message:
                  'Remove reading history entries by time range. Your chapter progress and library stay untouched.',
              })}
              align="end"
              onAction={(value) => {
                if (value === 'all') {
                  onRequestClearAll();
                  return;
                }
                if (value === 'hour' || value === 'today' || value === '7d' || value === '30d') {
                  onClearPeriod(value);
                }
              }}
              trigger={
                <Button type="button" variant="outline" size="sm" disabled={busy}>
                  <Trash2 aria-hidden />
                  {t({ id: 'history.clear.trigger', message: 'Clear' })}
                </Button>
              }
            />
          </>
        ) : null}
      </>
    );

  return (
    <PageHeader
      title={t({ id: 'history.title', message: 'Reading history' })}
      description={t({
        id: 'history.description',
        message: "Chapters you've read on this device, newest first.",
      })}
      back={{ label: t({ id: 'history.back', message: 'Library' }), onClick: onBack }}
      {...(actions === undefined ? {} : { actions })}
    />
  );
}

function IncognitoCard({
  incognito,
  onIncognitoChange,
}: {
  readonly incognito: boolean;
  readonly onIncognitoChange: (enabled: boolean) => void;
}) {
  const { t } = useLingui();
  const label = t({ id: 'history.incognito.label', message: 'Incognito mode' });
  return (
    <Card>
      <CardContent className="py-4">
        <SettingRow
          label={
            <span className="inline-flex items-center gap-2">
              <EyeOff aria-hidden className="size-4 text-muted-foreground" />
              <span>{label}</span>
            </span>
          }
          status={
            incognito ? (
              <Badge as="span" size="meta">
                {t({ id: 'history.incognito.active', message: 'Active' })}
              </Badge>
            ) : undefined
          }
          description={
            incognito
              ? t({
                  id: 'history.incognito.activeDescription',
                  message:
                    "Paused for this session. Chapters you open won't update reading history or progress.",
                })
              : t({
                  id: 'history.incognito.description',
                  message:
                    'Pause recording reading history and chapter progress while you read in this session.',
                })
          }
        >
          <Switch
            checked={incognito}
            onCheckedChange={onIncognitoChange}
            aria-label={label}
            data-testid="history-incognito-switch"
          />
        </SettingRow>
      </CardContent>
    </Card>
  );
}

function HistorySearchField({
  query,
  onQueryChange,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
}) {
  const { t } = useLingui();
  const inputId = useId();
  return (
    <div className="relative flex items-center">
      <Search
        aria-hidden
        className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
      />
      <Input
        id={inputId}
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder={t({ id: 'history.searchPlaceholder', message: 'Filter by title…' })}
        aria-label={t({ id: 'history.searchAria', message: 'Filter reading history by title' })}
        className="pr-10 pl-9"
      />
      {query.length > 0 ? (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={t({ id: 'history.clearSearch', message: 'Clear filter' })}
          onClick={() => onQueryChange('')}
          className="absolute right-1"
        >
          <X aria-hidden className="size-4" />
        </Button>
      ) : null}
    </div>
  );
}

function HistoryCover({ item }: { readonly item: ReadingHistoryListItem }) {
  if (item.coverImageUrl !== undefined && item.providerId !== undefined) {
    return (
      <CachedCoverImage
        providerId={item.providerId}
        mangaId={item.mangaId}
        remoteUrl={item.coverImageUrl}
        alt={item.mangaTitle}
        decorative
        userProvided={item.customCover === true}
        className="h-14 w-10 shrink-0 rounded-control object-cover"
      />
    );
  }
  return <CoverInitial title={item.mangaTitle} className="h-14 w-10 shrink-0 rounded-control" />;
}

function HistoryEntryRow({
  item,
  providerLabels,
  timeZone,
  locale,
  selecting,
  selected,
  busy,
  onToggleSelected,
  onResumeChapter,
  onOpenManga,
  onDeleteEntry,
}: {
  readonly item: ReadingHistoryListItem;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly timeZone: string;
  readonly locale: string;
  readonly selecting: boolean;
  readonly selected: boolean;
  readonly busy: boolean;
  readonly onToggleSelected: (id: string) => void;
  readonly onResumeChapter: (item: ReadingHistoryListItem) => void;
  readonly onOpenManga: (item: ReadingHistoryListItem) => void;
  readonly onDeleteEntry: (rowIds: readonly string[]) => void;
}) {
  const { t, i18n } = useLingui();
  const chapterLabel = chapterLabelFor(item, i18n);
  const source = sourceName(item.providerId, providerLabels);
  const time = formatReadingHistoryTime(item.readAt, { timeZone, locale });
  const metaParts = [source, time].filter((part): part is string => part !== undefined);

  return (
    <ListRow
      as="li"
      tone="muted"
      padding="row"
      data-history-entry={item.id}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
        {selecting ? (
          <Checkbox
            checked={selected}
            disabled={busy}
            aria-label={t({
              id: 'history.row.selectAria',
              comment: 'Checkbox accessible name; manga title then chapter title.',
              message: `Select ${item.mangaTitle}, ${chapterLabel}`,
            })}
            onCheckedChange={() => onToggleSelected(item.id)}
          />
        ) : null}
        <HistoryCover item={item} />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onOpenManga(item)}
            className="block max-w-full truncate rounded-control text-left type-label text-foreground outline-none transition-colors hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {item.mangaTitle}
          </button>
          <p className="truncate type-meta text-muted-foreground">{chapterLabel}</p>
          <p className="type-meta tabular-nums text-muted-foreground">{metaParts.join(' · ')}</p>
        </div>
      </div>
      {selecting ? null : (
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            aria-label={t({
              id: 'history.row.resumeAria',
              comment: 'Resume button accessible name; chapter title then manga title.',
              message: `Resume ${chapterLabel} of ${item.mangaTitle}`,
            })}
            onClick={() => onResumeChapter(item)}
          >
            <BookOpen aria-hidden />
            {t({ id: 'history.row.resume', message: 'Resume' })}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            disabled={busy}
            data-delete-history={item.id}
            aria-label={t({
              id: 'history.row.deleteAria',
              comment: 'Remove history entry accessible name; chapter title then manga title.',
              message: `Remove ${chapterLabel} of ${item.mangaTitle} from history`,
            })}
            onClick={() => onDeleteEntry(item.rowIds)}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      )}
    </ListRow>
  );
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

function HistoryTimeline({
  groups,
  items,
  total,
  hasMore,
  isLoadingMore,
  selecting,
  selectedIdSet,
  selectedCount,
  allSelected,
  busy,
  providerLabels,
  resolvedZone,
  locale,
  onToggleSelectAll,
  onClearSelection,
  onDoneSelecting,
  onToggleItem,
  onResumeChapter,
  onOpenManga,
  onDeleteEntries,
  onLoadMore,
}: {
  readonly groups: readonly ReadingHistoryDayGroup[];
  readonly items: readonly ReadingHistoryListItem[];
  readonly total: number;
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly selecting: boolean;
  readonly selectedIdSet: ReadonlySet<string>;
  readonly selectedCount: number;
  readonly allSelected: boolean;
  readonly busy: boolean;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly resolvedZone: string;
  readonly locale: string;
  readonly onToggleSelectAll: () => void;
  readonly onClearSelection: () => void;
  readonly onDoneSelecting: () => void;
  readonly onToggleItem: (id: string) => void;
  readonly onResumeChapter: (item: ReadingHistoryListItem) => void;
  readonly onOpenManga: (item: ReadingHistoryListItem) => void;
  readonly onDeleteEntries: (rowIds: readonly string[]) => void | Promise<void>;
  readonly onLoadMore: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  return (
    <>
      {selecting ? (
        <SelectionHeaderRow
          loadedCount={items.length}
          selectedCount={selectedCount}
          allSelected={allSelected}
          busy={busy}
          onToggleSelectAll={onToggleSelectAll}
          onClearSelection={onClearSelection}
          onDone={onDoneSelecting}
        />
      ) : null}

      <div className="flex flex-col gap-6">
        {groups.map((group) => {
          const heading = dayGroupHeading(group, i18n);
          return (
            <section key={group.key} aria-label={heading} className="flex flex-col gap-2">
              <h2 className="type-heading">{heading}</h2>
              <ul className="flex flex-col gap-2">
                {group.items.map((item) => (
                  <HistoryEntryRow
                    key={item.id}
                    item={item}
                    providerLabels={providerLabels}
                    timeZone={resolvedZone}
                    locale={locale}
                    selecting={selecting}
                    selected={selectedIdSet.has(item.id)}
                    busy={busy}
                    onToggleSelected={onToggleItem}
                    onResumeChapter={onResumeChapter}
                    onOpenManga={onOpenManga}
                    onDeleteEntry={(rowIds) => void onDeleteEntries(rowIds)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      {hasMore && onLoadMore !== undefined ? (
        <div className="flex items-center justify-between gap-3">
          <p className="type-meta tabular-nums text-muted-foreground">
            {t({
              id: 'history.showingCount',
              comment: 'Loaded count out of total reading history entries.',
              message: `Showing ${items.length} of ${total}`,
            })}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoadingMore || busy}
            onClick={onLoadMore}
          >
            {isLoadingMore
              ? t({ id: 'history.loadingMore', message: 'Loading…' })
              : t({ id: 'history.loadMore', message: 'Load more' })}
          </Button>
        </div>
      ) : null}
    </>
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

function HistoryBody({
  status,
  items,
  total,
  hasMore,
  isLoadingMore,
  hasFilter,
  groups,
  selecting,
  selectedIdSet,
  selectedCount,
  allSelected,
  busy,
  providerLabels,
  resolvedZone,
  locale,
  onRetry,
  onClearFilter,
  onToggleSelectAll,
  onClearSelection,
  onDoneSelecting,
  onToggleItem,
  onResumeChapter,
  onOpenManga,
  onDeleteEntries,
  onLoadMore,
}: {
  readonly status: ReadingHistoryPageProps['status'];
  readonly items: readonly ReadingHistoryListItem[];
  readonly total: number;
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly hasFilter: boolean;
  readonly groups: readonly ReadingHistoryDayGroup[];
  readonly selecting: boolean;
  readonly selectedIdSet: ReadonlySet<string>;
  readonly selectedCount: number;
  readonly allSelected: boolean;
  readonly busy: boolean;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly resolvedZone: string;
  readonly locale: string;
  readonly onRetry: (() => void) | undefined;
  readonly onClearFilter: () => void;
  readonly onToggleSelectAll: () => void;
  readonly onClearSelection: () => void;
  readonly onDoneSelecting: () => void;
  readonly onToggleItem: (id: string) => void;
  readonly onResumeChapter: (item: ReadingHistoryListItem) => void;
  readonly onOpenManga: (item: ReadingHistoryListItem) => void;
  readonly onDeleteEntries: (rowIds: readonly string[]) => void | Promise<void>;
  readonly onLoadMore: (() => void) | undefined;
}) {
  const { t } = useLingui();
  if (status === 'loading') return <LoadingState type="sections" count={3} />;
  if (status === 'error') {
    return (
      <ErrorState
        title={t({
          id: 'history.loadErrorTitle',
          message: 'Could not load reading history',
        })}
        message={t({
          id: 'history.loadErrorMessage',
          message: 'Local reading history failed to load. Try again in a moment.',
        })}
        {...(onRetry === undefined ? {} : { onRetry })}
      />
    );
  }
  if (items.length === 0) {
    return <HistoryEmptyView hasFilter={hasFilter} onClearFilter={onClearFilter} />;
  }
  return (
    <HistoryTimeline
      groups={groups}
      items={items}
      total={total}
      hasMore={hasMore}
      isLoadingMore={isLoadingMore}
      selecting={selecting}
      selectedIdSet={selectedIdSet}
      selectedCount={selectedCount}
      allSelected={allSelected}
      busy={busy}
      providerLabels={providerLabels}
      resolvedZone={resolvedZone}
      locale={locale}
      onToggleSelectAll={onToggleSelectAll}
      onClearSelection={onClearSelection}
      onDoneSelecting={onDoneSelecting}
      onToggleItem={onToggleItem}
      onResumeChapter={onResumeChapter}
      onOpenManga={onOpenManga}
      onDeleteEntries={onDeleteEntries}
      onLoadMore={onLoadMore}
    />
  );
}

function resolveSearchInputValue(
  query: string,
  state: Pick<HistorySelectionState, 'searchPrevProp' | 'searchDraft'>,
): string {
  if (query === state.searchPrevProp || query.trim() === state.searchDraft.trim()) {
    return state.searchDraft;
  }
  return query;
}

export function ReadingHistoryPage(props: ReadingHistoryPageProps) {
  return (
    <LocaleScope>
      <LocalizedReadingHistoryPage {...props} />
    </LocaleScope>
  );
}

function LocalizedReadingHistoryPage(props: ReadingHistoryPageProps) {
  const { t } = useLingui();
  const [selection, dispatch] = useStateReducer(historySelectionReducer, INITIAL_SELECTION_STATE);
  const resolvedZone = resolveReadingRecapTimeZone(props.timeZone);
  const locale = activeLocale();
  const hasFilter = props.query.trim().length > 0;
  const searchInputValue = resolveSearchInputValue(props.query, selection);
  const handleSearchInputChange = (next: string) => {
    dispatch({ type: 'set_search_draft', value: next, propQuery: props.query });
    props.onQueryChange(next);
  };
  const visibleIds = new Set(props.items.map((item) => item.id));
  const activeSelectedIds = selection.selectedIds.filter((id) => visibleIds.has(id));
  const selectedIdSet = new Set(activeSelectedIds);
  const selectedCount = activeSelectedIds.length;
  const allSelected = props.items.length > 0 && selectedCount === props.items.length;
  const selecting = selection.selecting && props.items.length > 0;
  const busy = props.busy === true;
  const groups = groupReadingHistoryByDay(props.items, {
    ...(props.now === undefined ? {} : { now: props.now }),
    timeZone: resolvedZone,
    locale,
  });

  const handleDeleteSelected = () => {
    const rowIds = props.items
      .filter((item) => selectedIdSet.has(item.id))
      .flatMap((item) => item.rowIds);
    if (rowIds.length === 0) return;
    void Promise.resolve(props.onDeleteEntries(rowIds)).then(() => {
      dispatch({ type: 'exit_selecting' });
    });
  };

  const handleConfirmClearAll = () => {
    void Promise.resolve(props.onClearPeriod('all')).then(() => {
      dispatch({ type: 'set_clear_all_open', open: false });
      dispatch({ type: 'exit_selecting' });
    });
  };

  const title = t({ id: 'history.title', message: 'Reading history' });

  return (
    <PageContainer variant="read">
      <section
        aria-label={title}
        className={selecting ? 'flex flex-col gap-6 pb-24 scroll-pb-24' : 'flex flex-col gap-6'}
      >
        <HistoryHeader
          status={props.status}
          hasItems={props.items.length > 0}
          selecting={selecting}
          busy={busy}
          onToggleSelecting={() => dispatch({ type: 'toggle_selecting' })}
          onClearPeriod={(period) => {
            dispatch({ type: 'exit_selecting' });
            void props.onClearPeriod(period);
          }}
          onRequestClearAll={() => dispatch({ type: 'set_clear_all_open', open: true })}
          onOpenActivity={props.onOpenActivity}
          onBack={props.onBack}
        />

        <IncognitoCard incognito={props.incognito} onIncognitoChange={props.onIncognitoChange} />

        {props.status === 'ready' && (props.items.length > 0 || hasFilter) ? (
          <HistorySearchField query={searchInputValue} onQueryChange={handleSearchInputChange} />
        ) : null}

        <HistoryBody
          status={props.status}
          items={props.items}
          total={props.total}
          hasMore={props.hasMore === true}
          isLoadingMore={props.isLoadingMore === true}
          hasFilter={hasFilter}
          groups={groups}
          selecting={selecting}
          selectedIdSet={selectedIdSet}
          selectedCount={selectedCount}
          allSelected={allSelected}
          busy={busy}
          providerLabels={props.providerLabels}
          resolvedZone={resolvedZone}
          locale={locale}
          onRetry={props.onRetry}
          onClearFilter={() => handleSearchInputChange('')}
          onToggleSelectAll={() => {
            if (allSelected) dispatch({ type: 'clear_selection' });
            else dispatch({ type: 'select_all', ids: props.items.map((item) => item.id) });
          }}
          onClearSelection={() => dispatch({ type: 'clear_selection' })}
          onDoneSelecting={() => dispatch({ type: 'exit_selecting' })}
          onToggleItem={(id) => dispatch({ type: 'toggle_item', id })}
          onResumeChapter={props.onResumeChapter}
          onOpenManga={props.onOpenManga}
          onDeleteEntries={props.onDeleteEntries}
          onLoadMore={props.onLoadMore}
        />
      </section>

      <ActionBar
        label={t({ id: 'history.selectionActions', message: 'Selected history actions' })}
        open={selecting}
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
          <ActionBarButton disabled={selectedCount === 0 || busy} onClick={handleDeleteSelected}>
            <Trash2 aria-hidden className="size-4" />
            {t({ id: 'history.deleteSelected', message: 'Delete selected' })}
          </ActionBarButton>
        </ActionBarGroup>
      </ActionBar>

      <ConfirmDestructiveDialog
        open={selection.clearAllOpen}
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
        onOpenChange={(open) => dispatch({ type: 'set_clear_all_open', open })}
        onConfirm={handleConfirmClearAll}
      />
    </PageContainer>
  );
}
