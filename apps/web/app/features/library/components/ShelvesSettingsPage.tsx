import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useDeferredValue, useRef } from 'react';
import { Bookmark, Pencil, Plus, Trash2 } from '@app/design-system/icons';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DividedList,
  DividedRow,
  Input,
  Label,
  LoadingState,
  PageContainer,
  PageHeader,
  SegmentedControl,
  SettingsSection,
  useStateReducer,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { ConfirmDestructiveDialog } from '@/components/ConfirmDestructiveDialog.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import type {
  LibraryCategory,
  LibrarySavedView,
  LibraryShelfPredicate,
  LibraryViewId,
  ProviderId,
} from '@app/shared';
import { actionFailureMessage } from '../../../lib/app-feedback.js';
import { libraryQueryKeys } from '../query-keys.js';
import { ShelfRuleRow } from './ShelfRuleRow.js';
import {
  defaultRuleFor,
  draftReducer,
  initialDraft,
  validateShelfDraft,
  type DraftRule,
} from './shelf-editor-draft.js';

export interface ShelvesSettingsPageProps {
  readonly shelves: readonly LibrarySavedView[] | undefined;
  readonly categories: readonly LibraryCategory[];
  readonly providers: readonly ProviderId[];
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetryLoad?: (() => void) | undefined;
  readonly onCreate: (input: {
    readonly name: string;
    readonly predicate: LibraryShelfPredicate;
  }) => Promise<void>;
  readonly onUpdate: (
    id: LibraryViewId,
    input: { readonly name: string; readonly predicate: LibraryShelfPredicate },
  ) => Promise<void>;
  readonly onDelete: (id: LibraryViewId) => Promise<void>;
  /** Whole-library match count for the editor's live preview. */
  readonly onPreview?: ((predicate: LibraryShelfPredicate) => Promise<number>) | undefined;
}

function ShelfPreview({
  predicate,
  onPreview,
}: {
  readonly predicate: LibraryShelfPredicate;
  readonly onPreview: (predicate: LibraryShelfPredicate) => Promise<number>;
}) {
  const { t } = useLingui();
  const deferred = useDeferredValue(predicate);
  const query = useQuery({
    queryKey: libraryQueryKeys.shelfPreview(deferred),
    queryFn: () => onPreview(deferred),
    staleTime: 0,
  });
  if (query.isPending) {
    return (
      <output className="block text-sm text-muted-foreground">
        {t({ id: 'library.shelves.previewLoading', message: 'Counting matches…' })}
      </output>
    );
  }
  if (query.isError) {
    return (
      <output className="block text-sm text-muted-foreground">
        {t({ id: 'library.shelves.previewError', message: 'Could not count matches.' })}
      </output>
    );
  }
  const count = query.data ?? 0;
  return (
    <output className="block text-sm text-muted-foreground">
      {t({
        id: 'library.shelves.previewCount',
        message: plural(count, { one: 'Matches # title', other: 'Matches # titles' }),
      })}
    </output>
  );
}

interface ShelfEditorDialogProps {
  readonly shelf: LibrarySavedView | undefined;
  readonly categories: readonly LibraryCategory[];
  readonly providers: readonly ProviderId[];
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly onSubmit: (input: {
    readonly name: string;
    readonly predicate: LibraryShelfPredicate;
  }) => Promise<void>;
  readonly onPreview?: ((predicate: LibraryShelfPredicate) => Promise<number>) | undefined;
}

function displayShelfValidation(
  validation: ReturnType<typeof validateShelfDraft>,
  draft: ReturnType<typeof initialDraft>,
  i18n: ReturnType<typeof useLingui>['i18n'],
) {
  const nameError = validation.nameError === undefined ? undefined : i18n._(validation.nameError);
  return {
    nameError,
    nameErrorShown: nameError !== undefined && (draft.attempted || draft.name.length > 0),
    ruleErrors: validation.ruleErrors.map((error) =>
      error === undefined ? undefined : i18n._(error),
    ),
    formError:
      draft.error !== undefined
        ? draft.error
        : validation.formError === undefined
          ? undefined
          : i18n._(validation.formError),
  };
}

