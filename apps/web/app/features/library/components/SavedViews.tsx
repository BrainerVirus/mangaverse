import { useLingui } from '@lingui/react/macro';
import { Bookmark, BookmarkPlus, Pencil, Trash2, X } from '@app/design-system/icons';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Button,
  Chip,
  ChipGroup,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  useStateReducer,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import { ConfirmDestructiveDialog } from '@/components/ConfirmDestructiveDialog.js';
import { toLibraryViewId, type LibrarySavedView, type LibraryViewId } from '@app/shared';
import { actionFailureMessage } from '../../../lib/app-feedback.js';

export interface SavedViewChipsProps {
  readonly views: readonly LibrarySavedView[];
  readonly activeId: LibraryViewId | undefined;
  readonly onSelect: (view: LibrarySavedView) => void;
  readonly onManage?: (() => void) | undefined;
  readonly onClear?: (() => void) | undefined;
}

/** Saved-view chips, separate from the category tabs and labelled as their own group. */
export function SavedViewChips(props: SavedViewChipsProps) {
  return (
    <LocaleScope>
      <LocalizedSavedViewChips {...props} />
    </LocaleScope>
  );
}

function LocalizedSavedViewChips({
  views,
  activeId,
  onSelect,
  onManage,
  onClear,
}: SavedViewChipsProps) {
  const { t } = useLingui();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <ChipGroup
        label={t({ id: 'library.savedViews.groupLabel', message: 'Saved views' })}
        layout="scroll"
        selection="single"
        className="min-w-0 flex-1"
        value={activeId ?? null}
        onValueChange={(value) => {
          if (value === null) return;
          const view = views.find((candidate) => candidate.id === toLibraryViewId(value));
          if (view !== undefined) onSelect(view);
        }}
      >
        {views.map((view) => (
          <Chip key={view.id} value={view.id}>
            <Bookmark aria-hidden className="size-3.5" />
            {view.name}
          </Chip>
        ))}
      </ChipGroup>
      {activeId !== undefined && onClear !== undefined ? (
        <Button type="button" size="sm" variant="ghost" className="shrink-0" onClick={onClear}>
          <X aria-hidden className="size-4" />
          {t({ id: 'library.shelves.clear', message: 'Clear shelf' })}
        </Button>
      ) : null}
      {onManage !== undefined ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={t({ id: 'library.savedViews.manageAria', message: 'Manage saved views' })}
          onClick={onManage}
        >
          <Bookmark aria-hidden className="size-4" />
          {t({ id: 'library.savedViews.manageButton', message: 'Saved views' })}
        </Button>
      ) : null}
    </div>
  );
}

export interface SaveViewDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (name: string) => Promise<void>;
}

/** Names the current filter predicate and saves it as a local-only library view. */
export function SaveViewDialog(props: SaveViewDialogProps) {
  return (
    <LocaleScope>
      <LocalizedSaveViewDialog {...props} />
    </LocaleScope>
  );
}

interface SaveViewState {
  readonly name: string;
  readonly error: string | undefined;
  readonly saving: boolean;
}

const saveViewReducer = (state: SaveViewState, patch: Partial<SaveViewState>): SaveViewState => ({
  ...state,
  ...patch,
});

