import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { subscribeSyncSessionChanged } from '@/lib/sync-session-signal';
import type { Invitee, InviteeList } from './model.js';
import type { DisableResult, InviteAdminResult, InviteAdminTransport } from './transport.js';

/**
 * The invite list query, shared by the Advanced index (which only shows the Invites
 * entry when the list answers) and the Invites page, so opening the page from the index
 * renders the already-loaded list without a second request or a loading frame.
 *
 * The key carries a session epoch: any sign-in, sign-out or account switch (in this tab
 * or another) moves to a new key, so one account's list is never shown to the next.
 */

let sessionEpoch = 0;
const epochListeners = new Set<() => void>();

subscribeSyncSessionChanged(() => {
  sessionEpoch += 1;
  for (const listener of [...epochListeners]) listener();
});

function subscribeEpoch(listener: () => void): () => void {
  epochListeners.add(listener);
  return () => {
    epochListeners.delete(listener);
  };
}

function readEpoch(): number {
  return sessionEpoch;
}

export const inviteQueryKeys = {
  all: ['invite-admin'] as const,
  list: (epoch: number) => ['invite-admin', 'list', epoch] as const,
};

export function useInviteListKey() {
  return inviteQueryKeys.list(useSyncExternalStore(subscribeEpoch, readEpoch, readEpoch));
}

/**
 * `transport === null` means the local database is still opening: the query waits, so
 * the page shows its loading frame instead of a premature "not available".
 */
export function useInviteList(transport: InviteAdminTransport | null) {
  const queryKey = useInviteListKey();
  return useQuery({
    queryKey,
    queryFn: (): Promise<InviteAdminResult<InviteeList>> =>
      transport === null ? Promise.resolve({ ok: false, code: 'unavailable' }) : transport.list(),
    enabled: transport !== null,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

type ListResult = InviteAdminResult<InviteeList> | undefined;

function mapList(
  current: ListResult,
  update: (invitees: readonly Invitee[]) => readonly Invitee[],
): ListResult {
  if (current === undefined || !current.ok) return current;
  return { ok: true, value: { ...current.value, invitees: update(current.value.invitees) } };
}

function mapRow(current: ListResult, userId: string, update: (row: Invitee) => Invitee) {
  return mapList(current, (rows) => rows.map((row) => (row.userId === userId ? update(row) : row)));
}

/** A new invitee: confirmed, with a marker, never signed in. An existing one is unchanged. */
export function withInvited(current: ListResult, userId: string, email: string): ListResult {
  return mapList(current, (rows) =>
    rows.some((row) => row.userId === userId)
      ? rows
      : [
          ...rows,
          {
            userId,
            email,
            status: 'invited',
            hasSyncMarker: true,
            gatewayDisabled: null,
            lastSignInAt: null,
            disabledAt: null,
          },
        ],
  );
}

export function withDisabled(current: ListResult, userId: string, result: DisableResult) {
  return mapRow(current, userId, (row) => ({
    ...row,
    status: 'disabled',
    hasSyncMarker: false,
    gatewayDisabled: result.gatewayListed ?? row.gatewayDisabled,
    disabledAt: result.disabledAt,
  }));
}

export function withEnabled(current: ListResult, userId: string, gatewayListed: boolean | null) {
  return mapRow(current, userId, (row) => ({
    ...row,
    status: row.lastSignInAt === null ? 'invited' : 'active',
    hasSyncMarker: true,
    gatewayDisabled: gatewayListed ?? row.gatewayDisabled,
    disabledAt: null,
  }));
}

export function withRemoved(current: ListResult, userId: string): ListResult {
  return mapList(current, (rows) => rows.filter((row) => row.userId !== userId));
}
