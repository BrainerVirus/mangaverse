import type { AppDrizzleDb } from '@app/db';
import {
  applyExplicitContentGate,
  applyProviderUpdate,
  checkAllProviderUpdates,
  checkProviderUpdate,
  clearProviderActivity,
  extensionsQueryKeys,
  fetchProviderActivity,
  fetchProviderActivitySummary,
  loadProviderSettings,
  runProviderHealthCheck,
  type ActivityLevelFilter,
  type ExtensionsUpdateCheckSummary,
  type ExtensionsUpdateState,
  type InstalledProviderSummary,
  type ProviderActivityState,
  type ProviderHealthCheckReport,
  type ProviderHealthState,
  type ProviderUpdateCheck,
  type ProviderUpdateState,
} from '@app/extensions';
import type { ProviderManifest } from '@app/shared';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { actionFailureMessage } from './app-feedback.js';
import { trackAnswerDate } from './answer-date.js';
import { syncProviderNetworkAllowlist } from './provider-allowlist-sync.js';
import { createUserInitiatedFetch } from './provider-fetch.js';
import { currentProviderRefusal, getProviderBinding } from './provider-registry.js';
import { loadProviderCallSelection } from './provider-selection.js';
import { noteProviderFailure, noteProviderSuccess } from './provider-source-status.js';
import { flushLocalDb } from './local-db.js';
import { searchQueryKeys } from '@/features/search';
import { useOnlineStatus } from './use-online-status.js';

export interface ProviderActivityOperations {
  readonly state: ProviderActivityState;
  readonly lastHealthCheckAt: string | null;
}

export function useProviderActivity(
  db: AppDrizzleDb | null,
  providerId: string,
  enabled: boolean,
): ProviderActivityOperations {
  const queryClient = useQueryClient();
  const [level, setLevel] = useState<ActivityLevelFilter>('all');
  const query = useQuery({
    queryKey: extensionsQueryKeys.activity(providerId, level),
    queryFn: () => fetchProviderActivity(db!, providerId, level === 'all' ? undefined : level),
    enabled: enabled && db !== null,
  });
  const summary = useQuery({
    queryKey: extensionsQueryKeys.activity(providerId, 'summary'),
    queryFn: () => fetchProviderActivitySummary(db!, providerId),
    enabled: enabled && db !== null,
  });
  const clear = useMutation({
    mutationFn: async () => {
      if (db === null) throw new Error('Database is not ready.');
      await clearProviderActivity(db, providerId);
      await flushLocalDb();
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: extensionsQueryKeys.activity(providerId),
      });
    },
  });

  const logs = query.data ?? [];
  return {
    state: {
      logs,
      counts: summary.data?.counts ?? { total: 0, info: 0, errors: 0, warnings: 0 },
      isLoading: query.isLoading || summary.isLoading,
      error: query.isError
        ? actionFailureMessage(query.error, 'Provider operation failed.')
        : summary.isError
          ? actionFailureMessage(summary.error, 'Provider operation failed.')
          : null,
      level,
      onLevelChange: setLevel,
      onClear: () => clear.mutate(),
      isClearing: clear.isPending,
    },
    lastHealthCheckAt: summary.data?.lastHealthCheckAt ?? null,
  };
}

async function probeHealth(
  db: AppDrizzleDb,
  providerId: string,
  manifest: ProviderManifest | undefined,
  controller: AbortController,
  includeNetwork: boolean,
  explicitContent: boolean,
): Promise<ProviderHealthCheckReport> {
  // S15: no network probe through a held or revoked provider, read from
  // current device state rather than the last binding snapshot.
  const refused = (await currentProviderRefusal(db, providerId)) !== null;
  const binding = refused ? null : getProviderBinding(providerId);
  const provider = binding?.createProvider();
  const search = provider?.search?.bind(provider);
  const networkProbe =
    search !== undefined && manifest !== undefined
      ? async (signal: AbortSignal) => {
          const settings = applyExplicitContentGate(
            await loadProviderSettings(db, providerId),
            explicitContent,
          );
          const selection = await loadProviderCallSelection({
            db,
            manifestLanguages: manifest.languages,
            settings,
          });
          if (selection.resolution.noMatch) return;
          const answer = trackAnswerDate();
          await search(
            {
              manifest,
              providerId,
              settings,
              contentSelection: selection.contentSelection,
              contentSelectionResolution: selection.resolution,
              signal,
              onAnswerAge: answer.onAnswerAge,
            },
            { query: manifest.name, limit: 1 },
          ).catch((error: unknown) => {
            noteProviderFailure(db, { providerId, operation: 'health', error, signal });
            throw error;
          });
          noteProviderSuccess(db, providerId, answer);
        }
      : undefined;

  const report = await runProviderHealthCheck(providerId, {
    db,
    runtimeAvailable: (id) => getProviderBinding(id) !== null,
    includeNetwork: includeNetwork && networkProbe !== undefined,
    ...(networkProbe !== undefined ? { networkProbe } : {}),
    signal: controller.signal,
  });
  await flushLocalDb();
  return report;
}

