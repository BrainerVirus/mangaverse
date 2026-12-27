import { lazy, Suspense, type ReactNode } from 'react';
import { useLingui } from '@lingui/react/macro';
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
  | { readonly kind: 'pending' }
  | { readonly kind: 'open'; readonly waitingCopies: readonly SyncWaitingCopy[] }
  | { readonly kind: 'setup' };

function decideKeyGateMode(input: {
  readonly active: boolean;
  readonly syncPending: boolean;
  readonly signedIn: boolean;
  readonly localKeyNeeded: boolean;
  readonly keyPending: boolean;
  readonly keyResult: Awaited<ReturnType<typeof loadAccountKeyOverview>> | undefined;
}): KeyGateMode {
  if (!input.active) return { kind: 'pass' };
  if (input.syncPending) return { kind: 'pending' };
  if (!input.signedIn) return { kind: 'pass' };
  if (input.keyPending) return { kind: 'pending' };
  const overview = input.keyResult?.kind === 'ready' ? input.keyResult.overview : undefined;
  const supported = overview?.supported === true;
  if (input.localKeyNeeded || (supported && overview.keyNeeded)) {
    return { kind: 'open', waitingCopies: overview?.waitingCopies ?? [] };
  }
  if (supported && overview.canSetUpKey && !overview.hasServerKey) {
    return { kind: 'setup' };
  }
  return { kind: 'pass' };
}

function KeyGatePendingSurface() {
  const { t } = useLingui();
  return (
    <output
      aria-label={t({ id: 'status.loadingPage', message: 'Loading page' })}
      className="block min-h-full"
    >
      <span className="sr-only">{t({ id: 'library.paginator.loading', message: 'Loading…' })}</span>
    </output>
  );
}

/**
 * Intercepts `/onboarding` for signed-in accounts on M6+ servers that must set up their first
 * encryption key or open their encrypted data (#764 E4). Passes straight through for local-only
 * desktop profiles, sync-unconfigured builds, pre-M6 servers (`supported: false`), and pre-E5
 * accounts that already hold readable rows (`canSetUpKey: false`).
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
    syncPending: syncOverviewQuery.isPending,
    signedIn,
    localKeyNeeded: syncOverviewQuery.data?.keyNeeded === true,
    keyPending: keyOverviewQuery.isPending,
    keyResult: keyOverviewQuery.data,
  });

  if (mode.kind === 'pass') return <>{children}</>;
  if (mode.kind === 'pending') {
    return (
      <LocaleScope>
        <KeyGatePendingSurface />
      </LocaleScope>
    );
  }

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
