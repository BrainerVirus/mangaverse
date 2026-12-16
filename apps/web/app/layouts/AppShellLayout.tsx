import { useEffect } from 'react';
import { useLayoutStore, detectDeviceLayout } from '../stores/useLayoutStore.js';
import { useCommandPaletteStore } from '../stores/useCommandPaletteStore.js';
import {
  isModalDialogOpen,
  isShellShortcutContextBlocked,
  isSidebarToggleShortcut,
} from '../lib/shell-shortcuts.js';
import { DesktopSidebar } from '../components/shell/DesktopSidebar.js';
import { TabletRail } from '../components/shell/TabletRail.js';
import { MobileBottomNav } from '../components/shell/MobileBottomNav.js';
import { AnimatedRouteOutlet } from '../components/shell/AnimatedRouteOutlet.js';
import { AppNotices } from '../components/AppNotices.js';
import { AmbientBackdrop } from '@app/design-system';

export function AppShellLayout({ children }: { children: React.ReactNode }) {
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar);
  const setDeviceLayout = useLayoutStore((s) => s.setDeviceLayout);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-viewport: the device layout is detected from the browser's viewport on mount and on resize; window is an external system and the initial read must happen after hydration to match the server markup.
  useEffect(() => {
    setDeviceLayout(detectDeviceLayout());

    const handleResize = () => {
      setDeviceLayout(detectDeviceLayout());
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [setDeviceLayout]);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-window-keydown: Cmd/Ctrl+B is a window-level shortcut; binding it to a focused element would drop it whenever focus sits outside the shell.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isSidebarToggleShortcut(e)) return;
      if (
        isShellShortcutContextBlocked({
          paletteOpen: useCommandPaletteStore.getState().isOpen,
          navSheetOpen: useLayoutStore.getState().navSheetOpen,
          modalOpen: isModalDialogOpen(),
          target: e.target,
        })
      )
        return;
      e.preventDefault();
      toggleSidebar();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebar]);

  return (
    <div
      data-app-shell
      className="relative flex overflow-hidden max-tablet:flex-col max-tablet:overflow-visible"
    >
      <AmbientBackdrop />
      {/* The skip link and the title bar come before the shell, in AppLayout. */}
      {/* DESIGN.md §6: one of the rail, the compact tablet rail and the bottom bar shows per screen class. */}
      <DesktopSidebar />
      <TabletRail />
      {/* `min-w-0` keeps a wide child from widening the shell's flex row; the
          content column then scrolls instead of pushing the page sideways.
          This column, not the window, is the scroll container, so the router
          restores it on Back through `data-scroll-restoration-id`. The reader
          has its own layout and scroll, so it is never tagged. */}
      <main
        id="main-content"
        tabIndex={-1}
        data-app-nav-offset
        data-scroll-restoration-id="app-main"
        className="scroll-fade-overlay-y min-w-0 flex-1 overflow-auto outline-none"
      >
        <AppNotices />
        <AnimatedRouteOutlet>{children}</AnimatedRouteOutlet>
      </main>
      <MobileBottomNav />
    </div>
  );
}
