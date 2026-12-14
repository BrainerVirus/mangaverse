import { compareCategories } from '@/i18n/formatters';
import { useId, useState } from 'react';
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
  DialogContent,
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
import {
  ArrowRightLeft,
  CheckSquare,
  Heart,
  HeartOff,
  ListChecks,
  MoreHorizontal,
  Tags,
} from 'lucide-react';
import type { CategoryId, LibraryCategory, LibraryEntryId, LibraryStatus } from '@app/shared';

import type { LibraryOrganizationAction } from '../types.js';

const STATUS_OPTIONS: { value: LibraryStatus; label: string }[] = [
  { value: 'reading', label: 'Reading' },
  { value: 'completed', label: 'Completed' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'dropped', label: 'Dropped' },
  { value: 'planned', label: 'Planned' },
];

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
    <Button type="button" variant="outline" size="sm" onClick={onClick} disabled={disabled}>
      <CheckSquare aria-hidden className="size-4" />
      Select titles
    </Button>
  );
}

/**
 * Selection mode (proposal §3.5): a compact header row above the grid ("Select all loaded"
 * plus "Done") and the floating ActionBar above the bottom navigation. Migration lives in
 * the bar's More menu, out of the old Advanced disclosure.
 */
export function BulkEditBar({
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
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [categoryIds, setCategoryIds] = useState<readonly CategoryId[]>([]);
  const selectAllId = useId();
  const categoryIdPrefix = useId();

  const selectedCount = selectedEntryIds.length;
  const orderedCategories = [...categories].sort(compareCategories);
  const selectedCategoryIds = new Set(categoryIds);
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

  function toggleCategory(categoryId: CategoryId): void {
    setCategoryIds((current) =>
      current.includes(categoryId)
        ? current.filter((id) => id !== categoryId)
        : [...current, categoryId],
    );
  }

  function closeCategoryDialog(open: boolean): void {
    setCategoryDialogOpen(open);
    if (!open) {
      setCategoryIds([]);
      setCategoryFilter('');
    }
  }

  const nothingSelected = selectedCount === 0;

  return (
    <>
      {selectionMode ? (
        <section aria-label="Bulk edit" className="flex flex-wrap items-center gap-3">
          <label
            htmlFor={selectAllId}
            className="flex min-h-11 items-center gap-2 text-sm font-medium"
          >
            <Checkbox
              id={selectAllId}
              aria-label={`Select all loaded titles (${loadedCount} of ${visibleCount} matching)`}
              checked={selectAllState}
              onCheckedChange={onSelectAllLoaded}
            />
            Select all loaded
          </label>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={nothingSelected}
            onClick={onClearSelection}
          >
            Clear selection
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onToggleSelectionMode}>
            <ListChecks aria-hidden className="size-4" />
            Done selecting
          </Button>
        </section>
      ) : null}

      <ActionBar label="Selection actions" open={selectionMode}>
        <ActionBarCount>{`${selectedCount} selected`}</ActionBarCount>
        <ActionBarGroup label="Bulk actions">
          <ActionBarButton
            aria-label="Favorite selected"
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
            <span className="max-sm:sr-only">Favorite</span>
          </ActionBarButton>

          <Select
            value={null}
            disabled={nothingSelected}
            onValueChange={(value) => {
              if (nothingSelected) return;
              const status = STATUS_OPTIONS.find((option) => option.value === value);
              if (status === undefined) return;
              void run({
                type: 'set_entries_status',
                entryIds: selectedEntryIds,
                status: status.value,
              });
            }}
          >
            <SelectTrigger className="w-28 sm:w-36" aria-label="Set status for selected">
              <SelectValue placeholder="Set status…" />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <ActionBarButton
            aria-label="Bulk categories"
            disabled={nothingSelected || categories.length === 0}
            onClick={() => setCategoryDialogOpen(true)}
          >
            <Tags aria-hidden className="size-4" />
            <span className="max-sm:sr-only">Categories</span>
          </ActionBarButton>

          {/*
            The menu popover, not the sheet: the sheet's thick glass cannot nest inside the
            floating ActionBar's regular glass (DESIGN.md §2.5, GlassSurface refuses it), so a
            phone would get no actions at all. A menu is the allowed layer and its items keep
            44px coarse targets.
          */}
          <ActionMenu
            presentation="menu"
            label={`Actions for ${selectedCount} selected ${selectedCount === 1 ? 'title' : 'titles'}`}
            description="More bulk actions for the selected titles."
            items={[
              {
                value: 'unfavorite',
                label: 'Unfavorite selected',
                icon: <HeartOff aria-hidden className="size-4" />,
              },
              ...(onMigrateSelected === undefined
                ? []
                : [
                    {
                      value: 'migrate',
                      label: 'Migrate selected',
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
              <Button type="button" variant="ghost" aria-label="More selection actions">
                <MoreHorizontal aria-hidden className="size-4" />
                <span className="max-sm:sr-only">More</span>
              </Button>
            }
          />
        </ActionBarGroup>
      </ActionBar>

      <Dialog open={categoryDialogOpen} onOpenChange={closeCategoryDialog} presentation="auto">
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Bulk categories</DialogTitle>
            <DialogDescription>
              Add or remove categories for {selectedCount}{' '}
              {selectedCount === 1 ? 'title' : 'titles'}.
            </DialogDescription>
          </DialogHeader>

          {orderedCategories.length === 0 ? (
            <p className="text-sm text-muted-foreground">Create a category first.</p>
          ) : (
            <DialogBody>
              <Input
                type="search"
                aria-label="Find category"
                placeholder="Find category…"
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
            <Button type="button" variant="outline" onClick={() => closeCategoryDialog(false)}>
              Cancel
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
                  if (saved) closeCategoryDialog(false);
                });
              }}
            >
              Remove from selected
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
                  if (saved) closeCategoryDialog(false);
                });
              }}
            >
              Add to selected
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
