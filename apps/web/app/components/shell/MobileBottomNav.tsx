import { useCallback, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { Link, useBlocker, useRouterState } from '@tanstack/react-router';
import { ArrowLeft, ChevronRight, Menu } from 'lucide-react';
import {
  Sheet,
  SheetBody,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  GlassSurface,
  cn,
  type SheetOpenChangeDetails,
} from '@app/design-system';
import { SheetContent } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useUnseenReleaseCount } from '@/queries/use-unseen-release-count.js';
import { isNavActive, mobileMoreItems, mobileTabs } from './nav-items.js';
import { ReleaseCountBadge } from './ReleaseCountBadge.js';
import { navItemLabel } from './release-badge.js';
import { SheetNavLinks } from './SheetNavLinks.js';
import { ALL_THEMES_CLASS, ThemeOptions, ThemeSwatch, useThemeSummary } from './ThemeMenu.js';
// SheetNavLinks renders both the theme row (leading) and the destination rows.
import { usePillGlide } from './use-pill-glide.js';
import { useSheetNavigation } from './use-sheet-navigation.js';
import { watchAndroidBack } from './watch-android-back.js';

/**
 * One tab cell: a 56px column whose icon pill and 12px label fit the bar's
 * `h-14` row (DESIGN.md §4 keeps text on glass at 12px or more). The focus
 * ring is inset so the bar's edges never clip it. `relative` keeps the cell
 * (its icon and focus ring) above the gliding seal behind it.
 */
const TAB_CLASS =
  'relative flex min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 rounded-control px-1 py-1 type-meta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

/** The icon's pill: the same box on every tab, so marking one active never shifts it. */
const TAB_INDICATOR_CLASS = 'flex h-7 w-12 shrink-0 items-center justify-center rounded-badge';

/** The More sheet and which of its two pages it shows; the page holds while the sheet slides out. */
interface MoreSheet {
  readonly open: boolean;
  readonly page: 'more' | 'theme';
}

const THEME_PAGE = {
  to: '/theme',
  label: msg({ id: 'settings.nav.theme', message: 'Theme' }),
} as const;

/** The phone's bottom tab bar and its "More" sheet; below the tablet class only (DESIGN.md §6). */
export function MobileBottomNav() {
  return (
    <LocaleScope>
      <LocalizedMobileBottomNav />
    </LocaleScope>
  );
}

