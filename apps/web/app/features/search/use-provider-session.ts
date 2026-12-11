import { useQuery } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter';
import { readSyncConfig } from '@/features/sync/config';
import { syncQueryKeys } from '@/features/sync/query-keys';
import { loadSyncOverview } from '@/features/sync/status';
import { readGatewayConfig } from '@/lib/gateway-routing';
import { resolveSessionPrompt, type ProviderSessionFailure } from './session-state.js';

export interface ProviderSessionState {
  /** The compact sign-in prompt to show instead of provider error cards. */
  readonly prompt: ProviderSessionFailure | undefined;
  /** A refusal is settling while the local account state is still being read. */
  readonly pending: boolean;
}

/**
 * The account state behind provider content. Only a web build that reaches
 * providers through the gateway can gate on it: on desktop the network is direct,
 * so a signed-out desktop session never turns a real failure into a sign-in ask.
 *
 * `refused` is why the prompt is failure-led rather than proactive: a build with
 * no gateway keeps working signed out, and only a refused call should ever be
 * replaced. The overview itself is the same local read Settings renders, under the
 * same query key, so opening either surface first warms the other.
 */
export function useProviderSession(
  db: LocalDataHandle | null,
  dbReady: boolean,
  refused: boolean,
  failure: ProviderSessionFailure | undefined,
): ProviderSessionState {
  const configured = readSyncConfig() !== null;
  const gatewaySession = configured && !hasDesktopBridge() && readGatewayConfig() !== null;

  const overviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, configured),
    enabled: gatewaySession && dbReady && db !== null,
  });

  const pending =
    gatewaySession &&
    refused &&
    failure === undefined &&
    overviewQuery.data === undefined &&
    !overviewQuery.isError;

  return {
    prompt: gatewaySession
      ? resolveSessionPrompt({
          signedIn: overviewQuery.data?.signedIn,
          refused,
          failure,
        })
      : undefined,
    pending,
  };
}
