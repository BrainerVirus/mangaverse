import { compareCategories } from '@/i18n/formatters';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useId, useState } from 'react';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  ActionBar,
  ActionBarButton,
  ActionBarCount,
  ActionBarGroup,
  ActionMenu,
  Button,
  Checkbox,
  type CheckedState,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import {
  ArrowRightLeft,
  CheckSquare,
  Heart,
  HeartOff,
  ListChecks,
  MoreHorizontal,
  Tags,
} from 'lucide-react';
import type { CategoryId, LibraryCategory, LibraryEntryId } from '@app/shared';

import type { LibraryOrganizationAction } from '../types.js';
import { LIBRARY_STATUS_ENTRIES } from '../status-labels.js';

export interface BulkEditBarProps {
  readonly selectionMode: boolean;
  readonly selectedEntryIds: readonly LibraryEntryId[];
  readonly visibleCount: number;
  /** Matching titles already on screen; "select all" applies to these, not the whole match. */
  readonly loadedCount: number;
  readonly allVisibleSelected: boolean;
  readonly categories: readonly LibraryCategory[];
  onToggleSelectionMode: () => void;
  onSelectAllLoaded: () => void;
  onClearSelection: () => void;
  onOrganize: (action: LibraryOrganizationAction) => Promise<void>;
  onMigrateSelected?: () => void;
}

/** The resting entry to bulk mode; the page header carries it while titles are loaded. */
export function SelectTitlesButton({
  onClick,
  disabled,
}: {
  readonly onClick?: () => void;
  readonly disabled: boolean;
}) {
  return (
    <LocaleScope>
      <LocalizedSelectTitlesButton
        disabled={disabled}
        {...(onClick === undefined ? {} : { onClick })}
      />
    </LocaleScope>
  );
}

function LocalizedSelectTitlesButton({
  onClick,
  disabled,
}: {
  readonly onClick?: () => void;
  readonly disabled: boolean;
}) {
  const { t } = useLingui();
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick} disabled={disabled}>
      <CheckSquare aria-hidden className="size-4" />
      {t({ id: 'library.selectTitles', message: 'Select titles' })}
    </Button>
  );
}

/**
 * Selection mode (proposal §3.5): a compact header row above the grid ("Select all loaded"
 * plus "Done") and the floating ActionBar above the bottom navigation. Migration lives in
 * the bar's More menu, out of the old Advanced disclosure.
 */
export function BulkEditBar(props: BulkEditBarProps) {
  return (
    <LocaleScope>
      <LocalizedBulkEditBar {...props} />
    </LocaleScope>
  );
}