function LocalizedMobileBottomNav() {
  const { t, i18n } = useLingui();
  const [sheet, setSheet] = useState<MoreSheet>({ open: false, page: 'more' });
  const themePage = sheet.page === 'theme';
  const backRef = useRef<HTMLButtonElement>(null);
  const themeRowRef = useRef<HTMLButtonElement>(null);
  // Every opening starts on More.
  const setSheetOpen = (open: boolean) =>
    setSheet((current) => (open ? { open, page: 'more' } : { ...current, open }));
  const releaseCount = useUnseenReleaseCount();
  const { themeName, modeLabel, themeLabel } = useThemeSummary();
  const currentPath = useRouterState({ select: (state) => state.location.pathname });
  const { changeOpen, onOpenChangeComplete, closeThenNavigate, dropPickOnUnmount } =
    useSheetNavigation(setSheetOpen, 'mobile-nav.more-sheet');

  // The pressed control leaves with its page, so focus moves to the new page's counterpart; the
  // synchronous render is what lets the handler reach it.
  const openThemePage = () => {
    flushSync(() => setSheet({ open: true, page: 'theme' }));
    backRef.current?.focus();
  };
  const showMorePage = useCallback(() => {
    flushSync(() => setSheet({ open: true, page: 'more' }));
    themeRowRef.current?.focus();
  }, []);
  // A ref callback: the open Theme page takes Android's Back for as long as it is mounted, above
  // the sheet's own watcher, which stays live for the Back that closes More.
  const takeAndroidBack = useCallback(() => watchAndroidBack(showMorePage), [showMorePage]);

  /** Escape steps from Theme to More; Close and an outside press leave both. */
  const onSheetOpenChange = (open: boolean, details: SheetOpenChangeDetails) => {
    if (!open && themePage && details.reason === 'escape-key') {
      details.cancel();
      showMorePage();
      return;
    }
    changeOpen(open);
  };

  // The browser's Back (and iOS's edge swipe) steps through the sheet before it leaves the page.
  useBlocker({
    disabled: !sheet.open,
    enableBeforeUnload: false,
    shouldBlockFn: ({ action }) => {
      if (action !== 'BACK') return false;
      if (themePage) showMorePage();
      else changeOpen(false);
      return true;
    },
  });

  // One seal glides between the tabs (m3); pages in the More sheet have no current tab.
  const activeIndex = mobileTabs.findIndex((item) => isNavActive(currentPath, item));
  const { containerRef, indicatorRef, bindItem } = usePillGlide<HTMLDivElement>(activeIndex);

  return (
    <>
      <Sheet
        open={sheet.open}
        onOpenChange={onSheetOpenChange}
        onOpenChangeComplete={onOpenChangeComplete}
      >
        {/* The Theme page pins its Back row and scrolls the options under it. */}
        <SheetContent side="bottom" layout={themePage ? 'fixed' : 'scroll'}>
          {themePage ? (
            <>
              <SheetHeader>
                {/* Lifted onto the Close button's centre line. */}
                <div className="-mt-2 flex items-center gap-1">
                  <button
                    ref={backRef}
                    type="button"
                    aria-label={t({ id: 'setup.back', message: 'Back' })}
                    onClick={showMorePage}
                    className="-ms-3 grid size-11 shrink-0 place-items-center rounded-btn text-foreground transition-colors hover:bg-surface/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <ArrowLeft aria-hidden="true" className="size-5" />
                  </button>
                  <SheetTitle>{t(THEME_PAGE.label)}</SheetTitle>
                </div>
                <SheetDescription className="sr-only">
                  {t({
                    id: 'nav.theme.description',
                    message: 'Choose a theme and a light, dark or system appearance.',
                  })}
                </SheetDescription>
              </SheetHeader>
              <SheetBody>
                <div
                  // Not while the sheet slides out: a Back then must not reopen it.
                  ref={sheet.open ? takeAndroidBack : undefined}
                  className="flex flex-col gap-1 p-1"
                >
                  <ThemeOptions layout="sheet" />
                  <button
                    type="button"
                    onClick={() => closeThenNavigate(THEME_PAGE)}
                    className={ALL_THEMES_CLASS}
                  >
                    {t({ id: 'nav.allThemes', message: 'All themes…' })}
                  </button>
                </div>
              </SheetBody>
            </>
          ) : (
            <>
              <SheetHeader>
                <SheetTitle>{t({ id: 'library.more', message: 'More' })}</SheetTitle>
                <SheetDescription className="sr-only">
                  {t({
                    id: 'nav.more.description',
                    message: 'Navigate to secondary MangaVerse tools.',
                  })}
                </SheetDescription>
              </SheetHeader>
              {/* The sheet's rows share one inset and one hairline rhythm; the theme row is the
                  first row, with its single-line right-hand value, and the destinations follow. */}
              <SheetNavLinks
                divided
                items={mobileMoreItems}
                currentPath={currentPath}
                onNavigate={closeThenNavigate}
                leading={
                  <button
                    ref={themeRowRef}
                    type="button"
                    onClick={openThemePage}
                    aria-label={themeLabel}
                    className="flex min-h-11 w-full items-center gap-3 rounded-control px-3 py-2 text-start type-label text-foreground transition-colors hover:bg-surface/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  >
                    <span
                      aria-hidden="true"
                      className="grid size-8 shrink-0 place-items-center rounded-control text-muted-foreground"
                    >
                      <ThemeSwatch live />
                    </span>
                    <span className="shrink-0 font-semibold">
                      {t({ id: 'settings.nav.theme', message: 'Theme' })}
                    </span>
                    <span className="ms-auto flex min-w-0 flex-1 items-center justify-end gap-1 text-muted-foreground">
                      <span
                        title={themeName}
                        className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap type-meta"
                      >
                        {themeName}
                      </span>
                      <span aria-hidden="true" className="shrink-0 type-meta">
                        ·
                      </span>
                      <span
                        title={modeLabel}
                        className="shrink-0 overflow-hidden text-ellipsis whitespace-nowrap type-meta"
                      >
                        {modeLabel}
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </button>
                }
              />
            </>
          )}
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
        <nav
          ref={dropPickOnUnmount}
          aria-label={t({ id: 'nav.primary', message: 'Primary' })}
          className="h-full safe-area-bottom"
        >
          {/* Equal-width tabs: five `flex-1 basis-0` items share the bar, so the
              longest label truncates instead of pushing the row past 320px. The
              single primary seal behind the cells glides to the current tab (m3). */}
          <div ref={containerRef} className="safe-area-x relative flex h-14 items-stretch">
            <span
              aria-hidden="true"
              data-tab-indicator=""
              ref={indicatorRef}
              className="pointer-events-none absolute top-0 left-0 rounded-badge edge bg-primary shadow-sm"
            />
            {mobileTabs.map((item, index) => {
              const { to, icon: Icon } = item;
              const label = i18n._(item.label);
              const itemCount = to === '/library' ? releaseCount : 0;
              const isActive = isNavActive(currentPath, item);
              return (
                <Link
                  key={to}
                  to={to}
                  aria-label={navItemLabel(item, itemCount, i18n)}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    TAB_CLASS,
                    // DESIGN.md §3.5: labels sit on thick glass, so their muted tone is the
                    // glass token, not `--muted-foreground` (which falls under 4.5:1 over
                    // white imagery in dark mode).
                    isActive ? 'font-semibold text-foreground' : 'text-glass-muted-foreground',
                  )}
                >
                  {/* The active tab is marked by shape, not only ink: the gliding seal
                      behind the cells carries the theme's `--edge` outline around the
                      icon. The fill is the primary stamp and its icon is on-primary ink,
                      which clears 4.5:1 in every theme. This box is only the measure
                      target and the icon's ink; the fill lives on the seal. */}
                  <span
                    aria-hidden="true"
                    ref={bindItem(index)}
                    className={cn(
                      TAB_INDICATOR_CLASS,
                      'relative',
                      isActive && 'text-primary-foreground',
                    )}
                  >
                    <Icon className="size-5" />
                    {itemCount > 0 ? (
                      <span className="pointer-events-none absolute -top-1.5 -end-2">
                        <ReleaseCountBadge count={itemCount} />
                      </span>
                    ) : null}
                  </span>
                  <span className="max-w-full truncate">{label}</span>
                </Link>
              );
            })}

            <button
              type="button"
              aria-label={t({ id: 'nav.openMenu', message: 'Open navigation menu' })}
              className="relative flex min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 rounded-control px-1 py-1 type-meta text-glass-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => changeOpen(true)}
            >
              <span aria-hidden="true" className={TAB_INDICATOR_CLASS}>
                <Menu className="size-5" />
              </span>
              <span className="max-w-full truncate">
                {t({ id: 'library.more', message: 'More' })}
              </span>
            </button>
          </div>
        </nav>
      </GlassSurface>
    </>
  );
}
