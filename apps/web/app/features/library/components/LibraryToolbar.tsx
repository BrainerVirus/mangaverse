import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { compareCategories } from '@/i18n/formatters';
import { LocaleScope } from '@/i18n/LocaleScope';
import type {
  LibraryCategory,
  LibraryFilter,
  LibrarySavedView,
  LibrarySort,
  LibrarySortDirection,
  LibrarySortKey,
  LibraryViewId,
  LibraryViewState,
  ProviderId,
} from '@app/shared';
import {
  humanizeProviderId,
  libraryShelfPredicateToLegacyFilter,
  providerDisplayName,
} from '@app/shared';

import {
  Badge,
  Button,
  Chip,
  ChipGroup,
  GlassSurface,
  Input,
  Label,
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SegmentedControl,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useStateReducer,
} from '@app/design-system';
import { SheetContent, Select } from '@/components/LocalizedChrome';
import {
  ArrowUpDown,
  BookmarkPlus,
  Grid3x3,
  List,
  Pin,
  Rows3,
  Search,
  SlidersHorizontal,
  Tags,
  X,
} from 'lucide-react';
import type { LibraryLayoutMode } from '@app/shared';
import {
  DEFAULT_LIBRARY_VIEW_STATE,
  cloneLibraryFilter,
  hasLibraryFilters,
  libraryFiltersEqual,
} from '../view-state.js';
import type { LibraryOrganizationAction } from '../types.js';
import { LIBRARY_STATUS_ENTRIES } from '../status-labels.js';
import { CategoryManagerDialog } from './CategoryManagerDialog.js';
import { ManageSavedViewsDialog, SaveViewDialog, SavedViewChips } from './SavedViews.js';

export interface LibraryToolbarProps {
  viewState: LibraryViewState;
  categories: readonly LibraryCategory[];
  providers: readonly ProviderId[];
  onViewStateChange: (next: LibraryViewState) => void;
  onFilterChange: (filter: LibraryFilter) => void;
  onOrganize?: (action: LibraryOrganizationAction) => Promise<void>;
  /** Registered provider names keyed by provider id; an unregistered id reads humanized. */
  providerLabels?: Readonly<Record<string, string>>;
  /** Saved local-only library shelves shown as chips in the category row. */
  savedViews?: readonly LibrarySavedView[];
  /** The active live shelf; absent means only manual filters narrow the view. */
  activeShelfId?: LibraryViewId | undefined;
  onSelectShelf?: (view: LibrarySavedView) => void;
  onClearShelf?: () => void;
  /** Saves the current filter predicate under a user-chosen name. */
  onCreateSavedView?: (input: {
    readonly name: string;
    readonly filter: LibraryFilter;
  }) => Promise<void>;
  onRenameSavedView?: (id: LibraryViewId, name: string) => Promise<void>;
  onDeleteSavedView?: (id: LibraryViewId) => Promise<void>;
}

const layoutOptions: { mode: LibraryLayoutMode; label: MessageDescriptor; icon: typeof Grid3x3 }[] =
  [
    { mode: 'grid', label: msg({ id: 'library.layout.grid', message: 'Grid' }), icon: Grid3x3 },
    { mode: 'list', label: msg({ id: 'library.layout.list', message: 'List' }), icon: List },
    {
      mode: 'compact',
      label: msg({ id: 'library.layout.compact', message: 'Compact' }),
      icon: Rows3,
    },
  ];

