import { lazy, Suspense, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, PageContainer } from '@app/design-system';
import { ChromelessWordmark } from '@/components/ChromelessWordmark.js';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { LocaleScope } from '@/i18n/LocaleScope';
import { readSyncConfig } from '../../sync/config.js';
import { syncQueryKeys } from '../../sync/query-keys.js';
import { loadSyncOverview } from '../../sync/status.js';
import { loadAccountKeyOverview, type SyncWaitingCopy } from '../actions.js';

const LazyProtectAccountStep = lazy(() =>
  import('./ProtectAccountStep.js').then((module) => ({ default: module.ProtectAccountStep })),
);
const LazyOpenAccountDataPanel = lazy(() =>
  import('./OpenAccountDataPanel.js').then((module) => ({ default: module.OpenAccountDataPanel })),
);

export interface OnboardingAccountKeyGateProps {
  readonly db: LocalDataHandle | null;
  readonly dbReady: boolean;
  readonly children: ReactNode;
}

type KeyGateMode =
  | { readonly kind: 'pass' }
  | { readonly kind: 'open'; readonly waitingCopies: readonly SyncWaitingCopy[] }
  | { readonly kind: 'setup'; readonly hasReadableData: boolean };

function decideKeyGateMode(input: {
  readonly active: boolean;
  readonly signedIn: boolean;
  readonly localKeyNeeded: boolean;
  readonly localKeySetupNeeded: boolean;
  readonly keyResult: Awaited<ReturnType<typeof loadAccountKeyOverview>> | undefined;
}): KeyGateMode {
  if (!input.active || !input.signedIn) return { kind: 'pass' };
  const overview = input.keyResult?.kind === 'ready' ? input.keyResult.overview : undefined;
  if (overview === undefined) {
    if (input.localKeyNeeded) return { kind: 'open', waitingCopies: [] };
    if (input.localKeySetupNeeded) return { kind: 'setup', hasReadableData: false };
    return { kind: 'pass' };
  }
  if (!overview.supported) return { kind: 'pass' };
  if (overview.keyNeeded) {
    return { kind: 'open', waitingCopies: overview.waitingCopies };
  }
  if (overview.canSetUpKey && !overview.hasServerKey) {
    return { kind: 'setup', hasReadableData: overview.hasReadableData };
  }
  return { kind: 'pass' };
}

/**
 * Intercepts `/onboarding` for signed-in accounts on M6+ servers that must set up their first
 * encryption key or open their encrypted data (#764 E4). Uses the synchronously-known local
 * `sync_state` flags (`keyNeeded`, `keySetupNeeded`) recorded during sign-in so neither pre-M6
 * servers nor brand-new M6 accounts ever flash an empty loading frame between landing and setup.
 */
export function OnboardingAccountKeyGate({ db, dbReady, children }: OnboardingAccountKeyGateProps) {
  const queryClient = useQueryClient();
  const syncConfig = readSyncConfig();
  const active = syncConfig !== null && dbReady && db !== null;

  const syncOverviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, syncConfig !== null),
    enabled: active,
  });
  const signedIn = syncOverviewQuery.data?.signedIn === true;
  const keyOverviewQuery = useQuery({
    queryKey: syncQueryKeys.keyOverview(),
    queryFn: () => loadAccountKeyOverview(db!, syncConfig!),
    enabled: active && signedIn,
    retry: false,
  });

  const mode = decideKeyGateMode({
    active,
    signedIn,
    localKeyNeeded: syncOverviewQuery.data?.keyNeeded === true,
    localKeySetupNeeded: syncOverviewQuery.data?.keySetupNeeded === true,
    keyResult: keyOverviewQuery.data,
  });

  if (mode.kind === 'pass') return <>{children}</>;

  const refreshSync = () => {
    void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
  };

  return (
    <LocaleScope>
      <PageContainer variant="read" columns={1}>
        <div className="flex flex-col gap-6 py-4">
          <ChromelessWordmark />
          <Card>
            <div className="p-6">
              <Suspense fallback={null}>
                {mode.kind === 'open' ? (
                  <LazyOpenAccountDataPanel
                    db={db!}
                    config={syncConfig!}
                    waitingCopies={mode.waitingCopies}
                    onOpened={refreshSync}
                  />
                ) : (
                  <LazyProtectAccountStep
                    db={db!}
                    config={syncConfig!}
                    hasReadableData={mode.hasReadableData}
                    onComplete={refreshSync}
                    onKeyExists={refreshSync}
                  />
                )}
              </Suspense>
            </div>
          </Card>
        </div>
      </PageContainer>
    </LocaleScope>
  );
}
