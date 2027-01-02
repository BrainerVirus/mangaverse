import { useMemo } from 'react';
import { createLazyFileRoute } from '@tanstack/react-router';
import { ProfilePage } from '@/features/account/components/ProfilePage.js';
import { createAppInviteAdminTransport } from '@/features/invites';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/profile')({
  component: ProfileRoute,
});

function ProfileRoute() {
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const dbReady = dbStatus === 'ready' && db !== null;
  const inviteTransport = useMemo(
    () => (dbStatus === 'loading' ? null : createAppInviteAdminTransport(db)),
    [db, dbStatus],
  );

  return <ProfilePage db={db} dbReady={dbReady} inviteTransport={inviteTransport} />;
}
