import { useLingui } from '@lingui/react/macro';
import { compareCategories } from '@/i18n/formatters';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useState } from 'react';
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  ListRow,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import { ArrowDown, ArrowUp, Pencil, Pin, PinOff, Plus, Trash2 } from '@app/design-system/icons';
import type { CategoryId, LibraryCategory } from '@app/shared';

import { actionFailureMessage } from '../../../lib/app-feedback.js';
import type { LibraryOrganizationAction } from '../types.js';

export interface CategoryManagerDialogProps {
  readonly open: boolean;
  readonly categories: readonly LibraryCategory[];
  onOpenChange: (open: boolean) => void;
  onOrganize: (action: LibraryOrganizationAction) => Promise<void>;
}

interface DeleteCategoryPromptProps {
  name: string;
  onCancel: () => void;
  onConfirm: () => void;
}

function DeleteCategoryPrompt({ name, onCancel, onConfirm }: DeleteCategoryPromptProps) {
  const { t } = useLingui();
  return (
    <ListRow
      tone="muted"
      padding="sm"
      className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-sm">
        {t({
          id: 'library.categories.deletePrompt',
          comment: 'Category name between curly quotes; titles stay in the library.',
          message: `Delete “${name}”? Titles stay in your library.`,
        })}
      </p>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          {t({ id: 'sync.cancel', message: 'Cancel' })}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          aria-label={t({
            id: 'library.categories.confirmDelete',
            comment: 'Confirm delete button accessible name; category name follows.',
            message: `Confirm delete ${name}`,
          })}
          onClick={onConfirm}
        >
          {t({ id: 'library.categories.delete', message: 'Delete category' })}
        </Button>
      </div>
    </ListRow>
  );
}

interface NewCategoryFieldsProps {
  readonly name: string;
  readonly color: string;
  onNameChange: (name: string) => void;
  onColorChange: (color: string) => void;
  onCreate: () => void;
}

function NewCategoryFields({
  name,
  color,
  onNameChange,
  onColorChange,
  onCreate,
}: NewCategoryFieldsProps) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <div className="flex flex-1 flex-col gap-1.5">
        <Label htmlFor="new-category-name">
          {t({ id: 'library.categories.new', message: 'New category' })}
        </Label>
        <Input
          id="new-category-name"
          value={name}
          placeholder={t({
            id: 'library.categories.newPlaceholder',
            message: 'Favorites, To read…',
          })}
          onChange={(event) => onNameChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onCreate();
            }
          }}
        />
      </div>
      <div className="flex w-28 flex-col gap-1.5">
        <Label htmlFor="new-category-color">
          {t({ id: 'library.categories.color', message: 'Color' })}
        </Label>
        <Input
          id="new-category-color"
          value={color}
          placeholder="#e879f9"
          onChange={(event) => onColorChange(event.target.value)}
        />
      </div>
      <Button type="button" onClick={onCreate}>
        <Plus aria-hidden className="size-4" />
        {t({ id: 'library.categories.add', message: 'Add' })}
      </Button>
    </div>
  );
}

