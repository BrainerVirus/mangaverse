import { useLingui } from '@lingui/react/macro';
import { Link, useRouterState } from '@tanstack/react-router';
import { Keyboard, Moon, PanelLeftOpen, Sun } from '@app/design-system/icons';
import { Sheet, SheetDescription, SheetHeader, SheetTitle, Tooltip, cn } from '@app/design-system';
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
import { BrandLogo } from '../BrandLogo.js';
import { ThemeMenu, ThemeSwatch, useThemeSummary } from './ThemeMenu.js';
import { usePillGlide } from './use-pill-glide.js';
import { useSheetNavigation } from './use-sheet-navigation.js';

const railItems = sidebarNavGroups.flatMap((group) => group.items);

/** The icon's pill: the same box on every item, so marking one active never shifts it. */
const RAIL_PILL_CLASS = 'flex h-9 w-13 shrink-0 items-center justify-center rounded-badge';

const RAIL_UTILITY_CLASS =
  'grid size-11 place-items-center rounded-control text-muted-foreground transition-colors hover:bg-surface/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

/**
 * The tablet class's navigation (DESIGN.md §6, 600–1099px): an 84px Ink Spine rail with every
 * sidebar destination as an icon over its label, the command palette, the theme menu, and an
 * Expand control that opens the full navigation as a left overlay sheet. The sheet never pushes
 * content, closes on Escape, the scrim or a pick, and returns focus to Expand. Hidden on phones
 * (the bottom bar) and on desktop (`DesktopSidebar`); `sidebarOpen` (Cmd/Ctrl+B) hides it like
 * the desktop rail.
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
  const { themeLabel } = useThemeSummary();
  const releaseCount = useUnseenReleaseCount();
  const currentPath = useRouterState({ select: (state) => state.location.pathname });
  const { changeOpen, onOpenChangeComplete, closeThenNavigate, cancelPending, dropPickOnUnmount } =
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
        data-ink-spine="rail"
        className="relative z-40 hidden h-full w-21 shrink-0 flex-col border-r-(length:--edge-width) border-edge bg-sidebar text-sidebar-foreground tablet:flex desktop:hidden"
      >
        <div className="flex shrink-0 flex-col items-center gap-1 px-2 pt-3.5">
          <div className="grid size-9 place-items-center pb-1">
            <BrandLogo />
          </div>
        </div>
        <nav
          aria-label={t({ id: 'nav.main', message: 'Main' })}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto px-0.5 py-3"
        >
          <ul ref={containerRef} className="relative flex flex-col gap-1">
            {/* The single current seal (m3): it glides to the active item's box. */}
            <span
              aria-hidden="true"
              data-rail-indicator=""
              ref={indicatorRef}
              className="pointer-events-none absolute top-0 left-0 rounded-badge edge bg-primary shadow-sm"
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
                    activeOptions={{ exact: true }}
                    onClick={cancelPending}
                    aria-label={navItemLabel(item, itemCount, i18n)}
                    aria-current={active ? 'page' : undefined}
                    data-nav-item=""
                    className={cn(
                      // One rail cell: the icon's seal over a `type-micro` label, a 56px row.
                      'group flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-control py-1 type-micro transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                      active
                        ? 'font-semibold text-sidebar-foreground'
                        : 'text-muted-foreground hover:text-sidebar-foreground',
                    )}
                  >
                    {/* The measure target for the gliding seal; its ink lives here. */}
                    <span
                      aria-hidden="true"
                      ref={bindItem(index)}
                      className={cn(
                        RAIL_PILL_CLASS,
                        'relative transition-colors',
                        active
                          ? 'text-primary-foreground'
                          : 'text-muted-foreground group-hover:bg-surface/70 group-hover:text-foreground',
                      )}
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
        <div className="flex shrink-0 flex-col items-center gap-1 px-2 pb-3">
          <Tooltip
            content={t({ id: 'nav.expandNavigation', message: 'Expand navigation' })}
            side="right"
          >
            <button
              type="button"
              aria-label={t({ id: 'nav.expandNavigation', message: 'Expand navigation' })}
              aria-haspopup="dialog"
              aria-expanded={navSheetOpen}
              onClick={() => changeOpen(true)}
              className={RAIL_UTILITY_CLASS}
            >
              <PanelLeftOpen aria-hidden="true" className="size-5" />
            </button>
          </Tooltip>
          <Tooltip
            content={t({ id: 'nav.commandPaletteHint', message: 'Command palette (⌘K)' })}
            side="right"
          >
            <button
              type="button"
              aria-label={t({ id: 'nav.openCommandPalette', message: 'Open command palette' })}
              onClick={openCommandPalette}
              className={RAIL_UTILITY_CLASS}
            >
              <Keyboard aria-hidden="true" className="size-5" />
            </button>
          </Tooltip>
          <ThemeMenu
            side="right"
            align="start"
            trigger={
              <button
                type="button"
                aria-label={themeLabel}
                title={themeLabel}
                className={RAIL_UTILITY_CLASS}
              >
                <ThemeSwatch live />
              </button>
            }
          />
        </div>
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
            <div key={group.label.id} className="flex flex-col gap-1">
              <p
                aria-hidden="true"
                data-nav-group=""
                className="type-micro font-bold uppercase text-muted-foreground"
              >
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
              className="flex min-h-11 items-center gap-3 rounded-control px-3 py-2 type-label text-foreground transition-colors hover:bg-surface/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
