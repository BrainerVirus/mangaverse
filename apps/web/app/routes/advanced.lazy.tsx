import { useMemo } from 'react';
import { createLazyFileRoute, Link, Outlet, useChildMatches } from '@tanstack/react-router';
import { PageContainer, PageHeader, NavList, NavRow } from '@app/design-system';
import { createAppInviteAdminTransport, useInviteList } from '@/features/invites';
import { SETTINGS_NAV_SECTIONS } from '@/features/settings';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/advanced')({
  component: AdvancedRoute,
});

const ADVANCED_TOOLS = SETTINGS_NAV_SECTIONS.filter((section) => section.title === 'Advanced')
  .flatMap((section) => section.items)
  .filter((item) => item.to !== '/advanced');

function AdvancedRoute() {
  // The matches on screen, not the URL: the URL moves when a navigation starts, and reading it
  // here swapped the hub for an empty outlet (a blank frame) until the next page committed.
  const hasChildPage = useChildMatches({ select: (matches) => matches.length > 0 });

  if (hasChildPage) {
    return <Outlet />;
  }

  return <AdvancedIndex />;
}

/**
 * The Invites entry is the owner's alone: it renders only once the invite list answers,
 * which the server allows for the owner's session and no one else. Everyone else sees the
 * same tools as before, with nothing to hint that the entry exists.
 */
const INVITES_TOOL = {
  to: '/advanced/invites',
  label: 'Invites',
  value: 'Invite people by email and manage their access.',
} as const;

function AdvancedIndex() {
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const transport = useMemo(
    () => (dbStatus === 'loading' ? null : createAppInviteAdminTransport(db)),
    [db, dbStatus],
  );
  const invites = useInviteList(transport);
  const tools = invites.data?.ok === true ? [...ADVANCED_TOOLS, INVITES_TOOL] : ADVANCED_TOOLS;

  return (
    <PageContainer variant="read">
      <section aria-label="Advanced" className="flex flex-col gap-4">
        <PageHeader
          title="Advanced"
          description="Tools for customizing themes, troubleshooting, and moving titles between providers."
        />
        <NavList>
          {tools.map((item) => (
            <NavRow
              key={item.to}
              title={item.label}
              value={item.value}
              {...('icon' in item && item.icon !== undefined ? { icon: <item.icon /> } : {})}
              render={<Link to={item.to} />}
            />
          ))}
        </NavList>
      </section>
    </PageContainer>
  );
}
