import { create } from 'zustand';
import type { LibraryEntryId, MangaId, MangaIdentity } from '@app/shared';

/** What the grid hands Quick Look: the target id, its library entry (optional) and its card snapshot. */
export interface QuickLookTarget {
  readonly mangaId: MangaId;
  readonly entryId?: LibraryEntryId;
  /** The card's identity, so a provider-only result can preview before any local row exists. */
  readonly manga?: MangaIdentity;
}

interface QuickLookState {
  target: QuickLookTarget | null;
}

interface QuickLookActions {
  open: (target: QuickLookTarget) => void;
  toggle: (target: QuickLookTarget) => void;
  close: () => void;
  /** Moves the preview to another focused card, only while Quick Look is open. */
  follow: (target: QuickLookTarget) => void;
}

type QuickLookStore = QuickLookState & QuickLookActions;

function sameTarget(current: QuickLookTarget | null, next: QuickLookTarget): boolean {
  return current !== null && current.mangaId === next.mangaId;
}

/**
 * Grid-context title preview state. Session-only (never persisted): the page that owns
 * a grid mounts the host, and route changes close the pane.
 */
export const useQuickLookStore = create<QuickLookStore>((set) => ({
  target: null,
  open: (target) => set((state) => (sameTarget(state.target, target) ? state : { target })),
  toggle: (target) =>
    set((state) => (sameTarget(state.target, target) ? { target: null } : { target })),
  close: () => set((state) => (state.target === null ? state : { target: null })),
  follow: (target) =>
    set((state) => {
      if (state.target === null || sameTarget(state.target, target)) return state;
      return { target };
    }),
}));
