import { useId } from 'react';
import { useLingui } from '@lingui/react/macro';
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useStateReducer,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';
import { compareCategories } from '@/i18n/formatters';
import type { CategoryId, LibraryCategory } from '@app/shared';
import { actionFailureMessage } from '@/lib/app-feedback.js';

export interface EntryCategoriesDialogProps {
  readonly open: boolean;
  readonly categories: readonly LibraryCategory[];
  readonly selectedCategoryIds: readonly CategoryId[];
  onOpenChange: (open: boolean) => void;
  /** Saves the exact category set for the one title; rejects on failure. */
  onSave: (categoryIds: readonly CategoryId[]) => Promise<void>;
}

/** Single-title category assignment: preseeded checkboxes saved through `set_entry_categories`. */
export function EntryCategoriesDialog(props: EntryCategoriesDialogProps) {
  return (
    <LocaleScope>
      <LocalizedEntryCategoriesDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedEntryCategoriesDialog({
  open,
  categories,
  selectedCategoryIds,
  onOpenChange,
  onSave,
}: EntryCategoriesDialogProps) {
  const { t } = useLingui();
  const idPrefix = useId();
  const [selected, setSelected] = useStateReducer<readonly CategoryId[], CategoryId>(
    (current, categoryId) =>
      current.includes(categoryId)
        ? current.filter((id) => id !== categoryId)
        : [...current, categoryId],
    selectedCategoryIds,
  );
  const [saving, setSaving] = useStateReducer<boolean, boolean>((_, next) => next, false);
  const [error, setError] = useStateReducer<string | undefined, string | undefined>(
    (_, next) => next,
    undefined,
  );
  const ordered = [...categories].sort(compareCategories);
  const selectedSet = new Set(selected);

  function save(): void {
    if (saving) return;
    setError(undefined);
    setSaving(true);
    void onSave(selected).then(
      () => {
        setSaving(false);
        onOpenChange(false);
      },
      (caught: unknown) => {
        setSaving(false);
        setError(
          actionFailureMessage(
            caught,
            t({
              id: 'detail.categoriesUpdateError',
              message: 'Could not update categories.',
            }),
          ),
        );
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return;
        onOpenChange(next);
      }}
      presentation="auto"
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{t({ id: 'library.categories', message: 'Categories' })}</DialogTitle>
          <DialogDescription>
            {t({
              id: 'mangaCard.categoriesDescription',
              message: 'Choose categories for this title.',
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {error !== undefined ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {ordered.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t({ id: 'library.createCategoryFirst', message: 'Create a category first.' })}
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              {ordered.map((category) => (
                <label
                  key={category.id}
                  htmlFor={`${idPrefix}-${category.id}`}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-2 text-sm hover:bg-muted/50"
                >
                  <Checkbox
                    id={`${idPrefix}-${category.id}`}
                    checked={selectedSet.has(category.id)}
                    onCheckedChange={() => setSelected(category.id)}
                  />
                  {category.name}
                </label>
              ))}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t({ id: 'sync.cancel', message: 'Cancel' })}
          </Button>
          <Button type="button" disabled={saving || ordered.length === 0} onClick={save}>
            {t({ id: 'library.categories.save', message: 'Save' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
