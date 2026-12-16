import { create } from 'zustand';

interface ShortcutsHelpState {
  isOpen: boolean;
  /** Set when a palette command asks for the dialog; it opens after the palette leaves. */
  pending: boolean;
}

interface ShortcutsHelpActions {
  open: () => void;
  close: () => void;
  requestOpen: () => void;
  flushPending: () => void;
}

type ShortcutsHelpStore = ShortcutsHelpState & ShortcutsHelpActions;

export const useShortcutsHelpStore = create<ShortcutsHelpStore>((set) => ({
  isOpen: false,
  pending: false,
  open: () => set({ isOpen: true, pending: false }),
  close: () => set({ isOpen: false }),
  requestOpen: () => set({ pending: true }),
  flushPending: () => set((state) => (state.pending ? { pending: false, isOpen: true } : state)),
}));
