import type { ReactNode } from 'react';
import { useLingui } from '@lingui/react/macro';
import { Link, useRouterState } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, ChevronUp, Keyboard, Search } from '@app/design-system/icons';
import { Kbd, Tooltip, cn } from '@app/design-system';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { accountGateRequired } from '@/lib/account-gate.js';
import { useConnectivity } from '@/lib/use-connectivity.js';
import { useUnseenReleaseCount } from '@/queries/use-unseen-release-count.js';
import { isNavActive, sidebarNavGroups, type NavItem } from './nav-items.js';
import { ReleaseCountBadge } from './ReleaseCountBadge.js';
import { navItemLabel } from './release-badge.js';
import { SidebarConnectivity } from '../connectivity/ConnectivityChip.js';
import { BrandLogo } from '../BrandLogo.js';
import { ThemeMenu, ThemeSwatch, useThemeSummary } from './ThemeMenu.js';

function ShortcutKeys({ shortcut }: { readonly shortcut: readonly string[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {shortcut.map((key) => (
        <Kbd key={key} keys={key} />
      ))}
    </span>
  );
}

function tooltipContent(
  accessibleLabel: string,
  shortcut: readonly string[] | undefined,
  extra?: ReactNode,
) {
  if (shortcut === undefined && extra === undefined) return accessibleLabel;
  return (
    <span className="inline-flex items-center gap-2">
      {accessibleLabel}
      {shortcut === undefined ? null : <ShortcutKeys shortcut={shortcut} />}
      {extra}
    </span>
  );
}

function SidebarNavLink({
  item,
  active,
  expanded,
  releaseCount,
}: {
  item: NavItem;
  active: boolean;
  expanded: boolean;
  releaseCount: number;
}) {
  const { i18n } = useLingui();
  const { to, icon: Icon } = item;
  const label = i18n._(item.label);
  const accessibleLabel = navItemLabel(item, releaseCount, i18n);

  if (expanded) {
    return (
      <Link
        to={to}
        activeOptions={{ exact: true }}
        aria-label={accessibleLabel}
        aria-current={active ? 'page' : undefined}
        data-nav-item=""
        className={cn(
          'group relative flex min-h-11 w-full items-center gap-3 rounded-control px-1.5 text-left text-sm font-semibold text-sidebar-foreground transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          active ? 'bg-surface shadow-md' : 'hover:bg-surface/70',
        )}
      >
        <span
          aria-hidden="true"
          data-nav-icon=""
          className="grid size-8 shrink-0 place-items-center rounded-control text-muted-foreground transition-colors"
        >
          <Icon className="size-5" />
        </span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="ms-auto flex shrink-0 items-center gap-1.5">
          {releaseCount > 0 ? <ReleaseCountBadge count={releaseCount} /> : null}
          {item.shortcut === undefined ? null : (
            <span className="hidden items-center gap-1 group-hover:inline-flex group-focus-visible:inline-flex">
              <ShortcutKeys shortcut={item.shortcut} />
            </span>
          )}
        </span>
      </Link>
    );
  }

  const link = (
    <Link
      to={to}
      activeOptions={{ exact: true }}
      aria-label={accessibleLabel}
      aria-current={active ? 'page' : undefined}
      data-nav-item=""
      className={cn(
        'relative flex min-h-11 w-full flex-col items-center justify-center gap-1 rounded-control px-1 py-1.5 text-sidebar-foreground transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
      )}
    >
      <span
        aria-hidden="true"
        data-nav-icon=""
        className="relative grid h-11 w-12 shrink-0 place-items-center rounded-badge text-muted-foreground transition-colors"
      >
        <Icon className="size-5" />
        {releaseCount > 0 ? (
          <span className="pointer-events-none absolute -top-1 -end-1.5">
            <ReleaseCountBadge count={releaseCount} />
          </span>
        ) : null}
      </span>
    </Link>
  );

  return (
    <Tooltip content={tooltipContent(accessibleLabel, item.shortcut)} side="right">
      {link}
    </Tooltip>
  );
}

function LocalLibraryFooter({ visible }: { readonly visible: boolean }) {
  const { t } = useLingui();
  if (!visible) return null;
  return (
    <p className="mt-2 flex shrink-0 items-center gap-2 px-2.5 type-meta text-muted-foreground">
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-success" />
      <span className="min-w-0 truncate">
        {t({ id: 'nav.localLibrary', message: 'Local library · works offline' })}
      </span>
    </p>
  );
}

export function DesktopSidebar() {
  return (
    <LocaleScope>
      <LocalizedDesktopSidebar />
    </LocaleScope>
  );
}

function LocalizedDesktopSidebar() {
  const { t, i18n } = useLingui();
  const sidebarOpen = useLayoutStore((s) => s.sidebarOpen);
  const sidebarExpanded = useLayoutStore((s) => s.sidebarExpanded);
  const toggleSidebarExpand = useLayoutStore((s) => s.toggleSidebarExpand);
  const openCommandPalette = useCommandPaletteStore((s) => s.open);
  const { themeName, modeLabel, themeLabel } = useThemeSummary();
  const releaseCount = useUnseenReleaseCount();
  const connectivity = useConnectivity();
  const currentPath = useRouterState({ select: (state) => state.location.pathname });

  if (!sidebarOpen) return null;

  const expanded = sidebarExpanded;
  const collapseLabel = expanded
    ? t({ id: 'nav.collapseSidebar', message: 'Collapse sidebar' })
    : t({ id: 'nav.expandSidebar', message: 'Expand sidebar' });
  const themeSide = expanded ? 'top' : 'right';

  return (
    <aside
      data-ink-spine="sidebar"
      data-ink-spine-expanded={expanded ? 'true' : 'false'}
      className={cn(
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- The sidebar deliberately animates width, not all changing properties.
        'relative z-40 flex h-full shrink-0 flex-col border-r-(length:--edge-width) border-edge bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out motion-reduce:transition-none max-desktop:hidden',
        expanded ? 'w-64' : 'w-19',
      )}
    >
      <nav
        aria-label={t({ id: 'nav.main', message: 'Main' })}
        className={cn(
          'relative flex min-h-0 flex-1 flex-col',
          expanded ? 'gap-0.5 px-3.5 pt-4 pb-3.5' : 'items-center gap-1 px-2 pt-3.5 pb-4',
        )}
      >
        <div
          className={cn(
            'flex shrink-0 items-center',
            expanded ? 'h-13 justify-start gap-2.5 px-2 pb-1' : 'justify-center pb-2',
          )}
        >
          <BrandLogo size="lg" />
          {expanded ? (
            <span data-wordmark="" className="text-lg font-semibold text-foreground">
              MangaVerse
            </span>
          ) : null}
        </div>

        {expanded ? (
          <button
            type="button"
            onClick={openCommandPalette}
            className={cn(
              'mt-1 mb-1 flex min-h-11 w-full shrink-0 items-center gap-2.5 rounded-control border-(length:--edge-width) border-edge bg-surface px-2 text-left text-sm font-medium text-muted-foreground shadow-sm transition-colors hover:text-foreground',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
            )}
          >
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center">
              <Search className="size-4" />
            </span>
            <span className="min-w-0 flex-1 truncate">
              {t({ id: 'nav.jumpTo', message: 'Jump to…' })}
            </span>
            <Kbd keys="mod+k" />
          </button>
        ) : null}

        {/* In a short window only the destinations scroll; the controls around them stay on screen.
            The box reaches the sidebar's edges so it never clips the active spine or a focus ring. */}
        <div
          data-sidebar-destinations=""
          className={cn(
            'flex min-h-0 flex-1 scroll-py-1 flex-col self-stretch overflow-y-auto',
            expanded ? '-mx-3.5 gap-0.5 px-3.5 pb-1' : '-mx-2 -mt-1 gap-1 px-2 py-1',
          )}
        >
          {sidebarNavGroups.map((group, groupIndex) => (
            <div
              key={group.label.id}
              className={cn('flex flex-col gap-0.5', expanded ? 'w-full' : 'w-full items-center')}
            >
              {expanded ? (
                <p
                  aria-hidden="true"
                  data-nav-group=""
                  className="mt-3 mb-1 flex items-center gap-2.5 px-2.5 type-micro font-bold uppercase text-muted-foreground"
                >
                  <span>{i18n._(group.label)}</span>
                  <span aria-hidden="true" className="h-px flex-1 bg-sidebar-foreground/25" />
                </p>
              ) : groupIndex > 0 ? (
                <span
                  aria-hidden="true"
                  className="mx-auto my-1.5 block h-px w-9 bg-sidebar-foreground/25"
                />
              ) : null}
              <ul
                aria-label={i18n._(group.label)}
                className={cn(
                  'flex flex-col',
                  expanded ? 'w-full gap-0.5' : 'w-full items-stretch gap-1',
                )}
              >
                {group.items.map((item) => (
                  <li key={item.to} className="w-full">
                    <SidebarNavLink
                      item={item}
                      active={isNavActive(currentPath, item)}
                      expanded={expanded}
                      releaseCount={item.to === '/library' ? releaseCount : 0}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div
          className={cn(
            'flex shrink-0 flex-col',
            expanded ? 'w-full gap-0.5 pt-1' : 'items-center gap-1.5 pt-2',
          )}
        >
          <SidebarConnectivity compact={!expanded} />
          {expanded ? (
            <>
              <ThemeMenu
                side={themeSide}
                align="start"
                trigger={
                  <button
                    type="button"
                    aria-label={themeLabel}
                    className={cn(
                      'flex min-h-11 w-full items-center gap-2 rounded-control px-1.5 text-left text-sidebar-foreground transition-colors hover:bg-surface/70',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    )}
                  >
                    <ThemeSwatch live />
                    <span className="flex min-w-0 flex-1 flex-col justify-center gap-px leading-tight">
                      <span
                        title={themeName}
                        className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold"
                      >
                        {themeName}
                      </span>
                      <span
                        title={modeLabel}
                        className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap type-micro text-muted-foreground"
                      >
                        {modeLabel}
                      </span>
                    </span>
                    <ChevronUp
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </button>
                }
              />
              <button
                type="button"
                onClick={toggleSidebarExpand}
                aria-label={collapseLabel}
                aria-expanded={expanded}
                className={cn(
                  'flex min-h-11 w-full items-center gap-2 rounded-control px-1.5 text-left text-sidebar-foreground transition-colors hover:bg-surface/70',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                )}
              >
                <span
                  aria-hidden="true"
                  className="grid size-8 shrink-0 place-items-center rounded-control-sm text-muted-foreground"
                >
                  <ChevronLeft className="size-4" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                  {t({ id: 'nav.collapse', message: 'Collapse' })}
                </span>
                <span className="ms-auto flex shrink-0 items-center gap-1">
                  <Kbd keys={'mod+\\'} />
                </span>
              </button>
            </>
          ) : (
            <>
              <Tooltip
                content={t({ id: 'nav.commandPaletteHint', message: 'Command palette (⌘K)' })}
                side="right"
              >
                <button
                  type="button"
                  onClick={openCommandPalette}
                  aria-label={t({ id: 'nav.openCommandPalette', message: 'Open command palette' })}
                  className={cn(
                    'grid size-11 place-items-center rounded-control text-muted-foreground transition-colors hover:bg-surface/70 hover:text-foreground',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  )}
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
                    className={cn(
                      'grid size-11 place-items-center rounded-control text-muted-foreground transition-colors hover:bg-surface/70 hover:text-foreground',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    )}
                  >
                    <ThemeSwatch live />
                  </button>
                }
              />
              <Tooltip
                content={tooltipContent(collapseLabel, undefined, <Kbd keys={'mod+\\'} />)}
                side="right"
              >
                <button
                  type="button"
                  onClick={toggleSidebarExpand}
                  aria-label={collapseLabel}
                  aria-expanded={expanded}
                  className={cn(
                    'grid size-11 place-items-center rounded-control text-muted-foreground transition-colors hover:bg-surface/70 hover:text-foreground',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  )}
                >
                  <ChevronRight aria-hidden="true" className="size-5" />
                </button>
              </Tooltip>
            </>
          )}
        </div>

        <LocalLibraryFooter
          visible={expanded && connectivity.status === 'online' && !accountGateRequired()}
        />
      </nav>
    </aside>
  );
}