function LocalizedSaveViewDialog({ open, onOpenChange, onSave }: SaveViewDialogProps) {
  const { t } = useLingui();
  const [state, dispatch] = useStateReducer(saveViewReducer, {
    name: '',
    error: undefined,
    saving: false,
  });

  function close(next: boolean): void {
    if (!next) dispatch({ name: '', error: undefined, saving: false });
    onOpenChange(next);
  }

  function submit(): void {
    if (state.saving) return;
    const name = state.name.trim();
    if (name.length === 0) {
      dispatch({
        error: t({ id: 'library.savedViews.emptyName', message: 'View name cannot be empty.' }),
      });
      return;
    }
    dispatch({ saving: true, error: undefined });
    onSave(name).then(
      () => {
        dispatch({ name: '', error: undefined, saving: false });
        onOpenChange(false);
      },
      (error: unknown) => {
        dispatch({
          saving: false,
          error: actionFailureMessage(
            error,
            t({ id: 'library.savedViews.saveError', message: 'Could not save the view.' }),
          ),
        });
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={close} presentation="auto">
      <DialogContent size="md" initialFocus="#save-view-name">
        <DialogHeader>
          <DialogTitle>
            {t({ id: 'library.savedViews.saveTitle', message: 'Save this view' })}
          </DialogTitle>
          <DialogDescription>
            {t({
              id: 'library.savedViews.saveDescription',
              message:
                'Save the current library filters as a view. Views stay on this device and are included in backups.',
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="save-view-name">
              {t({ id: 'library.savedViews.nameLabel', message: 'View name' })}
            </Label>
            <Input
              id="save-view-name"
              value={state.name}
              placeholder={t({
                id: 'library.savedViews.namePlaceholder',
                message: 'Favorites, Reading…',
              })}
              onChange={(event) => dispatch({ name: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
          </div>
          {state.error !== undefined ? (
            <p role="alert" className="text-sm text-destructive">
              {state.error}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={state.saving}
            onClick={() => close(false)}
          >
            {t({ id: 'sync.cancel', message: 'Cancel' })}
          </Button>
          <Button type="button" disabled={state.saving} onClick={submit}>
            <BookmarkPlus aria-hidden className="size-4" />
            {state.saving
              ? t({ id: 'feedback.saving', message: 'Saving…' })
              : t({ id: 'library.savedViews.save', message: 'Save view' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface ManageSavedViewsDialogProps {
  readonly open: boolean;
  readonly views: readonly LibrarySavedView[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onRename: (id: LibraryViewId, name: string) => Promise<void>;
  readonly onDelete: (id: LibraryViewId) => Promise<void>;
}

interface ManageViewState {
  readonly editingId: LibraryViewId | undefined;
  readonly editingName: string;
  readonly deletingId: LibraryViewId | undefined;
  readonly busy: boolean;
  readonly error: string | undefined;
}

const manageViewReducer = (
  state: ManageViewState,
  patch: Partial<ManageViewState>,
): ManageViewState => ({ ...state, ...patch });

/** Rename and confirmed delete for saved views, mirroring the category manager grammar. */
export function ManageSavedViewsDialog(props: ManageSavedViewsDialogProps) {
  return (
    <LocaleScope>
      <LocalizedManageSavedViewsDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedManageSavedViewsDialog({
  open,
  views,
  onOpenChange,
  onRename,
  onDelete,
}: ManageSavedViewsDialogProps) {
  const { t } = useLingui();
  const [state, dispatch] = useStateReducer(manageViewReducer, {
    editingId: undefined,
    editingName: '',
    deletingId: undefined,
    busy: false,
    error: undefined,
  });
  const deleting = views.find((view) => view.id === state.deletingId);

  function close(next: boolean): void {
    if (!next) {
      dispatch({
        editingId: undefined,
        editingName: '',
        deletingId: undefined,
        busy: false,
        error: undefined,
      });
    }
    onOpenChange(next);
  }

  function saveRename(id: LibraryViewId): void {
    const name = state.editingName.trim();
    if (name.length === 0) {
      dispatch({
        error: t({ id: 'library.savedViews.emptyName', message: 'View name cannot be empty.' }),
      });
      return;
    }
    dispatch({ busy: true, error: undefined });
    onRename(id, name).then(
      () => dispatch({ editingId: undefined, editingName: '', busy: false, error: undefined }),
      (error: unknown) => {
        dispatch({
          busy: false,
          error: actionFailureMessage(
            error,
            t({ id: 'library.savedViews.renameError', message: 'Could not rename the view.' }),
          ),
        });
      },
    );
  }

  function confirmDelete(id: LibraryViewId): void {
    dispatch({ busy: true, error: undefined });
    onDelete(id).then(
      () => dispatch({ deletingId: undefined, busy: false, error: undefined }),
      (error: unknown) => {
        dispatch({
          deletingId: undefined,
          busy: false,
          error: actionFailureMessage(
            error,
            t({ id: 'library.savedViews.deleteError', message: 'Could not delete the view.' }),
          ),
        });
      },
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={close} presentation="auto">
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>
              {t({ id: 'library.savedViews.manage', message: 'Manage saved views' })}
            </DialogTitle>
            <DialogDescription>
              {t({
                id: 'library.savedViews.manageDescription',
                message:
                  'Saved views filter your library by a saved combination of filters. They are local to this device and included in backups.',
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {state.error !== undefined ? (
              <p role="alert" className="text-sm text-destructive">
                {state.error}
              </p>
            ) : null}
            {views.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t({ id: 'library.savedViews.empty', message: 'No saved views yet.' })}
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-border rounded-box border border-border">
                {views.map((view) => {
                  const isEditing = state.editingId === view.id;
                  return (
                    <li key={view.id} className="flex flex-col gap-2 p-3">
                      {isEditing ? (
                        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
                          <Input
                            aria-label={t({
                              id: 'library.savedViews.rename',
                              comment: 'Rename input accessible name; view name follows.',
                              message: `Rename ${view.name}`,
                            })}
                            value={state.editingName}
                            onChange={(event) => dispatch({ editingName: event.target.value })}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                saveRename(view.id);
                              }
                              if (event.key === 'Escape') {
                                dispatch({ editingId: undefined, editingName: '' });
                              }
                            }}
                          />
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={state.busy}
                              onClick={() => saveRename(view.id)}
                            >
                              {t({ id: 'library.categories.save', message: 'Save' })}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={state.busy}
                              onClick={() => dispatch({ editingId: undefined, editingName: '' })}
                            >
                              {t({ id: 'sync.cancel', message: 'Cancel' })}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate font-medium">{view.name}</span>
                          <div className="flex items-center gap-0.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={t({
                                id: 'library.savedViews.rename',
                                comment: 'Rename button accessible name; view name follows.',
                                message: `Rename ${view.name}`,
                              })}
                              onClick={() =>
                                dispatch({
                                  editingId: view.id,
                                  editingName: view.name,
                                  error: undefined,
                                })
                              }
                            >
                              <Pencil aria-hidden className="size-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={t({
                                id: 'library.savedViews.deleteAria',
                                comment: 'Delete button accessible name; view name follows.',
                                message: `Delete ${view.name}`,
                              })}
                              onClick={() => dispatch({ deletingId: view.id, error: undefined })}
                            >
                              <Trash2 aria-hidden className="size-4" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t({ id: 'library.categories.done', message: 'Done' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDestructiveDialog
        open={deleting !== undefined}
        title={
          <>
            {deleting === undefined
              ? ''
              : t({
                  id: 'library.savedViews.deleteTitle',
                  comment: 'View name between curly quotes; removes the saved view.',
                  message: `Delete “${deleting.name}”?`,
                })}
          </>
        }
        description={t({
          id: 'library.savedViews.deleteDescription',
          message:
            'This removes the saved view from this device. Your library titles stay where they are.',
        })}
        cancelLabel={t({ id: 'sync.cancel', message: 'Cancel' })}
        actionLabel={t({ id: 'library.savedViews.deleteConfirm', message: 'Delete view' })}
        pendingLabel={t({ id: 'library.savedViews.deletePending', message: 'Deleting…' })}
        isPending={state.busy}
        onOpenChange={(next) => {
          if (!next && !state.busy) dispatch({ deletingId: undefined });
        }}
        onConfirm={() => {
          if (deleting !== undefined) confirmDelete(deleting.id);
        }}
      />
    </>
  );
}
