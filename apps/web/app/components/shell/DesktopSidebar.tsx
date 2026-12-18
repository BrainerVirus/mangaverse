import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useLingui } from '@lingui/react/macro';
import { Link, useRouterState } from '@tanstack/react-router';
import { Sun, Moon, ChevronLeft } from 'lucide-react';
import { Button, Kbd, Tooltip, cn, buttonVariants } from '@app/design-system';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { useCommandPaletteStore } from '@/stores/useCommandPaletteStore.js';
import { useTheme } from '@/providers/theme-provider.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useUnseenReleaseCount } from '@/queries/use-unseen-release-count.js';
import { isNavActive, sidebarNavGroups, type NavItem } from './nav-items.js';
import { ReleaseCountBadge } from './ReleaseCountBadge.js';
import { navItemLabel } from './release-badge.js';

const EXPAND_DELAY = 200;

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
  const content = (
    <Link
      to={to}
      aria-label={accessibleLabel}
      aria-current={active ? 'page' : undefined}
      className={cn(
        buttonVariants.ghost,
        'relative h-10 w-full justify-start px-2.5 text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground',
        active && 'bg-sidebar-accent text-sidebar-accent-foreground hover:bg-sidebar-accent',
        !expanded && 'justify-center px-0',
      )}
    >
      <Icon />
      {expanded ? (
        <>
          <span className="truncate">{label}</span>
          {releaseCount > 0 ? (
            <span className="ms-auto">
              <ReleaseCountBadge count={releaseCount} />
            </span>
          ) : null}
        </>
      ) : releaseCount > 0 ? (
        <span className="pointer-events-none absolute top-0.5 end-0.5">
          <ReleaseCountBadge count={releaseCount} />
        </span>
      ) : null}
    </Link>
  );

  if (!expanded) {
    const shortcutHint =
      item.shortcut === undefined ? null : (
        <span className="flex items-center gap-1">
          {item.shortcut.map((key) => (
            <Kbd key={key} keys={key} />
          ))}
        </span>
      );
    return (
      <Tooltip
        content={
          shortcutHint === null ? (
            accessibleLabel
          ) : (
            <span className="inline-flex items-center gap-2">
              {accessibleLabel}
              {shortcutHint}
            </span>
          )
        }
      >
        {content}
      </Tooltip>
    );
  }

  return content;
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
  const { theme, setTheme } = useTheme();
  const releaseCount = useUnseenReleaseCount();
  const currentPath = useRouterState({ select: (state) => state.location.pathname });
  const expandTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [hoverExpanded, setHoverExpanded] = useState(false);

  const handleMouseEnter = useCallback(() => {
    if (expandTimer.current) clearTimeout(expandTimer.current);
    expandTimer.current = setTimeout(() => {
      if (!sidebarExpanded) {
        setHoverExpanded(true);
      }
    }, EXPAND_DELAY);
  }, [sidebarExpanded]);

  const handleMouseLeave = useCallback(() => {
    if (expandTimer.current) clearTimeout(expandTimer.current);
    setHoverExpanded(false);
  }, []);

  const visuallyExpanded = sidebarExpanded || hoverExpanded;

  // Rail labels are hidden, so only the collapsed state needs a tooltip.
  const withTooltip = (node: ReactNode, content: ReactNode) =>
    visuallyExpanded ? node : <Tooltip content={content}>{node}</Tooltip>;

  // One shape for every bottom action: full-width row when expanded, centred square on the rail.
  const actionClass = cn(
    'h-9 w-full justify-start px-2.5 text-muted-foreground',
    !visuallyExpanded && 'justify-center px-0',
  );

  const toggleTheme = () => setTheme(theme === 'light' ? 'dark' : 'light');

  if (!sidebarOpen) return null;

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- hover is a pointer-only shortcut for the expand toggle below; keyboard and touch users get the same state through the "Toggle Sidebar" button, so no interaction semantics are lost
    <aside
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={cn(
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- The sidebar deliberately animates width, not all changing properties.
        'relative z-40 flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out max-desktop:hidden',
        visuallyExpanded ? 'w-55' : 'w-13',
      )}
    >
      <nav
        aria-label={t({ id: 'nav.main', message: 'Main' })}
        className="flex flex-1 flex-col gap-4 px-2 py-3"
      >
        {sidebarNavGroups.map((group) => (
          <div key={group.label.id ?? group.label.message} className="flex flex-col gap-1">
            {visuallyExpanded ? (
              <p
                aria-hidden="true"
                className="px-2.5 pb-1 type-micro uppercase text-muted-foreground"
              >
                {i18n._(group.label)}
              </p>
            ) : null}
            <ul aria-label={i18n._(group.label)} className="flex flex-col gap-1">
              {group.items.map((item) => (
                <li key={item.to}>
                  <SidebarNavLink
                    item={item}
                    active={isNavActive(currentPath, item)}
                    expanded={visuallyExpanded}
                    releaseCount={item.to === '/library' ? releaseCount : 0}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="flex flex-col gap-1 border-t border-sidebar-border px-2 py-3">
        {withTooltip(
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggleSidebarExpand}
            aria-label={t({ id: 'nav.collapseSidebar', message: 'Collapse sidebar' })}
            className={actionClass}
          >
            <ChevronLeft
              className={cn('transition-transform duration-200', !visuallyExpanded && 'rotate-180')}
            />
            {visuallyExpanded ? (
              <span className="truncate">{t({ id: 'nav.collapse', message: 'Collapse' })}</span>
            ) : null}
          </Button>,
          <span className="inline-flex items-center gap-2">
            {t({ id: 'nav.toggleSidebar', message: 'Toggle Sidebar' })}
            <Kbd keys="mod+b" />
          </span>,
        )}

        {withTooltip(
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={openCommandPalette}
            aria-label={t({ id: 'nav.openCommandPalette', message: 'Open command palette' })}
            className={actionClass}
          >
            <Kbd keys="mod+k" />
            {visuallyExpanded ? (
              <span className="truncate">{t({ id: 'nav.commands', message: 'Commands' })}</span>
            ) : null}
          </Button>,
          t({ id: 'nav.commandPaletteHint', message: 'Command palette (⌘K)' }),
        )}

        {withTooltip(
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggleTheme}
            aria-label={t({ id: 'nav.toggleTheme', message: 'Toggle theme' })}
            suppressHydrationWarning
            className={actionClass}
          >
            <span suppressHydrationWarning className="inline-flex shrink-0">
              {theme === 'light' ? <Moon /> : <Sun />}
            </span>
            {visuallyExpanded ? (
              <span className="truncate">{t({ id: 'settings.nav.theme', message: 'Theme' })}</span>
            ) : null}
          </Button>,
          theme === 'light'
            ? t({ id: 'nav.theme.darkTooltip', message: 'Dark Mode' })
            : t({ id: 'nav.theme.lightTooltip', message: 'Light Mode' }),
        )}
      </div>
    </aside>
  );
}
