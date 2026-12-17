import { useRef } from 'react';
import { useStateReducer, notify } from '@app/design-system';
import { msg } from '@lingui/core/macro';
import type { QueryClient } from '@tanstack/react-query';
import {
  toLibraryEntryId,
  type LibraryCategory,
  type LibraryEntry,
  type MangaIdentity,
} from '@app/shared';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { i18n } from '@/i18n/runtime';
import { useDownloadEngine } from '@/features/downloads/downloads-provider.js';
import { fetchNextUnreadChapter } from '@/features/library/fetch-manga-detail.js';
import { localizeLibraryStatus } from '@/features/library/status-labels.js';
import type { LibraryOrganizationAction } from '@/features/library/types.js';
import { ConfirmRemoveFromLibraryDialog } from '@/features/library/components/ConfirmRemoveFromLibraryDialog.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import {
  createAddToLibraryMutationOptions,
  createLibraryOrganizationMutationOptions,
  createRemoveFromLibraryMutationOptions,
} from '../../queries/library-mutation-options.js';
import { runSourceAction } from '../../lib/manga-source.js';
import { feedback } from '../../lib/app-feedback.js';
import { saveFeedback } from '../../lib/feedback.js';
import { CARD_ACTION, statusFromCardAction } from './card-menu.js';
import { EntryCategoriesDialog } from './EntryCategoriesDialog.js';

export interface UseMangaCardActionsOptions {
  readonly db: LocalDataHandle | null;
  readonly queryClient: QueryClient;
  readonly categories?: readonly LibraryCategory[];
  /**
   * The library page's optimistic organizer (status/favorite patch the live grid);
   * omitted for Search/Discover, where the organization mutation option is used.
   */
  readonly onOrganize?: (action: LibraryOrganizationAction) => Promise<void>;
}

interface DialogTarget {
  readonly manga: MangaIdentity;
  readonly entry: LibraryEntry;
}

export interface MangaCardActions {
  readonly runAction: (manga: MangaIdentity, action: string, entry?: LibraryEntry) => void;
  /** Mount once beside the page: the single-title categories and remove confirmations. */
  readonly dialogs: React.ReactNode;
}

function reportDownloadFailure(error: unknown): void {
  feedback.onFailure(error, {
    source: 'card.downloadNextUnread',
    feedback: saveFeedback(
      i18n._(
        msg({
          id: 'mangaCard.downloadNextUnreadError',
          message: 'Could not download the next unread chapter.',
        }),
      ),
    ).feedback,
  });
}

/**
 * The shared card quick-action runner: menu clicks land here from Library, Search and
 * Discover, run the existing mutation/download/organization paths, announce the outcome,
 * and own the page's one categories dialog and remove confirmation.
 */