const SORT_OPTIONS: {
  value: string;
  label: MessageDescriptor;
  key: LibrarySortKey;
  direction: LibrarySortDirection;
}[] = [
  {
    value: 'date_added:desc',
    label: msg({ id: 'library.sort.dateAddedNewest', message: 'Date added · newest' }),
    key: 'date_added',
    direction: 'desc',
  },
  {
    value: 'date_added:asc',
    label: msg({ id: 'library.sort.dateAddedOldest', message: 'Date added · oldest' }),
    key: 'date_added',
    direction: 'asc',
  },
  {
    value: 'title:asc',
    label: msg({ id: 'library.sort.titleAsc', message: 'Title · A–Z' }),
    key: 'title',
    direction: 'asc',
  },
  {
    value: 'title:desc',
    label: msg({ id: 'library.sort.titleDesc', message: 'Title · Z–A' }),
    key: 'title',
    direction: 'desc',
  },
  {
    value: 'last_updated:desc',
    label: msg({ id: 'library.sort.updatedNewest', message: 'Last updated · newest' }),
    key: 'last_updated',
    direction: 'desc',
  },
  {
    value: 'last_updated:asc',
    label: msg({ id: 'library.sort.updatedOldest', message: 'Last updated · oldest' }),
    key: 'last_updated',
    direction: 'asc',
  },
  {
    value: 'last_read:desc',
    label: msg({ id: 'library.sort.lastRead', message: 'Last read · recent' }),
    key: 'last_read',
    direction: 'desc',
  },
  {
    value: 'unread:desc',
    label: msg({ id: 'library.sort.unread', message: 'Unread · most' }),
    key: 'unread',
    direction: 'desc',
  },
  {
    value: 'progress:desc',
    label: msg({ id: 'library.sort.progress', message: 'Progress · furthest' }),
    key: 'progress',
    direction: 'desc',
  },
  {
    value: 'provider:asc',
    label: msg({ id: 'library.sort.provider', message: 'Provider · A–Z' }),
    key: 'provider',
    direction: 'asc',
  },
];

/** Select sentinel for "no filter"; provider ids and statuses never use it. */
const ALL_OPTION = '__all__';
const EMPTY_SAVED_VIEWS: readonly LibrarySavedView[] = [];

function sortValue(sort: LibrarySort): string {
  const match = SORT_OPTIONS.find(
    (option) => option.key === sort.key && option.direction === sort.direction,
  );
  return match?.value ?? 'date_added:desc';
}

/** Partial that also accepts explicit `undefined`, which means "clear this filter". */
type LibraryFilterPatch = {
  [K in keyof LibraryFilter]?: LibraryFilter[K] | undefined;
};

interface OverlayState {
  filtersOpen: boolean;
  categoryManagerOpen: boolean;
  saveViewOpen: boolean;
  manageViewsOpen: boolean;
}

const overlayReducer = (state: OverlayState, patch: Partial<OverlayState>): OverlayState => ({
  ...state,
  ...patch,
});

/** Filters the sheet owns; the query, category and sort are already visible in the row. */
function countActiveFilters(viewState: LibraryViewState): number {
  const { filter } = viewState;
  return [
    (filter.statuses?.length ?? 0) > 0,
    (filter.providerIds?.length ?? 0) > 0,
    filter.favoritesOnly === true,
  ].filter(Boolean).length;
}

/** Empty selections are removed so the query key and the "clear" state stay identical. */
function mergeFilter(filter: LibraryFilter, patch: LibraryFilterPatch): LibraryFilter {
  const merged = { ...filter, ...patch };
  return {
    ...(merged.query !== undefined && merged.query.trim().length > 0
      ? { query: merged.query }
      : {}),
    ...(merged.categoryIds !== undefined && merged.categoryIds.length > 0
      ? { categoryIds: merged.categoryIds }
      : {}),
    ...(merged.statuses !== undefined && merged.statuses.length > 0
      ? { statuses: merged.statuses }
      : {}),
    ...(merged.favoritesOnly === true ? { favoritesOnly: true } : {}),
    ...(merged.providerIds !== undefined && merged.providerIds.length > 0
      ? { providerIds: merged.providerIds }
      : {}),
  };
}

interface CategoryTabsProps {
  categories: readonly LibraryCategory[];
  activeCategoryId: LibraryCategory['id'] | undefined;
  onSelect: (categoryId: LibraryCategory['id'] | undefined) => void;
  onManage?: (() => void) | undefined;
}