function submitShelfDraft(input: {
  readonly draft: ReturnType<typeof initialDraft>;
  readonly predicate: LibraryShelfPredicate | undefined;
  readonly dispatch: (patch: Partial<ReturnType<typeof initialDraft>>) => void;
  readonly onSubmit: (input: {
    readonly name: string;
    readonly predicate: LibraryShelfPredicate;
  }) => Promise<void>;
  readonly onSaved: () => void;
  readonly saveError: string;
}): void {
  const { draft, predicate, dispatch, onSubmit, onSaved, saveError } = input;
  if (draft.submitting) return;
  if (predicate === undefined) {
    dispatch({ attempted: true });
    return;
  }
  dispatch({ submitting: true, error: undefined });
  onSubmit({ name: draft.name.trim(), predicate }).then(
    () => {
      dispatch({ submitting: false });
      onSaved();
    },
    (error: unknown) => {
      dispatch({
        submitting: false,
        error: actionFailureMessage(error, saveError),
      });
    },
  );
}

function ShelfEditorHeader({ editing }: { readonly editing: boolean }) {
  const { t } = useLingui();
  return (
    <DialogHeader>
      <DialogTitle>
        {editing
          ? t({ id: 'library.shelves.editTitle', message: 'Edit smart shelf' })
          : t({ id: 'library.shelves.createTitle', message: 'New smart shelf' })}
      </DialogTitle>
      <DialogDescription>
        {t({
          id: 'library.shelves.editorDescription',
          message:
            'Titles join a smart shelf automatically when they match its rules. Shelves stay on this device and are included in backups.',
        })}
      </DialogDescription>
    </DialogHeader>
  );
}

function ShelfEditorFooter({
  editing,
  submitting,
  onCancel,
  onSubmit,
}: {
  readonly editing: boolean;
  readonly submitting: boolean;
  readonly onCancel: () => void;
  readonly onSubmit: () => void;
}) {
  const { t } = useLingui();
  const saveLabel = submitting
    ? t({ id: 'feedback.saving', message: 'Saving…' })
    : editing
      ? t({ id: 'library.shelves.save', message: 'Save shelf' })
      : t({ id: 'library.shelves.create', message: 'Create shelf' });
  return (
    <DialogFooter>
      <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>
        {t({ id: 'sync.cancel', message: 'Cancel' })}
      </Button>
      <Button type="button" disabled={submitting} onClick={onSubmit}>
        <Bookmark aria-hidden className="size-4" />
        {saveLabel}
      </Button>
    </DialogFooter>
  );
}