export function useMangaCardActions(options: UseMangaCardActionsOptions): MangaCardActions {
  const { db, queryClient, categories, onOrganize } = options;
  const downloadEngine = useDownloadEngine();
  const downloadPending = useRef(false);
  const [categoryTarget, setCategoryTarget] = useStateReducer<
    DialogTarget | null,
    DialogTarget | null
  >((_, next) => next, null);
  const [removeTarget, setRemoveTarget] = useStateReducer<
    MangaIdentity | null,
    MangaIdentity | null
  >((_, next) => next, null);

  function runOrganize(action: LibraryOrganizationAction): Promise<void> {
    if (onOrganize !== undefined) return onOrganize(action);
    if (db === null) {
      return Promise.reject(
        new Error(
          i18n._(msg({ id: 'library.dbNotReady', message: 'Local database is not ready.' })),
        ),
      );
    }
    const mutation = queryClient
      .getMutationCache()
      .build(queryClient, createLibraryOrganizationMutationOptions(db, queryClient));
    return mutation.execute(action).then(() => undefined);
  }

  function runRemove(manga: MangaIdentity): void {
    if (db === null) return;
    const mutation = queryClient
      .getMutationCache()
      .build(queryClient, createRemoveFromLibraryMutationOptions(db, queryClient, manga.id));
    void mutation.execute(undefined).catch(() => undefined);
  }

  function addToLibrary(manga: MangaIdentity): void {
    if (db === null) return;
    // The snapshot lets a provider-only result persist its manga identity before the entry.
    const mutation = queryClient
      .getMutationCache()
      .build(queryClient, createAddToLibraryMutationOptions(db, queryClient, manga.id, manga));
    void mutation.execute(toLibraryEntryId(globalThis.crypto.randomUUID())).catch(() => undefined);
  }

  function toggleFavorite(entry: LibraryEntry): void {
    const favorite = !entry.favorite;
    void runOrganize({
      type: 'set_entries_favorite',
      entryIds: [entry.id],
      favorite,
    }).then(
      () => {
        notify.success(
          favorite
            ? i18n._(msg({ id: 'mangaCard.favoriteAdded', message: 'Added to favorites' }))
            : i18n._(msg({ id: 'mangaCard.favoriteRemoved', message: 'Removed from favorites' })),
        );
      },
      () => undefined,
    );
  }

  function setStatus(
    entry: LibraryEntry,
    status: NonNullable<ReturnType<typeof statusFromCardAction>>,
  ): void {
    const label = localizeLibraryStatus(i18n, status);
    void runOrganize({
      type: 'set_entries_status',
      entryIds: [entry.id],
      status,
    }).then(
      () => {
        notify.success(
          i18n._(
            msg({
              id: 'mangaCard.statusUpdated',
              comment: 'Status change toast; the localized status name follows.',
              message: `Status set to ${label}`,
            }),
          ),
        );
      },
      () => undefined,
    );
  }

  function downloadNextUnread(manga: MangaIdentity): void {
    if (downloadPending.current) return;
    if (db === null) {
      reportDownloadFailure(
        new Error(
          i18n._(msg({ id: 'library.dbNotReady', message: 'Local database is not ready.' })),
        ),
      );
      return;
    }
    downloadPending.current = true;
    const finish = (): void => {
      downloadPending.current = false;
    };
    void fetchNextUnreadChapter(db, manga.id)
      .then(async (chapter) => {
        if (chapter === undefined) {
          finish();
          return;
        }
        if (downloadEngine === null) {
          finish();
          throw new Error(
            i18n._(
              msg({
                id: 'mangaCard.downloadNextUnreadUnavailable',
                message: 'Downloads are still starting up.',
              }),
            ),
          );
        }
        await downloadEngine.enqueue(chapter.id);
        finish();
        notify.success(
          i18n._(
            msg({
              id: 'mangaCard.downloadNextUnreadQueued',
              comment: 'Download queued toast; chapter number follows.',
              message: `Downloading chapter ${chapter.index}`,
            }),
          ),
        );
      })
      .catch((error: unknown) => {
        finish();
        reportDownloadFailure(error);
      });
  }

  function runAction(manga: MangaIdentity, action: string, entry?: LibraryEntry): void {
    if (runSourceAction(manga, action)) return;
    if (action === CARD_ACTION.open) return;
    if (action === CARD_ACTION.quickLook) {
      useQuickLookStore.getState().open({
        mangaId: manga.id,
        ...(entry === undefined ? {} : { entryId: entry.id }),
        manga,
      });
      return;
    }
    if (action === CARD_ACTION.addToLibrary) {
      addToLibrary(manga);
      return;
    }
    if (action === CARD_ACTION.downloadNextUnread) {
      downloadNextUnread(manga);
      return;
    }
    if (action === CARD_ACTION.removeFromLibrary) {
      setRemoveTarget(manga);
      return;
    }
    if (entry === undefined) return;
    if (action === CARD_ACTION.toggleFavorite) {
      toggleFavorite(entry);
      return;
    }
    const status = statusFromCardAction(action);
    if (status !== undefined) {
      setStatus(entry, status);
      return;
    }
    if (action === CARD_ACTION.categories) {
      setCategoryTarget({ manga, entry });
    }
  }

  const dialogs =
    categoryTarget === null && removeTarget === null ? null : (
      <>
        {removeTarget !== null ? (
          <ConfirmRemoveFromLibraryDialog
            open
            mangaTitle={removeTarget.canonicalTitle}
            onOpenChange={(open) => {
              if (!open) setRemoveTarget(null);
            }}
            onConfirm={() => {
              const target = removeTarget;
              setRemoveTarget(null);
              runRemove(target);
            }}
          />
        ) : null}
        {categoryTarget !== null ? (
          <EntryCategoriesDialog
            key={`${categoryTarget.entry.id}:${categoryTarget.entry.categoryIds.join(',')}`}
            open
            categories={categories ?? []}
            selectedCategoryIds={categoryTarget.entry.categoryIds}
            onOpenChange={(open) => {
              if (!open) setCategoryTarget(null);
            }}
            onSave={(categoryIds) =>
              runOrganize({
                type: 'set_entry_categories',
                entryIds: [categoryTarget.entry.id],
                categoryIds,
              })
            }
          />
        ) : null}
      </>
    );

  return { runAction, dialogs };
}
