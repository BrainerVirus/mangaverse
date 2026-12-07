import { create } from 'zustand';

interface CommandPaletteState {
  isOpen: boolean;
  query: string;
}

interface CommandPaletteActions {
  open: () => void;
  close: () => void;
  toggle: () => void;
  setQuery: (q: string) => void;
}

type CommandPaletteStore = CommandPaletteState & CommandPaletteActions;

// The highlighted command is the command behavior's own state (arrow keys,
// pointer, typing); the store holds only what the shell drives from outside.
export const useCommandPaletteStore = create<CommandPaletteStore>((set) => ({
  isOpen: false,
  query: '',
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false, query: '' }),
  toggle: () => set((state) => ({ isOpen: !state.isOpen })),
  setQuery: (q) => set({ query: q }),
}));