function CategoryTabs({ categories, activeCategoryId, onSelect, onManage }: CategoryTabsProps) {
  const { t } = useLingui();
  const ordered = [...categories].sort(compareCategories);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <ChipGroup
        label={t({ id: 'library.categories', message: 'Categories' })}
        layout="scroll"
        selection="single"
        className="min-w-0 flex-1"
        value={activeCategoryId ?? null}
        all={{ label: t({ id: 'library.allTitles', message: 'All titles' }) }}
        onValueChange={(value) =>
          onSelect(value === null ? undefined : (value as LibraryCategory['id']))
        }
      >
        {ordered.map((category) => (
          <Chip key={category.id} value={category.id}>
            {category.pinned === true ? <Pin aria-hidden className="size-3 fill-current" /> : null}
            {category.name}
          </Chip>
        ))}
      </ChipGroup>
      {onManage !== undefined ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={t({ id: 'library.manageCategories', message: 'Manage categories' })}
          onClick={onManage}
        >
          <Tags aria-hidden className="size-4" />
          {t({ id: 'library.categories', message: 'Categories' })}
        </Button>
      ) : null}
    </div>
  );
}

interface LibraryFilterRowsProps {
  readonly categories: readonly LibraryCategory[];
  readonly filter: LibraryFilter;
  readonly savedViews: readonly LibrarySavedView[];
  readonly activeShelfId: LibraryViewId | undefined;
  readonly changeFilter: (patch: LibraryFilterPatch) => void;
  readonly onFilterChange: (filter: LibraryFilter) => void;
  readonly onSelectShelf: ((view: LibrarySavedView) => void) | undefined;
  readonly onClearShelf: (() => void) | undefined;
  readonly onRenameSavedView: ((id: LibraryViewId, name: string) => Promise<void>) | undefined;
  readonly onDeleteSavedView: ((id: LibraryViewId) => Promise<void>) | undefined;
  readonly onManageCategories: (() => void) | undefined;
  readonly onOpenManageViews: () => void;
}

function LibraryFilterRows({
  categories,
  filter,
  savedViews,
  activeShelfId,
  changeFilter,
  onFilterChange,
  onSelectShelf,
  onClearShelf,
  onRenameSavedView,
  onDeleteSavedView,
  onManageCategories,
  onOpenManageViews,
}: LibraryFilterRowsProps) {
  if (categories.length === 0 && savedViews.length === 0) return null;
  const activeSavedViewId =
    activeShelfId ??
    savedViews.find((view) => {
      const legacy = libraryShelfPredicateToLegacyFilter(view.predicate);
      return legacy !== undefined && libraryFiltersEqual(legacy, filter);
    })?.id;
  const selectShelf =
    onSelectShelf ??
    ((view: LibrarySavedView) => {
      const legacy = libraryShelfPredicateToLegacyFilter(view.predicate);
      if (legacy !== undefined) onFilterChange(cloneLibraryFilter(legacy));
    });
  const manageSavedViews =
    onRenameSavedView !== undefined && onDeleteSavedView !== undefined
      ? onOpenManageViews
      : undefined;
  return (
    <div className="flex flex-col gap-2">
      {categories.length > 0 ? (
        <CategoryTabs
          categories={categories}
          activeCategoryId={filter.categoryIds?.[0]}
          onSelect={(categoryId) =>
            changeFilter({ categoryIds: categoryId === undefined ? undefined : [categoryId] })
          }
          onManage={onManageCategories}
        />
      ) : null}
      {savedViews.length > 0 ? (
        <SavedViewChips
          views={savedViews}
          activeId={activeSavedViewId}
          onSelect={selectShelf}
          onManage={manageSavedViews}
          {...(activeShelfId !== undefined && onClearShelf !== undefined
            ? { onClear: onClearShelf }
            : {})}
        />
      ) : null}
    </div>
  );
}

interface SaveViewButtonProps {
  readonly filtersActive: boolean;
  readonly onCreateSavedView:
    | ((input: { readonly name: string; readonly filter: LibraryFilter }) => Promise<void>)
    | undefined;
  readonly onOpen: () => void;
}

function SaveViewButton({ filtersActive, onCreateSavedView, onOpen }: SaveViewButtonProps) {
  const { t } = useLingui();
  if (onCreateSavedView === undefined) return null;
  return (
    <Button type="button" variant="outline" disabled={!filtersActive} onClick={onOpen}>
      <BookmarkPlus aria-hidden className="size-4" />
      {t({ id: 'library.savedViews.save', message: 'Save view' })}
    </Button>
  );
}

