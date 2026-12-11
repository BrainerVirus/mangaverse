import { useMemo } from 'react';
import { createLazyFileRoute, Link, Outlet, useChildMatches } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { PageContainer, PageHeader } from '@app/design-system';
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
  description: 'Invite people by email and manage their access.',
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
        {/* One surface with a hairline per row: a card per tool stacked the same box three times. */}
        <ul className="divide-y divide-border overflow-hidden rounded-box border border-border bg-surface">
          {tools.map((item) => (
            <li key={item.to}>
              <Link
                to={item.to}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="type-label text-foreground">{item.label}</span>
                  <span className="type-body text-muted-foreground">{item.description}</span>
                </span>
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </PageContainer>
  );
}
