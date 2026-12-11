import { useCallback, useRef, useState, type MouseEvent } from 'react';
import { Link, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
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
import { feedback } from '../../lib/app-feedback.js';
import { isNavActive, mobileMoreItems, mobileTabs, type NavItem } from './nav-items.js';

/**
 * Upper bound on waiting for the sheet's exit (a 200 ms slide and backdrop fade)
 * before routing anyway, so a stuck or skipped animation cannot eat the tap.
 */
const SHEET_EXIT_FALLBACK_MS = 400;

/** A sheet link's destination, its label, and the path it was picked on. */
interface PendingPick {
  readonly to: string;
  readonly label: string;
  readonly from: string;
}

/** A plain primary click: modified clicks keep the browser's own link behavior. */
function isPlainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function SheetLinks({
  items,
  currentPath,
  onNavigate,
}: {
  items: readonly NavItem[];
  currentPath: string;
  onNavigate: (item: NavItem) => void;
}) {
  return (
    <div className="flex flex-col gap-1 px-2">
      {items.map((item) => {
        const { label, to, icon: Icon } = item;
        const isActive = isNavActive(currentPath, item);
        return (
          <Link
            key={to}
            to={to}
            aria-label={label}
            aria-current={isActive ? 'page' : undefined}
            onClick={(event) => {
              if (!isPlainClick(event)) return;
              // The router Link skips a prevented click; the sheet routes once it has closed.
              event.preventDefault();
              onNavigate(item);
            }}
            className={cn(
              'flex items-center gap-3 rounded-control px-2 py-3 type-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
              isActive
                ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                : 'text-foreground hover:bg-sidebar-accent/60',
            )}
          >
            <Icon className="size-5" />
            {label}
          </Link>
        );
      })}
    </div>
  );
}

export function MobileBottomNav() {
  const [sheetOpen, setSheetOpen] = useState(false);
  const currentPath = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const router = useRouter();
  // The destination a sheet link picked, held until the sheet's exit finishes. Routing
  // while the sheet slides out painted the next page (and its route enter) under the
  // fading scrim: a double exposure that read as a flicker on iPhone (#497).
  const pendingRef = useRef<PendingPick | null>(null);
  const fallbackRef = useRef<number | undefined>(undefined);

  const dropPick = useCallback(() => {
    pendingRef.current = null;
    window.clearTimeout(fallbackRef.current);
    fallbackRef.current = undefined;
  }, []);

  // A ref callback with a cleanup, stable across renders: the bar unmounting (a route
  // that leaves this shell) drops a pick still waiting on the sheet's exit.
  const dropPickOnUnmount = useCallback(() => dropPick, [dropPick]);

  // The sheet is already closed when the route runs, so a rejected navigation would
  // leave the tap with no answer. It goes through the app's feedback pipeline like any
  // other failed action: logged for Diagnostics, and toasted with a Retry that routes
  // again. Each retry is the user's own press, so a failure never loops.
  const routeTo = (pick: PendingPick) => {
    navigate({ to: pick.to }).catch((error: unknown) => {
      feedback.onFailure(error, {
        source: 'mobile-nav.more-sheet',
        feedback: { surface: 'toast', message: `Could not open ${pick.label}.` },
        onRetry: () => routeTo(pick),
      });
    });
  };

  const routePending = (pending: PendingPick | null) => {
    if (pending === null || pendingRef.current !== pending) return;
    dropPick();
    // The page moved on during the exit (a tab tap, Back, or a route that left this
    // shell): that later choice wins over the pick.
    if (router.state.location.pathname !== pending.from) return;
    routeTo(pending);
  };

  const closeThenNavigate = ({ to, label }: NavItem) => {
    dropPick();
    const pending = { to, label, from: router.state.location.pathname };
    pendingRef.current = pending;
    setSheetOpen(false);
    fallbackRef.current = window.setTimeout(() => routePending(pending), SHEET_EXIT_FALLBACK_MS);
  };

  const changeOpen = (open: boolean) => {
    // Reopening before the exit finished cancels the pick.
    if (open) dropPick();
    setSheetOpen(open);
  };

  return (
    <>
      <Sheet
        open={sheetOpen}
        onOpenChange={changeOpen}
        onOpenChangeComplete={(open) => {
          if (!open) routePending(pendingRef.current);
        }}
      >
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>More</SheetTitle>
            <SheetDescription>Navigate to secondary MangaVerse tools.</SheetDescription>
          </SheetHeader>
          <div className="mt-4">
            <SheetLinks
              items={mobileMoreItems}
              currentPath={currentPath}
              onNavigate={closeThenNavigate}
            />
          </div>
        </SheetContent>
      </Sheet>

      {/* A flush native-style tab bar: its background reaches every edge and the
          bottom corners stay square. `GlassSurface` always carries `rounded-glass`,
          which cn does not merge away, so the bar tags itself and the theme's
          unlayered `[data-mobile-bottom-nav]` rule squares the corners and draws
          the top hairline. It is anchored to the shell, whose height is the small
          viewport, so Safari's bottom bar cannot cover it (#485). */}
      <GlassSurface
        level="thick"
        edge={false}
        data-mobile-bottom-nav=""
        className="absolute bottom-0 left-0 right-0 z-50 min-h-14 md:hidden"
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
                    'flex min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 px-1 py-1.5 type-micro transition-colors',
                    // DESIGN.md §3.5: labels sit on thick glass, so their muted tone is the
                    // glass token, not `--muted-foreground` (which falls under 4.5:1 over
                    // white imagery in dark mode).
                    isActive ? 'text-foreground' : 'text-glass-muted-foreground',
                  )}
                >
                  <Icon className="size-5" />
                  <span className="max-w-full truncate">{label}</span>
                </Link>
              );
            })}

            <button
              type="button"
              aria-label="Open navigation menu"
              className="flex min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 px-1 py-1.5 type-micro text-glass-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => changeOpen(true)}
            >
              <Menu className="size-5" />
              <span className="max-w-full truncate">More</span>
            </button>
          </div>
        </nav>
      </GlassSurface>
    </>
  );
}
