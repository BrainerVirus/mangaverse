import { useRef } from 'react';
import { useStateReducer, notify } from '@app/design-system';
import { msg } from '@lingui/core/macro';
import type { QueryClient } from '@tanstack/react-query';
import { type LibraryCategory, type LibraryEntry, type MangaIdentity } from '@app/shared';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { i18n } from '@/i18n/runtime';
import { useDownloadEngine } from '@/features/downloads/downloads-provider.js';
import { fetchNextUnreadChapter } from '@/features/library/fetch-manga-detail.js';
import { markTitleChaptersRead } from '@/features/library/library-actions.js';
import { libraryQueryKeys } from '@/features/library/query-keys.js';
import { localizeLibraryStatus } from '@/features/library/status-labels.js';
import type { LibraryOrganizationAction } from '@/features/library/types.js';
import { ConfirmRemoveFromLibraryDialog } from '@/features/library/components/ConfirmRemoveFromLibraryDialog.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import { createLibraryOrganizationMutationOptions } from '../../queries/library-mutation-options.js';
import { runSourceAction } from '../../lib/manga-source.js';
import { shareTitle } from '../../lib/share-title.js';
import { feedback } from '../../lib/app-feedback.js';
import { saveFeedback } from '../../lib/feedback.js';
import { CARD_ACTION, statusFromCardAction } from './card-menu.js';
import { setLibraryMembership } from './library-membership.js';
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
  /** Resumes or starts reading the title from its held-title menu. */
  readonly onContinueReading?: (manga: MangaIdentity, entry: LibraryEntry) => void;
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

function shareUrlForManga(manga: MangaIdentity, entry?: LibraryEntry): string | undefined {
  const activeId =
    entry?.activeProviderMappingId ??
    manga.preferredChapterSourceId ??
    manga.defaultProviderMappingId;
  const mapping =
    manga.providerMappings.find((candidate) => candidate.id === activeId) ??
    manga.providerMappings.find((candidate) => candidate.providerUrl !== undefined);
  if (mapping?.providerUrl !== undefined) return mapping.providerUrl;
  const location = globalThis.location as Location | undefined;
  return location === undefined ? undefined : `${location.origin}/manga/${manga.id}`;
}

/**
 * The shared card quick-action runner: menu clicks land here from Library, Search and
 * Discover, run the existing mutation/download/organization paths, announce the outcome,
 * and own the page's one categories dialog and remove confirmation.
 */
export function useMangaCardActions(options: UseMangaCardActionsOptions): MangaCardActions {
  const { db, queryClient, categories, onOrganize, onContinueReading } = options;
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

  /** Heart, menu and confirmed removal all save the same way: at once, with Undo. */
  function setMembership(manga: MangaIdentity, inLibrary: boolean): void {
    if (db === null) return;
    setLibraryMembership({ db, queryClient, manga, inLibrary });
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

  function markAsRead(manga: MangaIdentity): void {
    if (db === null) return;
    void markTitleChaptersRead(db, manga.id).then(
      (result) => {
        if (!result.ok) {
          feedback.onFailure(result.error, {
            source: 'card.markAsRead',
            feedback: saveFeedback(
              i18n._(msg({ id: 'library.updateError', message: 'Could not update your library.' })),
            ).feedback,
          });
          return;
        }
        void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
        void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.detail(manga.id) });
        notify.success(i18n._(msg({ id: 'mangaCard.markedAsRead', message: 'Marked as read' })));
      },
      (error: unknown) => {
        feedback.onFailure(error, {
          source: 'card.markAsRead',
          feedback: saveFeedback(
            i18n._(msg({ id: 'library.updateError', message: 'Could not update your library.' })),
          ).feedback,
        });
      },
    );
  }

  function runAction(manga: MangaIdentity, action: string, entry?: LibraryEntry): void {
    if (runSourceAction(manga, action)) return;
    if (action === CARD_ACTION.open) return;
    if (action === CARD_ACTION.share) {
      const url = shareUrlForManga(manga, entry);
      if (url !== undefined) shareTitle({ title: manga.canonicalTitle, url });
      return;
    }
    if (action === CARD_ACTION.quickLook) {
      useQuickLookStore.getState().open({
        mangaId: manga.id,
        ...(entry === undefined ? {} : { entryId: entry.id }),
        manga,
      });
      return;
    }
    if (action === CARD_ACTION.addToLibrary) {
      setMembership(manga, true);
      return;
    }
    if (action === CARD_ACTION.unheart) {
      setMembership(manga, false);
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
    if (action === CARD_ACTION.continueReading) {
      onContinueReading?.(manga, entry);
      return;
    }
    if (action === CARD_ACTION.markAsRead) {
      markAsRead(manga);
      return;
    }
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
              setMembership(target, false);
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
