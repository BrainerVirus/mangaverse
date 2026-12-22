import { msg } from '@lingui/core/macro';
import { notify } from '@app/design-system';
import { toLibraryEntryId, type LibraryEntry, type MangaId, type MangaIdentity } from '@app/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { i18n } from '@/i18n/runtime';
import { libraryQueryKeys } from '@/features/library/query-keys.js';
import { feedback } from '../../lib/app-feedback.js';
import { saveFeedback } from '../../lib/feedback.js';
import { holdMembership } from '@/stores/useLibraryMembershipStore.js';
import {
  createAddToLibraryMutationOptions,
  createRemoveFromLibraryMutationOptions,
  createRestoreToLibraryMutationOptions,
} from '../../queries/library-mutation-options.js';

/** The save starts with a read; if that fails nothing was written, and the reader hears why. */
function reportReadFailure(error: unknown): void {
  feedback.onFailure(error, {
    source: 'card.libraryMembership',
    feedback: saveFeedback(
      i18n._(msg({ id: 'library.updateError', message: 'Could not update your library.' })),
    ).feedback,
  });
}

/** Saves per title run one after another, so a quick tap, tap, Undo ends where the reader did. */
const queues = new Map<MangaId, Promise<unknown>>();

/** The library list reloads a moment after a write (`RELOAD_DELAY_MS`); outlast it. */
const SETTLE_MS = 600;

export interface SetLibraryMembershipInput {
  readonly db: LocalDataHandle;
  readonly queryClient: QueryClient;
  readonly manga: MangaIdentity;
  readonly inLibrary: boolean;
}

interface Undo {
  /** The entry the undone removal took out, once that save has run. */
  readonly removed: () => LibraryEntry | undefined;
}

/**
 * The one way a card saves or removes a title: the heart changes now, a toast offers Undo, and
 * the save follows. A failed save turns the heart back and says why (the mutation's own failure
 * toast). Undoing a removal restores the whole entry, not a fresh one.
 */
export function setLibraryMembership(input: SetLibraryMembershipInput, undo?: Undo): void {
  const { db, queryClient, manga, inLibrary } = input;
  const release = holdMembership(manga.id, inLibrary);
  let removed: LibraryEntry | undefined;

  const save = async (): Promise<void> => {
    const current = await import('@/data/library-repository')
      .then(({ getLibraryEntryForManga }) => getLibraryEntryForManga(db, manga.id))
      .catch((error: unknown) => {
        reportReadFailure(error);
        throw error;
      });
    const cache = queryClient.getMutationCache();
    if (!inLibrary) {
      if (current === undefined) return;
      removed = current;
      await cache
        .build(queryClient, createRemoveFromLibraryMutationOptions(db, queryClient, manga.id))
        .execute(undefined);
      return;
    }
    if (current !== undefined) return;
    const snapshot = undo?.removed();
    if (snapshot !== undefined) {
      await cache
        .build(queryClient, createRestoreToLibraryMutationOptions(db, queryClient))
        .execute(snapshot);
      return;
    }
    await cache
      .build(
        queryClient,
        createAddToLibraryMutationOptions(db, queryClient, manga.id, manga, { announce: false }),
      )
      .execute(toLibraryEntryId(globalThis.crypto.randomUUID()));
  };

  const saving = (queues.get(manga.id) ?? Promise.resolve()).then(save);
  const settled = saving.then(
    async () => {
      await queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
      setTimeout(release, SETTLE_MS);
    },
    () => {
      notify.dismissUndoable(manga.id);
      release();
    },
  );
  const tail = saving.catch(() => undefined);
  queues.set(manga.id, tail);
  void settled.finally(() => {
    if (queues.get(manga.id) === tail) queues.delete(manga.id);
  });

  if (undo !== undefined) return;
  notify.undoable({
    key: manga.id,
    message: inLibrary
      ? i18n._(msg({ id: 'library.added', message: 'Added to library' }))
      : i18n._(msg({ id: 'library.removed', message: 'Removed from library' })),
    undoLabel: i18n._(msg({ id: 'feedback.undo', message: 'Undo' })),
    onUndo: () =>
      setLibraryMembership({ ...input, inLibrary: !inLibrary }, { removed: () => removed }),
  });
}
