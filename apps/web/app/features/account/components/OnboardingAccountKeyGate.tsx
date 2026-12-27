import { lazy, Suspense, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, PageContainer } from '@app/design-system';
import { ChromelessWordmark } from '@/components/ChromelessWordmark.js';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { LocaleScope } from '@/i18n/LocaleScope';
import { readSyncConfig } from '../../sync/config.js';
import { syncQueryKeys } from '../../sync/query-keys.js';
import { loadSyncOverview } from '../../sync/status.js';
import { loadAccountKeyOverview } from '../actions.js';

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

/**
 * Intercepts `/onboarding` for signed-in accounts that have not yet created their encryption key
 * or still need to open their encrypted data on this device (#764 E4). Passes straight through
 * for local-only desktop profiles and sync-unconfigured builds.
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

  if (!active || !signedIn) return <>{children}</>;

  const keyOverview =
    keyOverviewQuery.data?.kind === 'ready' ? keyOverviewQuery.data.overview : undefined;
  const needsKeyOpen =
    syncOverviewQuery.data?.keyNeeded === true || keyOverview?.keyNeeded === true;
  const needsKeySetup = keyOverview !== undefined && !keyOverview.hasServerKey && !needsKeyOpen;

  if (!needsKeyOpen && !needsKeySetup) return <>{children}</>;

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
                {needsKeyOpen ? (
                  <LazyOpenAccountDataPanel
                    db={db}
                    config={syncConfig}
                    waitingCopies={keyOverview?.waitingCopies ?? []}
                    onOpened={refreshSync}
                  />
                ) : (
                  <LazyProtectAccountStep
                    db={db}
                    config={syncConfig}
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
