import { createContext, useContext, type ReactNode } from 'react';
import type { LibraryEntry, MangaId } from '@app/shared';

type LibraryEntriesIndex = ReadonlyMap<MangaId, LibraryEntry>;

const LibraryEntriesContext = createContext<LibraryEntriesIndex | undefined>(undefined);

/** The page's library-entry index, so a result card can offer in-library quick actions. */
export function LibraryEntriesProvider({
  entries,
  children,
}: {
  readonly entries: LibraryEntriesIndex | undefined;
  readonly children: ReactNode;
}) {
  return <LibraryEntriesContext value={entries}>{children}</LibraryEntriesContext>;
}

export function useLibraryEntryForManga(mangaId: MangaId): LibraryEntry | undefined {
  return useContext(LibraryEntriesContext)?.get(mangaId);
}