/** "Check": one real call to the source, saved like any other. Whether it answered. */
export async function probeProviderNow(
  db: AppDrizzleDb,
  provider: { readonly id: string; readonly manifest: ProviderManifest },
  explicitContent: boolean,
): Promise<boolean> {
  const report = await probeHealth(
    db,
    provider.id,
    provider.manifest,
    new AbortController(),
    true,
    explicitContent,
  );
  return report.checks.every(({ status }) => status !== 'fail');
}

export interface ProviderHealthOperations {
  readonly state: ProviderHealthState;
}

export function useProviderHealth(
  db: AppDrizzleDb | null,
  providerId: string,
  options: {
    readonly enabled: boolean;
    readonly manifest: ProviderManifest | undefined;
    readonly canRunNetworkCheck: boolean;
    readonly lastCheckedAt: string | null;
    readonly explicitContent: boolean;
  },
): ProviderHealthOperations {
  const queryClient = useQueryClient();
  const [includeNetwork, setIncludeNetwork] = useState(false);
  const [report, setReport] = useState<ProviderHealthCheckReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const check = useMutation({
    mutationFn: async (network: boolean) => {
      if (db === null) throw new Error('Database is not ready.');
      const controller = new AbortController();
      controllerRef.current = controller;
      return probeHealth(
        db,
        providerId,
        options.manifest,
        controller,
        network,
        options.explicitContent,
      );
    },
    onSuccess: (next) => {
      setReport(next);
      setError(null);
      void queryClient.invalidateQueries({
        queryKey: extensionsQueryKeys.activity(providerId),
      });
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    },
    onError: (cause) => {
      setError(actionFailureMessage(cause, 'Provider operation failed.'));
    },
  });

  return {
    state: {
      report,
      isChecking: check.isPending,
      error,
      canRunNetworkCheck: options.enabled && options.canRunNetworkCheck,
      includeNetwork,
      onIncludeNetworkChange: setIncludeNetwork,
      onRun: () => check.mutate(includeNetwork),
      onCancel: () => controllerRef.current?.abort(),
      lastCheckedAt: options.lastCheckedAt,
    },
  };
}

type ProviderUpdateChecks = Readonly<Record<string, ProviderUpdateCheck>>;

/** How long a discovered update list is reused before `/extensions` checks again. */
const UPDATE_CHECK_STALE_MS = 30 * 60 * 1000;

/** Writes or drops (`undefined`) one provider's entry in every cached batch. */
function setCachedUpdateCheck(
  queryClient: QueryClient,
  providerId: string,
  check: ProviderUpdateCheck | undefined,
): void {
  queryClient.setQueriesData<ProviderUpdateChecks>(
    { queryKey: extensionsQueryKeys.updates() },
    (current) => {
      if (current === undefined) return current;
      const { [providerId]: _previous, ...rest } = current;
      return check === undefined ? rest : { ...rest, [providerId]: check };
    },
  );
}

const FAILED_CHECKS: ReadonlySet<string> = new Set(['network-error', 'invalid', 'cancelled']);

/** Checks that still describe the installed version of each provider. */
function currentChecks(
  data: ProviderUpdateChecks | undefined,
  providers: readonly InstalledProviderSummary[],
): ProviderUpdateChecks {
  const checks: Record<string, ProviderUpdateCheck> = {};
  for (const provider of providers) {
    const check = data?.[provider.id];
    if (check?.currentVersion === provider.version) checks[provider.id] = check;
  }
  return checks;
}