function LocalizedBulkEditBar({
  selectionMode,
  selectedEntryIds,
  visibleCount,
  loadedCount,
  allVisibleSelected,
  categories,
  onToggleSelectionMode,
  onSelectAllLoaded,
  onClearSelection,
  onOrganize,
  onMigrateSelected,
}: BulkEditBarProps) {
  const { t, i18n } = useLingui();
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const selectAllId = useId();

  const selectedCount = selectedEntryIds.length;
  // A partial selection reads as mixed; pressing it still runs the page's select-all toggle.
  const selectAllState: CheckedState = allVisibleSelected
    ? true
    : selectedCount > 0
      ? 'indeterminate'
      : false;

  /**
   * A bulk edit is a user's save: the library's mutation reports a failure with
   * its toast, so a rejection only resolves `false` and shows nothing here.
   */
  function run(action: LibraryOrganizationAction): Promise<boolean> {
    return onOrganize(action).then(
      () => true,
      () => false,
    );
  }

  const nothingSelected = selectedCount === 0;

  return (
    <>
      {selectionMode ? (
        <section
          aria-label={t({ id: 'library.bulkEdit', message: 'Bulk edit' })}
          className="flex flex-wrap items-center gap-3"
        >
          <label
            htmlFor={selectAllId}
            className="flex min-h-11 items-center gap-2 text-sm font-medium"
          >
            <Checkbox
              id={selectAllId}
              aria-label={t({
                id: 'library.selectAllAria',
                comment: 'Select-all checkbox accessible name with loaded and matching counts.',
                message: `Select all loaded titles (${loadedCount} of ${visibleCount} matching)`,
              })}
              checked={selectAllState}
              onCheckedChange={onSelectAllLoaded}
            />
            {t({ id: 'library.selectAllLoaded', message: 'Select all loaded' })}
          </label>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={nothingSelected}
            onClick={onClearSelection}
          >
            {t({ id: 'library.clearSelection', message: 'Clear selection' })}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onToggleSelectionMode}>
            <ListChecks aria-hidden className="size-4" />
            {t({ id: 'library.doneSelecting', message: 'Done selecting' })}
          </Button>
        </section>
      ) : null}

      <ActionBar
        label={t({ id: 'library.selectionActions', message: 'Selection actions' })}
        open={selectionMode}
      >
        <ActionBarCount>
          {t({
            id: 'library.selectedCount',
            comment: 'Count of selected library titles.',
            message: `${selectedCount} selected`,
          })}
        </ActionBarCount>
        <ActionBarGroup label={t({ id: 'library.bulkActions', message: 'Bulk actions' })}>
          <ActionBarButton
            aria-label={t({ id: 'library.favoriteSelected', message: 'Favorite selected' })}
            disabled={nothingSelected}
            onClick={() =>
              void run({
                type: 'set_entries_favorite',
                entryIds: selectedEntryIds,
                favorite: true,
              })
            }
          >
            <Heart aria-hidden className="size-4" />
            <span className="max-sm:sr-only">
              {t({ id: 'library.favorite', message: 'Favorite' })}
            </span>
          </ActionBarButton>

          <Select
            value={null}
            disabled={nothingSelected}
            onValueChange={(value) => {
              if (nothingSelected) return;
              const status = LIBRARY_STATUS_ENTRIES.find((option) => option.value === value);
              if (status === undefined) return;
              void run({
                type: 'set_entries_status',
                entryIds: selectedEntryIds,
                status: status.value,
              });
            }}
          >
            <SelectTrigger
              className="w-28 sm:w-36"
              aria-label={t({
                id: 'library.setStatusSelected',
                message: 'Set status for selected',
              })}
            >
              <SelectValue placeholder={t({ id: 'library.setStatus', message: 'Set status…' })} />
            </SelectTrigger>
            <SelectContent>
              {LIBRARY_STATUS_ENTRIES.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {i18n._(option.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <ActionBarButton
            aria-label={t({ id: 'library.bulkCategories', message: 'Bulk categories' })}
            disabled={nothingSelected || categories.length === 0}
            onClick={() => setCategoryDialogOpen(true)}
          >
            <Tags aria-hidden className="size-4" />
            <span className="max-sm:sr-only">
              {t({ id: 'library.categories', message: 'Categories' })}
            </span>
          </ActionBarButton>

          {/*
            The menu popover, not the sheet: the sheet's thick glass cannot nest inside the
            floating ActionBar's regular glass (DESIGN.md §2.5, GlassSurface refuses it), so a
            phone would get no actions at all. A menu is the allowed layer and its items keep
            44px coarse targets.
          */}
          <ActionMenu
            presentation="menu"
            label={t({
              id: 'library.actionsForSelected',
              comment: 'Accessible name of the selected-titles actions menu.',
              message: plural(selectedCount, {
                one: 'Actions for # selected title',
                other: 'Actions for # selected titles',
              }),
            })}
            description={t({
              id: 'library.moreBulkActions',
              message: 'More bulk actions for the selected titles.',
            })}
            items={[
              {
                value: 'unfavorite',
                label: t({ id: 'library.unfavoriteSelected', message: 'Unfavorite selected' }),
                icon: <HeartOff aria-hidden className="size-4" />,
              },
              ...(onMigrateSelected === undefined
                ? []
                : [
                    {
                      value: 'migrate',
                      label: t({ id: 'library.migrateSelected', message: 'Migrate selected' }),
                      icon: <ArrowRightLeft aria-hidden className="size-4" />,
                    },
                  ]),
            ]}
            onAction={(value) => {
              if (value === 'unfavorite') {
                void run({
                  type: 'set_entries_favorite',
                  entryIds: selectedEntryIds,
                  favorite: false,
                });
              } else if (value === 'migrate') {
                onMigrateSelected?.();
              }
            }}
            trigger={
              <Button
                type="button"
                variant="ghost"
                aria-label={t({
                  id: 'library.moreSelectionActions',
                  message: 'More selection actions',
                })}
              >
                <MoreHorizontal aria-hidden className="size-4" />
                <span className="max-sm:sr-only">{t({ id: 'library.more', message: 'More' })}</span>
              </Button>
            }
          />
        </ActionBarGroup>
      </ActionBar>

      <BulkCategoriesDialog
        open={categoryDialogOpen}
        categories={categories}
        selectedEntryIds={selectedEntryIds}
        selectedCount={selectedCount}
        run={run}
        onClose={() => setCategoryDialogOpen(false)}
      />
    </>
  );
}

function BulkCategoriesDialog({
  open,
  categories,
  selectedEntryIds,
  selectedCount,
  run,
  onClose,
}: {
  readonly open: boolean;
  readonly categories: readonly LibraryCategory[];
  readonly selectedEntryIds: readonly LibraryEntryId[];
  readonly selectedCount: number;
  readonly run: (action: LibraryOrganizationAction) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const [categoryFilter, setCategoryFilter] = useState('');
  const [categoryIds, setCategoryIds] = useState<readonly CategoryId[]>([]);
  const categoryIdPrefix = useId();
  const orderedCategories = [...categories].sort(compareCategories);
  const selectedCategoryIds = new Set(categoryIds);

  function toggleCategory(categoryId: CategoryId): void {
    setCategoryIds((current) =>
      current.includes(categoryId)
        ? current.filter((id) => id !== categoryId)
        : [...current, categoryId],
    );
  }

  function close(): void {
    setCategoryIds([]);
    setCategoryFilter('');
    onClose();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      presentation="auto"
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>
            {t({ id: 'library.bulkCategories', message: 'Bulk categories' })}
          </DialogTitle>
          <DialogDescription>
            {t({
              id: 'library.bulkCategoriesHelp',
              comment: 'Bulk category dialog description with the selected title count.',
              message: plural(selectedCount, {
                one: 'Add or remove categories for # title.',
                other: 'Add or remove categories for # titles.',
              }),
            })}
          </DialogDescription>
        </DialogHeader>

        {orderedCategories.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t({ id: 'library.createCategoryFirst', message: 'Create a category first.' })}
          </p>
        ) : (
          <DialogBody>
            <Input
              type="search"
              aria-label={t({ id: 'library.findCategory', message: 'Find category' })}
              placeholder={t({ id: 'library.findCategoryPlaceholder', message: 'Find category…' })}
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value)}
            />
            <div className="flex flex-col gap-1">
              {orderedCategories
                .filter((category) =>
                  category.name.toLowerCase().includes(categoryFilter.trim().toLowerCase()),
                )
                .map((category) => (
                  <label
                    key={category.id}
                    htmlFor={`${categoryIdPrefix}-${category.id}`}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-2 text-sm hover:bg-muted/50"
                  >
                    <Checkbox
                      id={`${categoryIdPrefix}-${category.id}`}
                      checked={selectedCategoryIds.has(category.id)}
                      onCheckedChange={() => toggleCategory(category.id)}
                    />
                    {category.name}
                  </label>
                ))}
            </div>
          </DialogBody>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            {t({ id: 'sync.cancel', message: 'Cancel' })}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={categoryIds.length === 0}
            onClick={() => {
              void run({
                type: 'remove_entry_categories',
                entryIds: selectedEntryIds,
                categoryIds,
              }).then((saved) => {
                if (saved) close();
              });
            }}
          >
            {t({ id: 'library.removeFromSelected', message: 'Remove from selected' })}
          </Button>
          <Button
            type="button"
            disabled={categoryIds.length === 0}
            onClick={() => {
              void run({
                type: 'add_entry_categories',
                entryIds: selectedEntryIds,
                categoryIds,
              }).then((saved) => {
                if (saved) close();
              });
            }}
          >
            {t({ id: 'library.addToSelected', message: 'Add to selected' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