interface SavedViewDialogsProps {
  readonly filter: LibraryFilter;
  readonly savedViews: readonly LibrarySavedView[];
  readonly saveViewOpen: boolean;
  readonly manageViewsOpen: boolean;
  readonly onSaveViewOpenChange: (open: boolean) => void;
  readonly onManageViewsOpenChange: (open: boolean) => void;
  readonly onCreateSavedView:
    | ((input: { readonly name: string; readonly filter: LibraryFilter }) => Promise<void>)
    | undefined;
  readonly onRenameSavedView: ((id: LibraryViewId, name: string) => Promise<void>) | undefined;
  readonly onDeleteSavedView: ((id: LibraryViewId) => Promise<void>) | undefined;
}

function SavedViewDialogs({
  filter,
  savedViews,
  saveViewOpen,
  manageViewsOpen,
  onSaveViewOpenChange,
  onManageViewsOpenChange,
  onCreateSavedView,
  onRenameSavedView,
  onDeleteSavedView,
}: SavedViewDialogsProps) {
  return (
    <>
      {onCreateSavedView !== undefined ? (
        <SaveViewDialog
          open={saveViewOpen}
          onOpenChange={onSaveViewOpenChange}
          onSave={(name) => onCreateSavedView({ name, filter })}
        />
      ) : null}
      {onRenameSavedView !== undefined && onDeleteSavedView !== undefined ? (
        <ManageSavedViewsDialog
          open={manageViewsOpen}
          views={savedViews}
          onOpenChange={onManageViewsOpenChange}
          onRename={onRenameSavedView}
          onDelete={onDeleteSavedView}
        />
      ) : null}
    </>
  );
}

interface FiltersSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  viewState: LibraryViewState;
  providers: readonly ProviderId[];
  providerLabels: Readonly<Record<string, string>> | undefined;
  onViewStateChange: (next: LibraryViewState) => void;
  changeFilter: (patch: LibraryFilterPatch) => void;
  /** Offered only while no category exists, when the row has no Categories button. */
  onManageCategories?: (() => void) | undefined;
  readonly shelfActive: boolean;
  readonly onClearShelf?: (() => void) | undefined;
}

