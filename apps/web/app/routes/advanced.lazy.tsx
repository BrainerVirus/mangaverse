import { Code } from '@app/design-system/icons';
import { useMemo } from 'react';
import { createLazyFileRoute, Link, Outlet, useChildMatches } from '@tanstack/react-router';
import { PageContainer, PageHeader, NavList, NavRow } from '@app/design-system';
import { createAppInviteAdminTransport, useInviteList } from '@/features/invites';
import { SETTINGS_NAV_SECTIONS, localizeSettingsNav } from '@/features/settings';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/advanced')({
  component: AdvancedRoute,
});

const ADVANCED_SECTIONS = SETTINGS_NAV_SECTIONS.filter((section) => section.key === 'advanced');

function AdvancedRoute() {
  // The matches on screen, not the URL: the URL moves when a navigation starts, and reading it
  // here swapped the hub for an empty outlet (a blank frame) until the next page committed.
  const hasChildPage = useChildMatches({ select: (matches) => matches.length > 0 });

  if (hasChildPage) {
    return <Outlet />;
  }

  return (
    <LocaleScope>
      <AdvancedIndex />
    </LocaleScope>
  );
}

/**
 * The Invites entry is the owner's alone: it renders only once the invite list answers,
 * which the server allows for the owner's session and no one else. Everyone else sees the
 * same tools as before, with nothing to hint that the entry exists.
 */
function AdvancedIndex() {
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const transport = useMemo(
    () => (dbStatus === 'loading' ? null : createAppInviteAdminTransport(db)),
    [db, dbStatus],
  );
  const invites = useInviteList(transport);
  const { i18n, t } = useLingui();
  // Batch 1 of S18 localizes the settings nav entries only; this page's own copy is batch 5.
  const advancedTools = localizeSettingsNav((descriptor) => i18n._(descriptor), {
    sections: ADVANCED_SECTIONS,
    desktop: true,
  })
    .flatMap((section) => section.items)
    .filter((item) => item.to !== '/advanced');
  const invitesTool = {
    to: '/advanced/invites',
    label: t({ id: 'invites.title', message: 'Invites' }),
  } as const;
  const developerTool = {
    to: '/advanced/developer',
    label: t({ id: 'developer.title', message: 'Developer mode' }),
    icon: Code,
  } as const;
  const tools = [
    ...advancedTools,
    ...(import.meta.env.DEVELOPER_TOOLS ? [developerTool] : []),
    ...(invites.data?.ok === true ? [invitesTool] : []),
  ];
  const title = t({ id: 'settings.nav.advanced', message: 'Advanced' });

  return (
    <PageContainer variant="read">
      <section aria-label={title} className="flex flex-col gap-4">
        <PageHeader title={title} />
        <NavList surface="page">
          {tools.map((item) => (
            <NavRow
              key={item.to}
              title={item.label}
              {...('icon' in item && item.icon !== undefined ? { icon: <item.icon /> } : {})}
              render={<Link to={item.to} />}
            />
          ))}
        </NavList>
      </section>
    </PageContainer>
  );
}
