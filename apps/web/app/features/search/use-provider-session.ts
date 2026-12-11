import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter';
import { readSyncConfig } from '@/features/sync/config';
import { syncQueryKeys } from '@/features/sync/query-keys';
import { loadSyncOverview } from '@/features/sync/status';
import { readGatewayConfig } from '@/lib/gateway-routing';
import { subscribeSyncSessionChanged } from '@/lib/sync-session-signal';
import { resolveSessionPrompt, type ProviderSessionFailure } from './session-state.js';

/**
 * The account state behind provider content (discover-pending-gate). Only a web
 * build that reaches providers through the gateway can gate on it: on desktop
 * the network is direct, so a signed-out desktop session never turns provider
 * content into a sign-in ask.
 *
 * The session is read from the same local overview Settings renders, so a
 * pending read is a database read, never a network round trip. Until it
 * resolves, `providerEnabled` is false: Discover and Search paint a neutral
 * skeleton and start no provider request, so the browser never shows provider
 * tabs or source branding for a session that turns out to be signed out.
 *
 * The overview key carries a session epoch. Sign-in, sign-out and an account
 * switch — in this tab or another — move to a new key, so the signed-out answer
 * that was cached before a sign-in can never be read afterwards (the
 * Detect -> prompt -> sign-in -> prompt loop).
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

/** True on a web build whose providers are only reachable through the gateway. */
function usesGatewaySession(): boolean {
  return readSyncConfig() !== null && !hasDesktopBridge() && readGatewayConfig() !== null;
}

export type ProviderSurface = 'discover' | 'search';

export interface ProviderAccountState {
  /** Whether this build gates provider content on a gateway session at all. */
  readonly gateway: boolean;
  /** The account read has not answered yet: paint a skeleton, not provider content. */
  readonly pending: boolean;
  /** The provider browser and its requests may run (no gateway, or signed in). */
  readonly providerEnabled: boolean;
  /** The stored account state; `undefined` until the local overview resolves. */
  readonly signedIn: boolean | undefined;
  /** The epoch the answer belongs to, so a prompt can be reset by a session change. */
  readonly epoch: number;
}

export function useProviderAccount(
  db: LocalDataHandle | null,
  dbReady: boolean,
): ProviderAccountState {
  const gateway = usesGatewaySession();
  const epoch = useSyncExternalStore(subscribeEpoch, readEpoch, readEpoch);

  const overviewQuery = useQuery({
    queryKey: [...syncQueryKeys.overview(), epoch],
    queryFn: () => loadSyncOverview(db, readSyncConfig() !== null),
    enabled: gateway && dbReady && db !== null,
  });

  if (!gateway) {
    return { gateway, pending: false, providerEnabled: true, signedIn: undefined, epoch };
  }

  const signedIn = overviewQuery.data?.signedIn;
  // A read that failed cannot prove the account is signed out: fail open, and let
  // the provider call's own typed refusal reach the prompt.
  const failed = overviewQuery.isError;
  const resolved = signedIn !== undefined || failed;
  return {
    gateway,
    pending: !resolved,
    providerEnabled: failed || signedIn === true,
    signedIn,
    epoch,
  };
}

/**
 * The prompt a provider surface shows, held across a refetch. TanStack clears a
 * failed query's error when the next fetch starts, so a bare "the error is gone"
 * would drop the prompt to content and paint it again when the retry refuses —
 * the oscillation acceptance names. A held failure survives an in-flight read and
 * is released when a read settles without a typed failure, or when the session
 * changes. The surface name keeps Discover and Search from clearing each other.
 */
let heldEpoch = -1;
const heldFailures = new Map<ProviderSurface, ProviderSessionFailure>();

export function useProviderSessionPrompt(
  surface: ProviderSurface,
  account: ProviderAccountState,
  failure: ProviderSessionFailure | undefined,
  fetching: boolean,
): ProviderSessionFailure | undefined {
  if (heldEpoch !== account.epoch) {
    heldEpoch = account.epoch;
    heldFailures.clear();
  }
  if (failure !== undefined) heldFailures.set(surface, failure);
  else if (!fetching) heldFailures.delete(surface);

  return account.gateway
    ? resolveSessionPrompt({
        signedIn: account.signedIn,
        failure: heldFailures.get(surface),
      })
    : undefined;
}