function ShelfNameField({
  value,
  error,
  onNameChange,
}: {
  readonly value: string;
  readonly error: string | undefined;
  readonly onNameChange: (value: string) => void;
}) {
  const { t } = useLingui();
  const nameId = 'shelf-name';
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={nameId}>
        {t({ id: 'library.savedViews.nameLabel', message: 'View name' })}
      </Label>
      <Input
        id={nameId}
        value={value}
        placeholder={t({ id: 'library.shelves.namePlaceholder', message: 'Unread favorites…' })}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : `${nameId}-error`}
        onChange={(event) => onNameChange(event.target.value)}
      />
      {error === undefined ? null : (
        <p id={`${nameId}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function ShelfEditorDialog({
  shelf,
  categories,
  providers,
  onClose,
  onSaved,
  onSubmit,
  onPreview,
}: ShelfEditorDialogProps) {
  const { t, i18n } = useLingui();
  const [draft, dispatch] = useStateReducer(draftReducer, initialDraft(shelf));
  const validation = validateShelfDraft(draft);
  const display = displayShelfValidation(validation, draft, i18n);
  const validPredicate = validation.predicate;
  const nameId = 'shelf-name';
  const updateRule = (index: number, rule: DraftRule): void => {
    dispatch({ rules: draft.rules.map((current, at) => (at === index ? rule : current)) });
  };
  const submit = (): void =>
    submitShelfDraft({
      draft,
      predicate: validPredicate,
      dispatch,
      onSubmit,
      onSaved,
      saveError: t({ id: 'library.shelves.saveError', message: 'Could not save the shelf.' }),
    });
  const cancel = (): void => {
    if (!draft.submitting) onClose();
  };
  const ruleErrorAt = (index: number): string | undefined => display.ruleErrors[index];

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : cancel())} presentation="auto">
      <DialogContent size="lg" initialFocus={`#${nameId}`}>
        <ShelfEditorHeader editing={shelf !== undefined} />
        <DialogBody>
          <div className="flex flex-col gap-4">
            <ShelfNameField
              value={draft.name}
              error={display.nameErrorShown ? display.nameError : undefined}
              onNameChange={(name) => dispatch({ name })}
            />
            <ShelfMatchControl value={draft.match} onChange={(match) => dispatch({ match })} />
            <ShelfRulesList
              rules={draft.rules}
              categories={categories}
              providers={providers}
              errorAt={ruleErrorAt}
              onChange={updateRule}
              onRemove={(id) =>
                dispatch({ rules: draft.rules.filter((candidate) => candidate.id !== id) })
              }
              onAdd={() => dispatch({ rules: [...draft.rules, defaultRuleFor('status')] })}
            />
            {validPredicate !== undefined && onPreview !== undefined ? (
              <ShelfPreview predicate={validPredicate} onPreview={onPreview} />
            ) : null}
            {display.formError === undefined ? null : (
              <p role="alert" className="text-sm text-destructive">
                {display.formError}
              </p>
            )}
          </div>
        </DialogBody>
        <ShelfEditorFooter
          editing={shelf !== undefined}
          submitting={draft.submitting}
          onCancel={cancel}
          onSubmit={submit}
        />
      </DialogContent>
    </Dialog>
  );
}

function ShelfMatchControl({
  value,
  onChange,
}: {
  readonly value: ReturnType<typeof initialDraft>['match'];
  readonly onChange: (value: ReturnType<typeof initialDraft>['match']) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-1.5">
      <span className="type-label">
        {t({ id: 'library.shelves.matchLabel', message: 'Match rules' })}
      </span>
      <SegmentedControl
        label={t({ id: 'library.shelves.matchLabel', message: 'Match rules' })}
        value={value}
        options={[
          { value: 'all', label: t({ id: 'library.shelves.matchAll', message: 'All rules' }) },
          { value: 'any', label: t({ id: 'library.shelves.matchAny', message: 'Any rule' }) },
        ]}
        onChange={onChange}
      />
    </div>
  );
}

function ShelfRulesList({
  rules,
  categories,
  providers,
  errorAt,
  onChange,
  onRemove,
  onAdd,
}: {
  readonly rules: ReturnType<typeof initialDraft>['rules'];
  readonly categories: readonly LibraryCategory[];
  readonly providers: readonly ProviderId[];
  readonly errorAt: (index: number) => string | undefined;
  readonly onChange: (index: number, rule: DraftRule) => void;
  readonly onRemove: (id: string) => void;
  readonly onAdd: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      {rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t({
            id: 'library.shelves.noRules',
            message: 'No rules yet. This shelf includes every library title.',
          })}
        </p>
      ) : (
        <DividedList>
          {rules.map((rule, index) => (
            <ShelfRuleRow
              key={rule.id}
              rule={rule}
              index={index}
              categories={categories}
              providers={providers}
              error={errorAt(index)}
              onChange={(next) => onChange(index, next)}
              onRemove={() => onRemove(rule.id)}
            />
          ))}
        </DividedList>
      )}
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={onAdd}>
        <Plus aria-hidden className="size-4" />
        {t({ id: 'library.shelves.addRule', message: 'Add rule' })}
      </Button>
    </>
  );
}

