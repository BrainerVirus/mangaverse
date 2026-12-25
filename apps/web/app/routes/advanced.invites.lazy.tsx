import { useMemo } from 'react';
import { createLazyFileRoute } from '@tanstack/react-router';
import { PageContainer } from '@app/design-system';
import { createAppInviteAdminTransport, InvitesPanel, useInviteList } from '@/features/invites';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/advanced/invites')({
  component: InvitesRoute,
});

function InvitesRoute() {
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const transport = useMemo(
    () => (dbStatus === 'loading' ? null : createAppInviteAdminTransport(db)),
    [db, dbStatus],
  );

  const hasList = useInviteList(transport).data?.ok === true;

  return (
    <PageContainer variant="read" columns={hasList ? 2 : 1}>
      <InvitesPanel transport={transport} />
    </PageContainer>
  );
}
