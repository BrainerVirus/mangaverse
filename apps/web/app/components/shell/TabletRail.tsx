import { useLingui } from '@lingui/react/macro';
import { Link, useRouterState } from '@tanstack/react-router';
import { Moon, PanelLeftOpen, Sun } from 'lucide-react';
import {
  Button,
  Kbd,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Tooltip,
  cn,
} from '@app/design-system';
import { SheetContent } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore.js';
import { useTheme } from '@/providers/theme-provider.js';
import { useUnseenReleaseCount } from '@/queries/use-unseen-release-count.js';
import { isNavActive, sidebarNavGroups } from './nav-items.js';
import { ReleaseCountBadge } from './ReleaseCountBadge.js';
import { navItemLabel } from './release-badge.js';
import { SheetNavLinks } from './SheetNavLinks.js';
import { usePillGlide } from './use-pill-glide.js';
import { useSheetNavigation } from './use-sheet-navigation.js';

const railItems = sidebarNavGroups.flatMap((group) => group.items);

/** The icon's pill: the same box on every item, so marking one active never shifts it. */
const RAIL_PILL_CLASS = 'flex h-8 w-12 shrink-0 items-center justify-center rounded-badge';

/**
 * The tablet class's navigation (DESIGN.md §6, 600–1099px): a 72px compact rail with every
 * sidebar destination as an icon over its label, the command palette, and an Expand control that
 * opens the full navigation as a left overlay sheet. The sheet never pushes content, closes on
 * Escape, the scrim or a pick, and returns focus to Expand. Hidden on phones (the bottom bar) and
 * on desktop (`DesktopSidebar`); `sidebarOpen` (Cmd/Ctrl+B) hides it like the desktop rail.
 */
export function TabletRail() {
  return (
    <LocaleScope>
      <LocalizedTabletRail />
    </LocaleScope>
  );
}

function LocalizedTabletRail() {
  const { t, i18n } = useLingui();
  const sidebarOpen = useLayoutStore((s) => s.sidebarOpen);
  const navSheetOpen = useLayoutStore((s) => s.navSheetOpen);
  const setNavSheetOpen = useLayoutStore((s) => s.setNavSheetOpen);
  const openCommandPalette = useCommandPaletteStore((s) => s.open);
  const { theme, setTheme } = useTheme();
  const releaseCount = useUnseenReleaseCount();
  const currentPath = useRouterState({ select: (state) => state.location.pathname });
  const { changeOpen, onOpenChangeComplete, closeThenNavigate, dropPickOnUnmount } =
    useSheetNavigation(setNavSheetOpen, 'tablet-rail.nav-sheet');
  // One pill glides between the rail items (m3); it lands fresh whenever the rail remounts.
  const activeIndex = railItems.findIndex((item) => isNavActive(currentPath, item));
  const { containerRef, indicatorRef, bindItem } = usePillGlide<HTMLUListElement>(
    activeIndex,
    sidebarOpen,
  );

  if (!sidebarOpen) return null;

  return (
    <>
      <aside
        ref={dropPickOnUnmount}
        data-tablet-rail=""
        className="relative z-40 hidden h-full w-18 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground tablet:flex desktop:hidden"
      >
        <div className="flex flex-col items-center gap-1 px-2 pt-3">
          <Tooltip content={t({ id: 'nav.expandNavigation', message: 'Expand navigation' })}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t({ id: 'nav.expandNavigation', message: 'Expand navigation' })}
              aria-haspopup="dialog"
              aria-expanded={navSheetOpen}
              onClick={() => changeOpen(true)}
            >
              <PanelLeftOpen />
            </Button>
          </Tooltip>
          <Tooltip content={t({ id: 'nav.commandPaletteHint', message: 'Command palette (⌘K)' })}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t({ id: 'nav.openCommandPalette', message: 'Open command palette' })}
              onClick={openCommandPalette}
            >
              <Kbd keys="mod+k" />
            </Button>
          </Tooltip>
        </div>
        <nav
          aria-label={t({ id: 'nav.main', message: 'Main' })}
          className="flex flex-1 flex-col px-0.5 py-3"
        >
          <ul ref={containerRef} className="relative flex flex-col gap-1">
            {/* The single current pill (m3): it glides to the active item's box. */}
            <span
              aria-hidden="true"
              data-rail-indicator=""
              ref={indicatorRef}
              className="pointer-events-none absolute top-0 left-0 rounded-badge edge bg-primary-soft"
            />
            {railItems.map((item, index) => {
              const { to, icon: Icon } = item;
              const label = i18n._(item.label);
              const itemCount = to === '/library' ? releaseCount : 0;
              const active = isNavActive(currentPath, item);
              return (
                <li key={to} className="relative">
                  <Link
                    to={to}
                    aria-label={navItemLabel(item, itemCount, i18n)}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      // One rail cell: the icon's pill over a `type-micro` label, a 56px row.
                      'flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-control py-1 type-micro transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                      active
                        ? 'font-semibold text-sidebar-foreground'
                        : 'text-muted-foreground hover:text-sidebar-foreground',
                    )}
                  >
                    {/* The measure target for the gliding pill; the fill lives on it. */}
                    <span
                      aria-hidden="true"
                      ref={bindItem(index)}
                      className={cn(RAIL_PILL_CLASS, 'relative')}
                    >
                      <Icon className="size-5" />
                      {itemCount > 0 ? (
                        <span className="pointer-events-none absolute -top-1 -end-1.5">
                          <ReleaseCountBadge count={itemCount} />
                        </span>
                      ) : null}
                    </span>
                    <span className="max-w-full truncate">{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </aside>

      <Sheet
        open={navSheetOpen}
        onOpenChange={changeOpen}
        onOpenChangeComplete={onOpenChangeComplete}
      >
        <SheetContent side="left">
          <SheetHeader>
            <SheetTitle>MangaVerse</SheetTitle>
            <SheetDescription>
              {t({ id: 'nav.sheet.description', message: 'Every destination in the app.' })}
            </SheetDescription>
          </SheetHeader>
          {sidebarNavGroups.map((group) => (
            <div key={group.label.id ?? group.label.message} className="flex flex-col gap-1">
              <p aria-hidden="true" className="type-micro uppercase text-muted-foreground">
                {i18n._(group.label)}
              </p>
              <SheetNavLinks
                items={group.items}
                currentPath={currentPath}
                onNavigate={closeThenNavigate}
                releaseCount={releaseCount}
              />
            </div>
          ))}
          {/* A row like the links above (the same inset and fill), not a padded ghost button. */}
          <div className="-mx-3 flex flex-col">
            <button
              type="button"
              onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
              suppressHydrationWarning
              className="flex min-h-11 items-center gap-3 rounded-control px-3 py-2 type-label text-foreground transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <span suppressHydrationWarning className="inline-flex shrink-0">
                {theme === 'light' ? <Moon className="size-5" /> : <Sun className="size-5" />}
              </span>
              {theme === 'light'
                ? t({ id: 'nav.theme.dark', message: 'Dark mode' })
                : t({ id: 'nav.theme.light', message: 'Light mode' })}
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