function ShelfListRow({
  shelf,
  onEdit,
  onDelete,
}: {
  readonly shelf: LibrarySavedView;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) {
  const { t } = useLingui();
  const ruleCount = shelf.predicate.rules.length;
  const matchSummary =
    shelf.predicate.match === 'all'
      ? t({ id: 'library.shelves.matchAll', message: 'All rules' })
      : t({ id: 'library.shelves.matchAny', message: 'Any rule' });
  const ruleSummary = t({
    id: 'library.shelves.ruleCount',
    message: plural(ruleCount, { one: '# rule', other: '# rules' }),
  });
  return (
    <DividedRow layout="inline">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium break-words text-foreground">{shelf.name}</span>
        <span className="text-sm text-muted-foreground">
          {ruleCount === 0
            ? t({ id: 'library.shelves.allTitles', message: 'Every library title' })
            : `${matchSummary} · ${ruleSummary}`}
        </span>
      </div>
      <div className="flex items-center gap-0.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t({
            id: 'library.shelves.editAria',
            comment: 'Shelf name follows.',
            message: `Edit ${shelf.name}`,
          })}
          onClick={onEdit}
        >
          <Pencil aria-hidden className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t({
            id: 'library.shelves.deleteAria',
            comment: 'Shelf name follows.',
            message: `Delete ${shelf.name}`,
          })}
          onClick={onDelete}
        >
          <Trash2 aria-hidden className="size-4" />
        </Button>
      </div>
    </DividedRow>
  );
}

interface PageState {
  readonly editorKey: number | undefined;
  readonly editingShelf: LibrarySavedView | undefined;
  readonly deletingId: LibraryViewId | undefined;
  readonly deletingBusy: boolean;
  readonly error: string | undefined;
}

const pageReducer = (state: PageState, patch: Partial<PageState>): PageState => ({
  ...state,
  ...patch,
});

export function ShelvesSettingsPage(props: ShelvesSettingsPageProps) {
  return (
    <LocaleScope>
      <LocalizedShelvesSettingsPage {...props} />
    </LocaleScope>
  );
}

