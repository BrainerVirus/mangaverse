import { create } from 'zustand';

interface IncognitoState {
  /** When true, opening chapters and turning pages record neither history nor progress. */
  readonly enabled: boolean;
}

interface IncognitoActions {
  readonly setEnabled: (enabled: boolean) => void;
  readonly toggle: () => void;
}

type IncognitoStore = IncognitoState & IncognitoActions;

/**
 * Session-only private reading toggle (#764). Kept in memory rather than SQLite
 * or synced settings so private reading state never leaves the active session.
 */
export const useIncognitoStore = create<IncognitoStore>((set) => ({
  enabled: false,
  setEnabled: (enabled) => set({ enabled }),
  toggle: () => set((state) => ({ enabled: !state.enabled })),
}));