function FiltersSheet({
  open,
  onOpenChange,
  viewState,
  providers,
  providerLabels,
  onViewStateChange,
  changeFilter,
  onManageCategories,
  shelfActive,
  onClearShelf,
}: FiltersSheetProps) {
  const { t, i18n } = useLingui();
  const activeStatus = viewState.filter.statuses?.[0];
  const activeProvider = viewState.filter.providerIds?.[0];
  const canClearAll =
    countActiveFilters(viewState) > 0 ||
    hasLibraryFilters(viewState.filter) ||
    (shelfActive && onClearShelf !== undefined);

  // One state change: a filter call followed by a sort call would overwrite each other.
  function clearAll(): void {
    onViewStateChange({ ...viewState, sort: DEFAULT_LIBRARY_VIEW_STATE.sort, filter: {} });
    onClearShelf?.();
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>{t({ id: 'library.filters', message: 'Filters' })}</SheetTitle>
          <SheetDescription>
            {t({
              id: 'library.filtersDescription',
              message: 'Narrow and order the titles in your library.',
            })}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <span className="type-label">
              {t({ id: 'library.statusLabel', message: 'Status' })}
            </span>
            <ChipGroup
              label={t({ id: 'library.filterByStatus', message: 'Filter by status' })}
              selection="single"
              value={activeStatus ?? null}
              all={{ label: t({ id: 'library.allStatuses', message: 'All statuses' }) }}
              onValueChange={(value) => {
                const status = LIBRARY_STATUS_ENTRIES.find((option) => option.value === value);
                changeFilter({ statuses: status === undefined ? undefined : [status.value] });
              }}
            >
              {LIBRARY_STATUS_ENTRIES.map((option) => (
                <Chip key={option.value} value={option.value}>
                  {i18n._(option.label)}
                </Chip>
              ))}
            </ChipGroup>
          </div>

          {providers.length > 0 ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="library-filter-provider">
                {t({ id: 'library.provider', message: 'Provider' })}
              </Label>
              <Select
                value={activeProvider ?? ALL_OPTION}
                onValueChange={(value) =>
                  changeFilter({
                    providerIds: value === ALL_OPTION ? undefined : [value as ProviderId],
                  })
                }
              >
                <SelectTrigger
                  id="library-filter-provider"
                  className="w-full"
                  aria-label={t({ id: 'library.filterByProvider', message: 'Filter by provider' })}
                >
                  <SelectValue
                    placeholder={t({ id: 'discover.allProviders', message: 'All providers' })}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_OPTION}>
                    {t({ id: 'discover.allProviders', message: 'All providers' })}
                  </SelectItem>
                  {providers.map((providerId) => (
                    <SelectItem key={providerId} value={providerId}>
                      {providerDisplayName(providerId, providerLabels) ??
                        humanizeProviderId(providerId)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <Button
            type="button"
            size="sm"
            variant={viewState.filter.favoritesOnly === true ? 'default' : 'outline'}
            aria-pressed={viewState.filter.favoritesOnly === true}
            className="self-start"
            onClick={() =>
              changeFilter({
                favoritesOnly: viewState.filter.favoritesOnly === true ? undefined : true,
              })
            }
          >
            {t({ id: 'library.favorites', message: 'Favorites' })}
          </Button>
        </div>

        {onManageCategories !== undefined ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="self-start"
            aria-label={t({ id: 'library.manageCategories', message: 'Manage categories' })}
            onClick={onManageCategories}
          >
            <Tags aria-hidden className="size-4" />
            {t({ id: 'library.categories', message: 'Categories' })}
          </Button>
        ) : null}

        {canClearAll ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mt-auto self-start"
            onClick={clearAll}
          >
            <X aria-hidden className="size-4" />
            {t({ id: 'library.clearFilters', message: 'Clear filters' })}
          </Button>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export function LibraryToolbar(props: LibraryToolbarProps) {
  return (
    <LocaleScope>
      <LocalizedLibraryToolbar {...props} />
    </LocaleScope>
  );
}

function LocalizedLibraryToolbar({
  viewState,
  categories,
  providers,
  onViewStateChange,
  onFilterChange,
  onOrganize,
  providerLabels,
  savedViews = EMPTY_SAVED_VIEWS,
  activeShelfId,
  onSelectShelf,
  onClearShelf,
  onCreateSavedView,
  onRenameSavedView,
  onDeleteSavedView,
}: LibraryToolbarProps) {
  const { t, i18n } = useLingui();
  const [{ filtersOpen, categoryManagerOpen, saveViewOpen, manageViewsOpen }, setOverlay] =
    useStateReducer(overlayReducer, {
      filtersOpen: false,
      categoryManagerOpen: false,
      saveViewOpen: false,
      manageViewsOpen: false,
    });
  const activeFilterCount = countActiveFilters(viewState);
  const filtersActive = hasLibraryFilters(viewState.filter);
  const changeFilter = (patch: LibraryFilterPatch): void =>
    onFilterChange(mergeFilter(viewState.filter, patch));
  const manageCategories =
    onOrganize === undefined ? undefined : () => setOverlay({ categoryManagerOpen: true });

  return (
    <>
      <LibraryFilterRows
        categories={categories}
        filter={viewState.filter}
        savedViews={savedViews}
        activeShelfId={activeShelfId}
        changeFilter={changeFilter}
        onFilterChange={onFilterChange}
        onSelectShelf={onSelectShelf}
        onClearShelf={onClearShelf}
        onRenameSavedView={onRenameSavedView}
        onDeleteSavedView={onDeleteSavedView}
        onManageCategories={manageCategories}
        onOpenManageViews={() => setOverlay({ manageViewsOpen: true })}
      />

      <GlassSurface
        level="regular"
        data-testid="library-toolbar"
        className="sticky top-0 z-10 max-sm:relative"
      >
        <div className="flex flex-wrap items-center gap-2 p-2">
          <div className="relative w-full sm:w-auto sm:min-w-0 sm:flex-1">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              shape="pill"
              type="search"
              placeholder={t({ id: 'library.searchPlaceholder', message: 'Search library…' })}
              aria-label={t({ id: 'library.searchLabel', message: 'Search library' })}
              value={viewState.filter.query ?? ''}
              onChange={(event) => changeFilter({ query: event.target.value })}
              className="pl-9"
            />
          </div>
          <Button type="button" variant="outline" onClick={() => setOverlay({ filtersOpen: true })}>
            <SlidersHorizontal aria-hidden className="size-4" />
            {t({ id: 'library.filters', message: 'Filters' })}
            {activeFilterCount > 0 ? (
              <>
                {' '}
                <Badge
                  as="span"
                  size="meta"
                  aria-label={t({
                    id: 'library.activeFilters',
                    comment: 'Accessible name of the active filter count badge.',
                    message: `${activeFilterCount} active`,
                  })}
                >
                  {activeFilterCount}
                </Badge>
              </>
            ) : null}
          </Button>
          <SaveViewButton
            filtersActive={filtersActive}
            onCreateSavedView={onCreateSavedView}
            onOpen={() => setOverlay({ saveViewOpen: true })}
          />
          <SegmentedControl
            label={t({ id: 'library.layoutLabel', message: 'Library layout' })}
            value={viewState.layout}
            options={layoutOptions.map(({ mode, label, icon: Icon }) => ({
              value: mode,
              label: i18n._(label),
              icon: <Icon aria-hidden />,
            }))}
            onChange={(layout) => onViewStateChange({ ...viewState, layout })}
          />
          <Menu>
            <MenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                aria-label={t({ id: 'library.sortLabel', message: 'Sort library' })}
              >
                <ArrowUpDown aria-hidden className="size-4" />
                {t({ id: 'library.sort', message: 'Sort' })}
              </Button>
            </MenuTrigger>
            <MenuContent>
              <MenuRadioGroup
                name={t({ id: 'library.sortLabel', message: 'Sort library' })}
                value={sortValue(viewState.sort)}
                onValueChange={(value) => {
                  const option = SORT_OPTIONS.find((candidate) => candidate.value === value);
                  if (option === undefined) return;
                  onViewStateChange({
                    ...viewState,
                    sort: { key: option.key, direction: option.direction },
                  });
                }}
              >
                <MenuLabel>{t({ id: 'library.sortLabel', message: 'Sort library' })}</MenuLabel>
                {SORT_OPTIONS.map((option) => (
                  <MenuRadioItem key={option.value} value={option.value} closeOnSelect>
                    {i18n._(option.label)}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        </div>
      </GlassSurface>

      <FiltersSheet
        open={filtersOpen}
        onOpenChange={(open) => setOverlay({ filtersOpen: open })}
        viewState={viewState}
        providers={providers}
        providerLabels={providerLabels}
        onViewStateChange={onViewStateChange}
        changeFilter={changeFilter}
        shelfActive={activeShelfId !== undefined}
        onClearShelf={onClearShelf}
        onManageCategories={
          categories.length === 0 && manageCategories !== undefined
            ? () => setOverlay({ filtersOpen: false, categoryManagerOpen: true })
            : undefined
        }
      />

      {onOrganize !== undefined ? (
        <CategoryManagerDialog
          open={categoryManagerOpen}
          categories={categories}
          onOpenChange={(open) => setOverlay({ categoryManagerOpen: open })}
          onOrganize={onOrganize}
        />
      ) : null}

      <SavedViewDialogs
        filter={viewState.filter}
        savedViews={savedViews}
        saveViewOpen={saveViewOpen}
        manageViewsOpen={manageViewsOpen}
        onSaveViewOpenChange={(open) => setOverlay({ saveViewOpen: open })}
        onManageViewsOpenChange={(open) => setOverlay({ manageViewsOpen: open })}
        onCreateSavedView={onCreateSavedView}
        onRenameSavedView={onRenameSavedView}
        onDeleteSavedView={onDeleteSavedView}
      />
    </>
  );
}