export function CategoryManagerDialog(props: CategoryManagerDialogProps) {
  return (
    <LocaleScope>
      <LocalizedCategoryManagerDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedCategoryManagerDialog({
  open,
  categories,
  onOpenChange,
  onOrganize,
}: CategoryManagerDialogProps) {
  const { t } = useLingui();
  const [name, setName] = useState('');
  const [color, setColor] = useState('');
  const [formError, setFormError] = useState<string | undefined>();
  const [editingId, setEditingId] = useState<CategoryId | undefined>();
  const [editingName, setEditingName] = useState('');
  const [editingColor, setEditingColor] = useState('');
  const [deletingId, setDeletingId] = useState<CategoryId | undefined>();

  const ordered = [...categories].sort(compareCategories);

  function resetAndClose(next: boolean): void {
    if (!next) {
      setName('');
      setColor('');
      setFormError(undefined);
      setEditingId(undefined);
      setDeletingId(undefined);
    }
    onOpenChange(next);
  }

  function run(action: LibraryOrganizationAction): Promise<boolean> {
    setFormError(undefined);
    return onOrganize(action).then(
      () => true,
      (error: unknown) => {
        setFormError(
          actionFailureMessage(
            error,
            t({ id: 'library.categories.saveError', message: 'Could not save the category.' }),
          ),
        );
        return false;
      },
    );
  }

  async function createCategory(): Promise<void> {
    if (name.trim().length === 0) {
      setFormError(
        t({ id: 'library.categories.emptyName', message: 'Category name cannot be empty.' }),
      );
      return;
    }
    try {
      await onOrganize({
        type: 'create_category',
        name: name.trim(),
        ...(color.trim().length > 0 ? { color: color.trim() } : {}),
      });
      setName('');
      setColor('');
      setFormError(undefined);
    } catch (error) {
      setFormError(
        actionFailureMessage(
          error,
          t({ id: 'library.categories.saveError', message: 'Could not save the category.' }),
        ),
      );
    }
  }

  async function saveRename(categoryId: CategoryId): Promise<void> {
    if (editingName.trim().length === 0) {
      setFormError(
        t({ id: 'library.categories.emptyName', message: 'Category name cannot be empty.' }),
      );
      return;
    }
    try {
      await onOrganize({
        type: 'rename_category',
        categoryId,
        name: editingName.trim(),
        color: editingColor.trim(),
      });
      setEditingId(undefined);
      setFormError(undefined);
    } catch (error) {
      setFormError(
        actionFailureMessage(
          error,
          t({ id: 'library.categories.saveError', message: 'Could not save the category.' }),
        ),
      );
    }
  }

  /** Pinned and unpinned categories are separate bands; arrows only move within one band. */
  function neighborInGroup(categoryId: CategoryId, offset: -1 | 1): CategoryId | undefined {
    const category = ordered.find((item) => item.id === categoryId);
    if (category === undefined) return undefined;
    const group = ordered.filter((item) => (item.pinned === true) === (category.pinned === true));
    const index = group.findIndex((item) => item.id === categoryId);
    return group[index + offset]?.id;
  }

  function move(categoryId: CategoryId, offset: -1 | 1): void {
    const targetId = neighborInGroup(categoryId, offset);
    if (targetId === undefined) return;
    const from = ordered.findIndex((category) => category.id === categoryId);
    const to = ordered.findIndex((category) => category.id === targetId);
    const reordered = [...ordered];
    const moved = reordered[from];
    const target = reordered[to];
    if (moved === undefined || target === undefined) return;
    reordered[from] = target;
    reordered[to] = moved;
    void run({ type: 'reorder_categories', categoryIds: reordered.map((item) => item.id) });
  }

  return (
    <Dialog open={open} onOpenChange={resetAndClose} presentation="auto">
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>
            {t({ id: 'library.manageCategories', message: 'Manage categories' })}
          </DialogTitle>
          <DialogDescription>
            {t({
              id: 'library.categories.description',
              message:
                'Categories are local to this device. Pinned categories stay at the front of the library filters.',
            })}
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <NewCategoryFields
            name={name}
            color={color}
            onNameChange={setName}
            onColorChange={setColor}
            onCreate={() => void createCategory()}
          />

          {formError !== undefined ? (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          ) : null}

          {ordered.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t({ id: 'library.categories.empty', message: 'No categories yet.' })}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-box border border-border">
              {ordered.map((category) => (
                <CategoryRow
                  key={category.id}
                  category={category}
                  isEditing={editingId === category.id}
                  editingName={editingName}
                  editingColor={editingColor}
                  isDeleting={deletingId === category.id}
                  canMoveUp={neighborInGroup(category.id, -1) !== undefined}
                  canMoveDown={neighborInGroup(category.id, 1) !== undefined}
                  onTogglePin={() =>
                    void run({
                      type: 'set_category_pinned',
                      categoryId: category.id,
                      pinned: category.pinned !== true,
                    })
                  }
                  onStartEdit={() => {
                    setEditingId(category.id);
                    setEditingName(category.name);
                    setEditingColor(category.color ?? '');
                  }}
                  onEditingNameChange={setEditingName}
                  onEditingColorChange={setEditingColor}
                  onSaveRename={() => void saveRename(category.id)}
                  onCancelEdit={() => setEditingId(undefined)}
                  onMove={(offset) => move(category.id, offset)}
                  onRequestDelete={() => setDeletingId(category.id)}
                  onCancelDelete={() => setDeletingId(undefined)}
                  onConfirmDelete={() => {
                    void run({ type: 'delete_category', categoryId: category.id }).then((saved) => {
                      if (saved) setDeletingId(undefined);
                    });
                  }}
                />
              ))}
            </ul>
          )}
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => resetAndClose(false)}>
            {t({ id: 'library.categories.done', message: 'Done' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CategoryRow({
  category,
  isEditing,
  editingName,
  editingColor,
  isDeleting,
  canMoveUp,
  canMoveDown,
  onTogglePin,
  onStartEdit,
  onEditingNameChange,
  onEditingColorChange,
  onSaveRename,
  onCancelEdit,
  onMove,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  readonly category: LibraryCategory;
  readonly isEditing: boolean;
  readonly editingName: string;
  readonly editingColor: string;
  readonly isDeleting: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly onTogglePin: () => void;
  readonly onStartEdit: () => void;
  readonly onEditingNameChange: (name: string) => void;
  readonly onEditingColorChange: (color: string) => void;
  readonly onSaveRename: () => void;
  readonly onCancelEdit: () => void;
  readonly onMove: (offset: -1 | 1) => void;
  readonly onRequestDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: () => void;
}) {
  const { t } = useLingui();
  return (
    <li className="flex flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={
            category.pinned === true
              ? t({
                  id: 'library.categories.unpin',
                  comment: 'Pin toggle accessible name; category name follows.',
                  message: `Unpin ${category.name}`,
                })
              : t({
                  id: 'library.categories.pin',
                  comment: 'Pin toggle accessible name; category name follows.',
                  message: `Pin ${category.name}`,
                })
          }
          aria-pressed={category.pinned === true}
          onClick={onTogglePin}
        >
          {category.pinned === true ? (
            <Pin aria-hidden className="size-4 fill-current" />
          ) : (
            <PinOff aria-hidden className="size-4" />
          )}
        </Button>

        {isEditing ? (
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              aria-label={t({
                id: 'library.categories.rename',
                comment: 'Rename input accessible name; category name follows.',
                message: `Rename ${category.name}`,
              })}
              value={editingName}
              onChange={(event) => onEditingNameChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  onSaveRename();
                }
                if (event.key === 'Escape') onCancelEdit();
              }}
            />
            <Input
              aria-label={t({
                id: 'library.categories.colorFor',
                comment: 'Color input accessible name; category name follows.',
                message: `Color for ${category.name}`,
              })}
              value={editingColor}
              placeholder="#e879f9"
              className="w-full sm:w-28"
              onChange={(event) => onEditingColorChange(event.target.value)}
            />
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={onSaveRename}>
                {t({ id: 'library.categories.save', message: 'Save' })}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={onCancelEdit}>
                {t({ id: 'sync.cancel', message: 'Cancel' })}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span className="min-w-0 truncate font-medium">{category.name}</span>
              {category.pinned === true ? (
                <Badge size="meta" variant="secondary">
                  {t({ id: 'library.categories.pinned', message: 'Pinned' })}
                </Badge>
              ) : null}
            </span>
            <div className="flex items-center gap-0.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t({
                  id: 'library.categories.moveUp',
                  comment: 'Move-up button accessible name; category name follows.',
                  message: `Move ${category.name} up`,
                })}
                disabled={!canMoveUp}
                onClick={() => onMove(-1)}
              >
                <ArrowUp aria-hidden className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t({
                  id: 'library.categories.moveDown',
                  comment: 'Move-down button accessible name; category name follows.',
                  message: `Move ${category.name} down`,
                })}
                disabled={!canMoveDown}
                onClick={() => onMove(1)}
              >
                <ArrowDown aria-hidden className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t({
                  id: 'library.categories.rename',
                  comment: 'Rename input accessible name; category name follows.',
                  message: `Rename ${category.name}`,
                })}
                onClick={onStartEdit}
              >
                <Pencil aria-hidden className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t({
                  id: 'library.categories.deleteAria',
                  comment: 'Delete button accessible name; category name follows.',
                  message: `Delete ${category.name}`,
                })}
                onClick={onRequestDelete}
              >
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </div>
          </>
        )}
      </div>

      {isDeleting ? (
        <DeleteCategoryPrompt
          name={category.name}
          onCancel={onCancelDelete}
          onConfirm={onConfirmDelete}
        />
      ) : null}
    </li>
  );
}