function summarizeChecks(checks: readonly ProviderUpdateCheck[]): ExtensionsUpdateCheckSummary {
  const failed = checks.filter((check) => FAILED_CHECKS.has(check.status)).length;
  if (checks.length === 0) return 'nothing';
  if (failed === checks.length) return 'failed';
  if (failed > 0) return 'partial';
  if (checks.some((check) => check.status === 'available')) return 'available';
  return checks.some((check) => check.status === 'not-offered') ? 'not-offered' : 'up-to-date';
}

/** Installs an already reviewed manifest and hands the new host set to main. */
export async function installReviewedUpdate(
  db: AppDrizzleDb,
  providerId: string,
  manifest: ProviderManifest,
): Promise<void> {
  const result = await applyProviderUpdate(providerId, manifest, { db });
  if (!result.ok) throw result.error;
  await flushLocalDb();
  // The new manifest may add or remove hosts; main must adopt the new set
  // before the next provider request (the full snapshot also drops removed ones).
  await syncProviderNetworkAllowlist(db);
}

/**
 * Update discovery for the extensions list: one throttled check of every
 * installed provider, skipped while offline, and a one-tap apply for updates
 * that widen nothing.
 */
export function useInstalledProviderUpdates(
  db: AppDrizzleDb | null,
  providers: readonly InstalledProviderSummary[],
  options: {
    readonly enabled: boolean;
    readonly onReviewUpdate: (providerId: string) => void;
  },
): ExtensionsUpdateState {
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const installed = providers
    .map((provider) => `${provider.id}@${provider.version}`)
    .sort()
    .join(' ');
  const query = useQuery({
    queryKey: extensionsQueryKeys.updates(installed),
    queryFn: async ({ signal }): Promise<ProviderUpdateChecks> => {
      const checks = await checkAllProviderUpdates({
        db: db!,
        fetch: createUserInitiatedFetch(),
        signal,
      });
      // A check can advance a publisher's revision floor; make that durable.
      await flushLocalDb();
      void queryClient.invalidateQueries({
        queryKey: [...extensionsQueryKeys.all, 'activity'],
      });
      return Object.fromEntries(checks.map((check) => [check.providerId, check]));
    },
    enabled: options.enabled && online && db !== null && providers.length > 0,
    staleTime: UPDATE_CHECK_STALE_MS,
    gcTime: UPDATE_CHECK_STALE_MS,
    retry: false,
    // Apply is bound to the reviewed manifest object, so never copy or merge it.
    structuralSharing: false,
    placeholderData: keepPreviousData,
  });

  // A kept-previous result can describe a version that is no longer installed.
  const checks = currentChecks(query.data, providers);

  // A check the user asked for reports its outcome; automatic ones stay quiet.
  const manual = useMutation({
    mutationFn: async (): Promise<ExtensionsUpdateCheckSummary | null> => {
      const result = await query.refetch();
      // A thrown check already shows its own error.
      if (result.isError) return null;
      return summarizeChecks(Object.values(currentChecks(result.data, providers)));
    },
  });

  const apply = useMutation({
    mutationFn: async (providerId: string) => {
      if (db === null) throw new Error('Database is not ready.');
      // Check again at tap time: a hold, a revocation or a new release since
      // the cached check must send the user to review instead.
      const fresh = await checkProviderUpdate(providerId, {
        db,
        fetch: createUserInitiatedFetch(),
      });
      if (fresh.status !== 'available' || fresh.remoteManifest === undefined) {
        setCachedUpdateCheck(queryClient, providerId, fresh);
        throw new Error(fresh.message ?? 'The update is no longer available.');
      }
      if (
        fresh.requiresConfirmation !== false ||
        fresh.remoteVersion !== checks[providerId]?.remoteVersion
      ) {
        setCachedUpdateCheck(queryClient, providerId, fresh);
        return { review: true };
      }
      await installReviewedUpdate(db, providerId, fresh.remoteManifest);
      setCachedUpdateCheck(queryClient, providerId, undefined);
      return { review: false };
    },
    onSuccess: ({ review }, providerId) => {
      if (review) options.onReviewUpdate(providerId);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
      // Stale only: the new installed set is a new key and checks itself.
      void queryClient.invalidateQueries({
        queryKey: extensionsQueryKeys.updates(),
        refetchType: 'none',
      });
    },
  });

  const failure = apply.error ?? query.error;
  return {
    checks,
    isChecking: query.isFetching,
    applyingProviderId: apply.isPending ? apply.variables : undefined,
    error: failure === null ? null : actionFailureMessage(failure, 'Provider operation failed.'),
    errorKind: apply.error === null ? 'check' : 'update',
    // Offline is a standing state, not a result: the list says so without a tap.
    checkSummary: online ? (manual.data ?? null) : 'offline',
    onCheckAll: () => {
      if (db === null || !online) return;
      apply.reset();
      manual.mutate();
    },
    onApplyUpdate: (providerId) => {
      if (apply.isPending) return;
      manual.reset();
      if (checks[providerId]?.requiresConfirmation !== false) {
        options.onReviewUpdate(providerId);
        return;
      }
      apply.mutate(providerId);
    },
    onReviewUpdate: options.onReviewUpdate,
  };
}

