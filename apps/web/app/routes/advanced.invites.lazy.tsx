import { useMemo } from 'react';
import { createLazyFileRoute } from '@tanstack/react-router';
import { PageContainer } from '@app/design-system';
import { createAppInviteAdminTransport, InvitesPanel } from '@/features/invites';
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

  return (
    <PageContainer variant="read">
      <InvitesPanel transport={transport} />
    </PageContainer>
  );
}
