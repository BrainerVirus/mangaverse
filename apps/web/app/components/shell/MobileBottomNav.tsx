import { useState } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { Menu } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  GlassSurface,
  cn,
} from '@app/design-system';
import { isNavActive, mobileMoreItems, mobileTabs } from './nav-items.js';
import { SheetNavLinks } from './SheetNavLinks.js';
import { useSheetNavigation } from './use-sheet-navigation.js';

/**
 * One tab cell: a 56px column whose icon pill and 12px label fit the bar's
 * `h-14` row (DESIGN.md §4 keeps text on glass at 12px or more). The focus
 * ring is inset so the bar's edges never clip it.
 */
const TAB_CLASS =
  'flex min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 rounded-control px-1 py-1 type-meta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

/** The icon's pill: the same box on every tab, so marking one active never shifts it. */
const TAB_INDICATOR_CLASS = 'flex h-7 w-12 shrink-0 items-center justify-center rounded-badge';

/** The phone's bottom tab bar and its "More" sheet; below the tablet class only (DESIGN.md §6). */
export function MobileBottomNav() {
  const [sheetOpen, setSheetOpen] = useState(false);
  const currentPath = useRouterState({ select: (state) => state.location.pathname });
  const { changeOpen, onOpenChangeComplete, closeThenNavigate, dropPickOnUnmount } =
    useSheetNavigation(setSheetOpen, 'mobile-nav.more-sheet');

  return (
    <>
      <Sheet open={sheetOpen} onOpenChange={changeOpen} onOpenChangeComplete={onOpenChangeComplete}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>More</SheetTitle>
            <SheetDescription>Navigate to secondary MangaVerse tools.</SheetDescription>
          </SheetHeader>
          {/* The sheet's panel already spaces its children 16px apart; a wrapper
              margin on top of that doubled the gap under the header. */}
          <SheetNavLinks
            items={mobileMoreItems}
            currentPath={currentPath}
            onNavigate={closeThenNavigate}
          />
        </SheetContent>
      </Sheet>

      {/* A flush native-style tab bar: its background reaches every edge and the
          bottom corners stay square. `GlassSurface` always carries `rounded-glass`,
          which cn does not merge away, so the bar tags itself and the theme's
          unlayered `[data-mobile-bottom-nav]` rule squares the corners and draws
          the top hairline. It is anchored to the shell, whose height is the small
          viewport, so Safari's bottom bar cannot cover it (#485). It sits on the chrome
          plane (z-40, as the desktop sidebar): every modal layer is z-50 and portals ahead
          of the app root in the body, so an equal z-index let the bar paint over a dialog's
          scrim and over the footer of a phone drawer. */}
      <GlassSurface
        level="thick"
        edge={false}
        data-mobile-bottom-nav=""
        className="absolute bottom-0 left-0 right-0 z-40 min-h-14 tablet:hidden"
      >
        <nav ref={dropPickOnUnmount} aria-label="Primary" className="h-full safe-area-bottom">
          {/* Equal-width tabs: five `flex-1 basis-0` items share the bar, so the
              longest label truncates instead of pushing the row past 320px. */}
          <div className="safe-area-x flex h-14 items-stretch">
            {mobileTabs.map((item) => {
              const { label, to, icon: Icon } = item;
              const isActive = isNavActive(currentPath, item);
              return (
                <Link
                  key={to}
                  to={to}
                  aria-label={label}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    TAB_CLASS,
                    // DESIGN.md §3.5: labels sit on thick glass, so their muted tone is the
                    // glass token, not `--muted-foreground` (which falls under 4.5:1 over
                    // white imagery in dark mode).
                    isActive ? 'font-semibold text-foreground' : 'text-glass-muted-foreground',
                  )}
                >
                  {/* The active tab is marked by shape, not only ink: the theme's
                      `--edge` outlines a selection-filled pill around the icon. The
                      edge token holds 3:1 against the theme's surfaces, where the
                      `--accent` fill alone would not (DESIGN.md §2.6). */}
                  <span
                    aria-hidden="true"
                    data-tab-indicator={isActive ? '' : undefined}
                    className={cn(
                      TAB_INDICATOR_CLASS,
                      isActive && 'edge bg-accent text-accent-foreground',
                    )}
                  >
                    <Icon className="size-5" />
                  </span>
                  <span className="max-w-full truncate">{label}</span>
                </Link>
              );
            })}

            <button
              type="button"
              aria-label="Open navigation menu"
              className="flex min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 rounded-control px-1 py-1 type-meta text-glass-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => changeOpen(true)}
            >
              <span aria-hidden="true" className={TAB_INDICATOR_CLASS}>
                <Menu className="size-5" />
              </span>
              <span className="max-w-full truncate">More</span>
            </button>
          </div>
        </nav>
      </GlassSurface>
    </>
  );
}