export interface ProviderUpdateOperations {
  readonly state: ProviderUpdateState;
}

export function useProviderUpdate(
  db: AppDrizzleDb | null,
  providerId: string,
  enabled: boolean,
  installedVersion?: string,
): ProviderUpdateOperations {
  const queryClient = useQueryClient();
  const [checkResult, setCheckResult] = useState<ProviderUpdateCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What this page checked, else what the list already discovered, so "Review
  // update" lands on the finding instead of an empty section.
  const isCurrent = (found: ProviderUpdateCheck) =>
    installedVersion === undefined || found.currentVersion === installedVersion;
  // Several cached batches can name this provider; the newest one wins.
  const discovered = queryClient
    .getQueriesData<ProviderUpdateChecks>({ queryKey: extensionsQueryKeys.updates() })
    .flatMap(([, checks]) => checks?.[providerId] ?? [])
    .filter(isCurrent)
    .reduce<ProviderUpdateCheck | undefined>(
      (newest, found) =>
        newest === undefined || found.checkedAt > newest.checkedAt ? found : newest,
      undefined,
    );
  const shown =
    checkResult?.providerId === providerId && isCurrent(checkResult)
      ? checkResult
      : discovered?.status === 'available'
        ? discovered
        : null;

  const check = useMutation({
    mutationFn: async () => {
      if (db === null) throw new Error('Database is not ready.');
      // Manifest checks run before a provider exists, so there is no allowlist;
      // main still applies its SSRF, redirect, size and time checks. A raw
      // renderer fetch would be blocked by the production `connect-src 'self'`.
      return checkProviderUpdate(providerId, { db, fetch: createUserInitiatedFetch() });
    },
    onSuccess: (result) => {
      setCheckResult(result);
      setError(null);
      setCachedUpdateCheck(queryClient, providerId, result);
      void queryClient.invalidateQueries({
        queryKey: extensionsQueryKeys.activity(providerId),
      });
    },
    onError: (cause) => {
      setError(actionFailureMessage(cause, 'Provider operation failed.'));
    },
  });

  const apply = useMutation({
    mutationFn: async (manifest: NonNullable<ProviderUpdateCheck['remoteManifest']>) => {
      if (db === null) throw new Error('Database is not ready.');
      await installReviewedUpdate(db, providerId, manifest);
    },
    onSuccess: () => {
      setCheckResult(null);
      setCachedUpdateCheck(queryClient, providerId, undefined);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({
        queryKey: extensionsQueryKeys.activity(providerId),
      });
    },
    onError: (cause) => {
      setError(actionFailureMessage(cause, 'Provider operation failed.'));
    },
  });

  return {
    state: {
      check: shown,
      isChecking: enabled && check.isPending,
      error,
      onCheck: () => check.mutate(),
      onApply: () => {
        if (shown?.remoteManifest !== undefined) {
          apply.mutate(shown.remoteManifest);
        }
      },
      isApplying: apply.isPending,
    },
  };
}