function LocalizedShelvesSettingsPage({
  shelves,
  categories,
  providers,
  isLoading,
  isError,
  onRetryLoad,
  onCreate,
  onUpdate,
  onDelete,
  onPreview,
}: ShelvesSettingsPageProps) {
  const { t } = useLingui();
  const sequence = useRef(0);
  const [state, dispatch] = useStateReducer(pageReducer, {
    editorKey: undefined,
    editingShelf: undefined,
    deletingId: undefined,
    deletingBusy: false,
    error: undefined,
  });
  const title = t({ id: 'settings.nav.shelves', message: 'Smart shelves' });
  const description = t({
    id: 'library.shelves.description',
    message:
      'Rule-based library shelves that update automatically as your library changes. They stay on this device and are included in backups.',
  });
  const newShelfLabel = t({ id: 'library.shelves.new', message: 'New shelf' });
  const openCreate = (): void => {
    sequence.current += 1;
    dispatch({ editorKey: sequence.current, editingShelf: undefined, error: undefined });
  };

  if (isLoading) {
    return (
      <PageContainer variant="read">
        <section aria-label={title} className="flex flex-col gap-4">
          <PageHeader title={title} description={description} />
          <LoadingState type="sections" count={1} />
        </section>
      </PageContainer>
    );
  }

  if (isError || shelves === undefined) {
    return (
      <PageContainer variant="read">
        <section aria-label={title}>
          <ErrorState
            title={t({ id: 'library.shelves.loadError', message: 'Could not load smart shelves' })}
            message={t({
              id: 'library.shelves.loadErrorMessage',
              message: 'Local shelf data failed to load. Try again in a moment.',
            })}
            {...(onRetryLoad === undefined ? {} : { onRetry: onRetryLoad })}
          />
        </section>
      </PageContainer>
    );
  }

  const deleting = shelves.find((shelf) => shelf.id === state.deletingId);
  const closeEditor = (): void =>
    dispatch({ editorKey: undefined, editingShelf: undefined, error: undefined });
  const openEdit = (shelf: LibrarySavedView): void => {
    sequence.current += 1;
    dispatch({ editorKey: sequence.current, editingShelf: shelf, error: undefined });
  };
  const confirmDelete = (): void => {
    if (deleting === undefined) return;
    dispatch({ deletingBusy: true, error: undefined });
    onDelete(deleting.id).then(
      () => dispatch({ deletingId: undefined, deletingBusy: false, error: undefined }),
      (error: unknown) => {
        dispatch({
          deletingId: undefined,
          deletingBusy: false,
          error: actionFailureMessage(
            error,
            t({ id: 'library.shelves.deleteError', message: 'Could not delete the shelf.' }),
          ),
        });
      },
    );
  };

  return (
    <PageContainer variant="read">
      <section aria-label={title} className="flex flex-col gap-4">
        <PageHeader
          title={title}
          description={description}
          actions={
            <Button type="button" onClick={openCreate}>
              <Plus aria-hidden className="size-4" />
              {newShelfLabel}
            </Button>
          }
        />

        {state.error === undefined ? null : (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}

        {shelves.length === 0 ? (
          <EmptyState
            type="no-results"
            title={t({ id: 'library.shelves.emptyListTitle', message: 'No smart shelves yet' })}
            description={t({
              id: 'library.shelves.emptyListDescription',
              message: 'Create a shelf to group titles by rules like unread chapters or favorites.',
            })}
            action={{ label: newShelfLabel, onClick: openCreate }}
          />
        ) : (
          <SettingsSection title={t({ id: 'library.shelves.listTitle', message: 'Your shelves' })}>
            <DividedList>
              {shelves.map((shelf) => (
                <ShelfListRow
                  key={shelf.id}
                  shelf={shelf}
                  onEdit={() => openEdit(shelf)}
                  onDelete={() => dispatch({ deletingId: shelf.id, error: undefined })}
                />
              ))}
            </DividedList>
          </SettingsSection>
        )}
      </section>

      {state.editingShelf !== undefined || state.editorKey !== undefined ? (
        <ShelfEditorDialog
          key={state.editorKey}
          shelf={state.editingShelf}
          categories={categories}
          providers={providers}
          onClose={closeEditor}
          onSaved={closeEditor}
          onSubmit={(input) => {
            if (state.editingShelf === undefined) return onCreate(input);
            return onUpdate(state.editingShelf.id, input);
          }}
          {...(onPreview === undefined ? {} : { onPreview })}
        />
      ) : null}

      <ConfirmDestructiveDialog
        open={deleting !== undefined}
        title={
          deleting === undefined
            ? ''
            : t({
                id: 'library.shelves.deleteTitle',
                comment: 'Shelf name between curly quotes; removes the shelf.',
                message: `Delete “${deleting.name}”?`,
              })
        }
        description={t({
          id: 'library.shelves.deleteDescription',
          message:
            'This removes the smart shelf from this device. Your library titles stay where they are.',
        })}
        cancelLabel={t({ id: 'sync.cancel', message: 'Cancel' })}
        actionLabel={t({ id: 'library.shelves.deleteConfirm', message: 'Delete shelf' })}
        pendingLabel={t({ id: 'library.savedViews.deletePending', message: 'Deleting…' })}
        isPending={state.deletingBusy}
        onOpenChange={(next) => {
          if (!next && !state.deletingBusy) dispatch({ deletingId: undefined });
        }}
        onConfirm={confirmDelete}
      />
    </PageContainer>
  );
}
