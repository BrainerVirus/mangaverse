import { create } from 'zustand';
import type { MangaId } from '@app/shared';

interface PendingMembership {
  readonly inLibrary: boolean;
  /** Which tap set it, so an older save that finishes late never clears a newer tap. */
  readonly tap: number;
}

interface LibraryMembershipState {
  readonly pending: ReadonlyMap<MangaId, PendingMembership>;
}

/**
 * What the reader just chose with a heart, until the library data says the same. The library
 * page (host collections) and Discover/Search (query cache) refresh at different speeds; reading
 * this first is what lets every heart change in the same frame as the tap.
 */
const useLibraryMembershipStore = create<LibraryMembershipState>(() => ({
  pending: new Map(),
}));

let taps = 0;

/** Shows the chosen membership now; the returned function hands the heart back to the data. */
export function holdMembership(mangaId: MangaId, inLibrary: boolean): () => void {
  taps += 1;
  const tap = taps;
  useLibraryMembershipStore.setState(({ pending }) => ({
    pending: new Map(pending).set(mangaId, { inLibrary, tap }),
  }));
  return () => {
    useLibraryMembershipStore.setState((state) => {
      if (state.pending.get(mangaId)?.tap !== tap) return state;
      const pending = new Map(state.pending);
      pending.delete(mangaId);
      return { pending };
    });
  };
}

/** The membership to draw: the reader's pending choice, else what the data says. */
export function useLibraryMembership(mangaId: MangaId, saved: boolean): boolean {
  return useLibraryMembershipStore((state) => state.pending.get(mangaId)?.inLibrary ?? saved);
}
