import { useCallback, useSyncExternalStore } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import type { LibraryEntryId } from '@app/shared';
import type { LibraryUpdateReport } from '@/features/library';
import { libraryQueryKeys } from '@/features/library/query-keys.js';

/**
 * One library update check shared by the library digest and the command palette.
 * Only one queue run may be active at a time (a user-triggered action, O8a: no
 * background polling); both surfaces read this snapshot so a run started in one
 * shows as pending and disabled in the other.
 */
interface LibraryUpdateCheckSnapshot {
  readonly running: boolean;
  readonly report?: LibraryUpdateReport;
}

const SERVER_SNAPSHOT: LibraryUpdateCheckSnapshot = { running: false };
let snapshot: LibraryUpdateCheckSnapshot = SERVER_SNAPSHOT;
let active: Promise<LibraryUpdateReport | undefined> | null = null;
let controller: AbortController | null = null;
const listeners = new Set<() => void>();

function publish(next: LibraryUpdateCheckSnapshot): void {
  snapshot = next;
  for (const listener of [...listeners]) listener();
}

function subscribeLibraryUpdateCheck(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    // With no surface observing, a settled report is dropped so a fresh surface
    // reads the persisted report through its own query instead of stale state.
    if (listeners.size === 0 && active === null) snapshot = SERVER_SNAPSHOT;
  };
}

function getLibraryUpdateCheckSnapshot(): LibraryUpdateCheckSnapshot {
  return snapshot;
}

function getServerLibraryUpdateCheckSnapshot(): LibraryUpdateCheckSnapshot {
  return SERVER_SNAPSHOT;
}

interface RunLibraryUpdateCheckInput {
  readonly db: LocalDataHandle;
  readonly queryClient: QueryClient;
  readonly explicitContent: boolean;
  readonly entryIds?: readonly LibraryEntryId[];
}

function invalidateLibraryQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
}

/** Starts the explicit check; a second call while one runs returns the same result promise. */
function runLibraryUpdateCheck(
  input: RunLibraryUpdateCheckInput,
): Promise<LibraryUpdateReport | undefined> {
  if (active !== null) return active;
  const abort = new AbortController();
  controller = abort;
  let latest: LibraryUpdateReport | undefined = snapshot.report;
  publish({ running: true, ...(latest === undefined ? {} : { report: latest }) });

  const task = Promise.all([
    import('@/features/library/update-queue.js'),
    import('./library-update-provider.js'),
  ])
    .then(([{ runLibraryUpdateQueue }, { createLibraryUpdateProviderResolver }]) =>
      runLibraryUpdateQueue(input.db, {
        resolveProvider: createLibraryUpdateProviderResolver(input.db, input.explicitContent),
        signal: abort.signal,
        onProgress: (report) => {
          latest = report;
          publish({ running: true, report });
        },
        ...(input.entryIds === undefined ? {} : { entryIds: input.entryIds }),
      }),
    )
    .then(
      (report) => {
        latest = report;
        active = null;
        controller = null;
        publish({ running: false, report: latest });
        invalidateLibraryQueries(input.queryClient);
        return latest;
      },
      () => {
        // A storage failure also fails the library query; keep the last report.
        active = null;
        controller = null;
        publish({ running: false, ...(latest === undefined ? {} : { report: latest }) });
        invalidateLibraryQueries(input.queryClient);
        return latest;
      },
    );
  active = task;
  return task;
}

function cancelLibraryUpdateCheck(): void {
  controller?.abort();
}

async function clearLibraryUpdateCheckReport(
  db: LocalDataHandle | null,
  queryClient: QueryClient,
): Promise<void> {
  if (db === null) return;
  publish(snapshot.running ? { running: true } : { running: false });
  const { clearLibraryUpdateReport } = await import('@/features/library/update-queue.js');
  await clearLibraryUpdateReport(db);
  queryClient.removeQueries({ queryKey: libraryQueryKeys.updateReport() });
}

export interface UseLibraryUpdateCheckOptions {
  readonly db: LocalDataHandle | null;
  readonly queryClient: QueryClient;
  readonly explicitContent: boolean;
}

export interface LibraryUpdateCheckController {
  readonly running: boolean;
  readonly report: LibraryUpdateReport | undefined;
  readonly check: () => Promise<LibraryUpdateReport | undefined>;
  readonly cancel: () => void;
  readonly retry: (entryIds: readonly LibraryEntryId[]) => Promise<LibraryUpdateReport | undefined>;
  readonly clearReport: () => Promise<void>;
}

export function useLibraryUpdateCheck({
  db,
  queryClient,
  explicitContent,
}: UseLibraryUpdateCheckOptions): LibraryUpdateCheckController {
  const state = useSyncExternalStore(
    subscribeLibraryUpdateCheck,
    getLibraryUpdateCheckSnapshot,
    getServerLibraryUpdateCheckSnapshot,
  );
  const check = useCallback(() => {
    if (db === null) return Promise.resolve(undefined);
    return runLibraryUpdateCheck({ db, queryClient, explicitContent });
  }, [db, queryClient, explicitContent]);
  const retry = useCallback(
    (entryIds: readonly LibraryEntryId[]) => {
      if (db === null) return Promise.resolve(undefined);
      return runLibraryUpdateCheck({ db, queryClient, explicitContent, entryIds });
    },
    [db, queryClient, explicitContent],
  );
  const clearReport = useCallback(
    () => clearLibraryUpdateCheckReport(db, queryClient),
    [db, queryClient],
  );
  return {
    running: state.running,
    report: state.report,
    check,
    cancel: cancelLibraryUpdateCheck,
    retry,
    clearReport,
  };
}
