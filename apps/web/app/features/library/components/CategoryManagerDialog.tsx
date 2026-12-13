import { compareCategories } from '@/i18n/formatters';
import { useState } from 'react';
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  ListRow,
} from '@app/design-system';
import { ArrowDown, ArrowUp, Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react';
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
  return (
    <ListRow
      tone="muted"
      padding="sm"
      className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-sm">Delete “{name}”? Titles stay in your library.</p>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          aria-label={`Confirm delete ${name}`}
          onClick={onConfirm}
        >
          Delete category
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
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <div className="flex flex-1 flex-col gap-1.5">
        <Label htmlFor="new-category-name">New category</Label>
        <Input
          id="new-category-name"
          value={name}
          placeholder="Favorites, To read…"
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
        <Label htmlFor="new-category-color">Color</Label>
        <Input
          id="new-category-color"
          value={color}
          placeholder="#e879f9"
          onChange={(event) => onColorChange(event.target.value)}
        />
      </div>
      <Button type="button" onClick={onCreate}>
        <Plus aria-hidden className="size-4" />
        Add
      </Button>
    </div>
  );
}

export function CategoryManagerDialog({
  open,
  categories,
  onOpenChange,
  onOrganize,
}: CategoryManagerDialogProps) {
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
        setFormError(actionFailureMessage(error, 'Could not save the category.'));
        return false;
      },
    );
  }

  async function createCategory(): Promise<void> {
    if (name.trim().length === 0) {
      setFormError('Category name cannot be empty.');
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
      setFormError(actionFailureMessage(error, 'Could not save the category.'));
    }
  }

  async function saveRename(categoryId: CategoryId): Promise<void> {
    if (editingName.trim().length === 0) {
      setFormError('Category name cannot be empty.');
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
      setFormError(actionFailureMessage(error, 'Could not save the category.'));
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
          <DialogTitle>Manage categories</DialogTitle>
          <DialogDescription>
            Categories are local to this device. Pinned categories stay at the front of the library
            filters.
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
            <p className="text-sm text-muted-foreground">No categories yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-box border border-border">
              {ordered.map((category) => (
                <li key={category.id} className="flex flex-col gap-2 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`${category.pinned === true ? 'Unpin' : 'Pin'} ${category.name}`}
                      aria-pressed={category.pinned === true}
                      onClick={() =>
                        void run({
                          type: 'set_category_pinned',
                          categoryId: category.id,
                          pinned: category.pinned !== true,
                        })
                      }
                    >
                      {category.pinned === true ? (
                        <Pin aria-hidden className="size-4 fill-current" />
                      ) : (
                        <PinOff aria-hidden className="size-4" />
                      )}
                    </Button>

                    {editingId === category.id ? (
                      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
                        <Input
                          aria-label={`Rename ${category.name}`}
                          value={editingName}
                          onChange={(event) => setEditingName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                              event.preventDefault();
                              void saveRename(category.id);
                            }
                            if (event.key === 'Escape') setEditingId(undefined);
                          }}
                        />
                        <Input
                          aria-label={`Color for ${category.name}`}
                          value={editingColor}
                          placeholder="#e879f9"
                          className="w-full sm:w-28"
                          onChange={(event) => setEditingColor(event.target.value)}
                        />
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => void saveRename(category.id)}
                          >
                            Save
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditingId(undefined)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <span className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="min-w-0 truncate font-medium">{category.name}</span>
                          {category.pinned === true ? (
                            <Badge size="meta" variant="secondary">
                              Pinned
                            </Badge>
                          ) : null}
                        </span>
                        <div className="flex items-center gap-0.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Move ${category.name} up`}
                            disabled={neighborInGroup(category.id, -1) === undefined}
                            onClick={() => move(category.id, -1)}
                          >
                            <ArrowUp aria-hidden className="size-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Move ${category.name} down`}
                            disabled={neighborInGroup(category.id, 1) === undefined}
                            onClick={() => move(category.id, 1)}
                          >
                            <ArrowDown aria-hidden className="size-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Rename ${category.name}`}
                            onClick={() => {
                              setEditingId(category.id);
                              setEditingName(category.name);
                              setEditingColor(category.color ?? '');
                            }}
                          >
                            <Pencil aria-hidden className="size-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${category.name}`}
                            onClick={() => setDeletingId(category.id)}
                          >
                            <Trash2 aria-hidden className="size-4" />
                          </Button>
                        </div>
                      </>
                    )}
                  </div>

                  {deletingId === category.id ? (
                    <DeleteCategoryPrompt
                      name={category.name}
                      onCancel={() => setDeletingId(undefined)}
                      onConfirm={() => {
                        void run({ type: 'delete_category', categoryId: category.id }).then(
                          (saved) => {
                            if (saved) setDeletingId(undefined);
                          },
                        );
                      }}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => resetAndClose(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
