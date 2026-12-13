import { create } from 'zustand';

// Always start with a stable SSR/client default; layout chrome uses CSS breakpoints.
const initialDeviceLayout = 'desktop' as const;

/**
 * DESIGN.md §6 screen classes, the same edges as the `--breakpoint-tablet` (37.5rem) and
 * `--breakpoint-desktop` (68.75rem) theme tokens the shell's CSS switches on.
 */
export const SCREEN_CLASS_MIN_WIDTH = { tablet: 600, desktop: 1100 } as const;

export function detectDeviceLayout(): 'desktop' | 'tablet' | 'mobile' {
  if (typeof window === 'undefined') return 'desktop';
  const width = window.innerWidth;
  if (width >= SCREEN_CLASS_MIN_WIDTH.desktop) return 'desktop';
  if (width >= SCREEN_CLASS_MIN_WIDTH.tablet) return 'tablet';
  return 'mobile';
}

interface LayoutState {
  sidebarOpen: boolean;
  sidebarExpanded: boolean;
  deviceLayout: 'desktop' | 'tablet' | 'mobile';
  readerChromeVisible: boolean;
  /** The tablet rail's full-navigation overlay sheet. */
  navSheetOpen: boolean;
}

interface LayoutActions {
  toggleSidebar: () => void;
  toggleSidebarExpand: () => void;
  setDeviceLayout: (layout: 'desktop' | 'tablet' | 'mobile') => void;
  toggleReaderChrome: () => void;
  setReaderChrome: (visible: boolean) => void;
  setNavSheetOpen: (open: boolean) => void;
}

type LayoutStore = LayoutState & LayoutActions;

export const useLayoutStore = create<LayoutStore>((set) => ({
  sidebarOpen: true,
  sidebarExpanded: true,
  deviceLayout: initialDeviceLayout,
  readerChromeVisible: true,
  navSheetOpen: false,
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  toggleSidebarExpand: () => set((state) => ({ sidebarExpanded: !state.sidebarExpanded })),
  // Returning the same state skips zustand's notify, so a resize storm only
  // reaches subscribers when the breakpoint actually changes.
  setDeviceLayout: (layout) =>
    set((state) => (state.deviceLayout === layout ? state : { deviceLayout: layout })),
  toggleReaderChrome: () => set((state) => ({ readerChromeVisible: !state.readerChromeVisible })),
  setReaderChrome: (visible) => set({ readerChromeVisible: visible }),
  setNavSheetOpen: (open) => set({ navSheetOpen: open }),
}));
