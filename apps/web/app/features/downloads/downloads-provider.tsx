import {
  createContext,
  use,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useStateReducer } from '@app/design-system';
import type { ChapterId } from '@app/shared';

import { createAppPlatformAdapter } from '@/features/diagnostics/create-app-platform-adapter.js';
import { libraryQueryKeys } from '@/features/library/query-keys.js';
import { storageQueryKeys } from '@/features/storage/query-keys.js';
import { useLocalDb, useLocalDbStatus } from '../../providers/local-db-provider.js';
import type { DownloadEngine, DownloadEngineSnapshot } from './download-engine.js';
import { notifyDownloadStorageFull } from './notices.js';
import { downloadsQueryKeys } from './query-keys.js';
import type { DownloadProgress } from './types.js';

const DownloadsContext = createContext<DownloadEngine | null>(null);

/**
 * The engine's cache/database graph loads on first use. Kept at module scope:
 * React Compiler does not support a dynamic `import()` inside a component.
 */
const loadDownloadRuntime = () =>
  Promise.all([import('./download-engine.js'), import('./load-chapter.js')]);

const noopSubscribe = (): (() => void) => () => {};
const noSnapshot = (): DownloadEngineSnapshot | null => null;

interface DownloadsProviderProps {
  readonly children: ReactNode;
}

/**
 * One engine per window. It resumes queued and interrupted rows when the first
 * component subscribes, which is why the store is driven through `useSyncExternalStore`
 * rather than an effect.
 */
function DownloadRuntime({ engine }: { readonly engine: DownloadEngine | null }) {
  // Bind the store's methods once per engine: a new subscribe function every render
  // would make React tear down and re-subscribe on each paint.
  const store = useMemo(
    () =>
      engine === null
        ? null
        : {
            subscribe: (listener: () => void) => engine.subscribe(listener),
            getSnapshot: () => engine.getSnapshot(),
          },
    [engine],
  );
  useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getSnapshot ?? noSnapshot,
    noSnapshot,
  );
  return null;
}

export function DownloadsProvider({ children }: DownloadsProviderProps) {
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const adapter = useMemo(() => createAppPlatformAdapter(), []);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [engine, setEngine] = useStateReducer<DownloadEngine | null, DownloadEngine | null>(
    (_current, next) => next,
    null,
  );

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-download-engine: the engine owns async database/provider work and may only be created once the local database is ready; loading it through a dynamic import is what keeps the cache and database graph out of the entry chunk that gates first paint.
  useEffect(() => {
    if (dbStatus !== 'ready' || db === null) return;
    let cancelled = false;
    const loadEngine = async () => {
      const [engineModule, chapterModule] = await loadDownloadRuntime();
      if (cancelled) return;
      setEngine(
        engineModule.createDownloadEngine({
          db,
          adapter,
          readChapter: (chapterId) => chapterModule.readDownloadChapter(db, chapterId),
          loadChapter: (chapterId, signal) =>
            chapterModule.loadDownloadChapter(db, chapterId, signal),
          onChanged: () => {
            void queryClient.invalidateQueries({ queryKey: downloadsQueryKeys.all });
            // The library's bulk per-title offline map lives under `library` so chapter
            // changes refresh it too; a download write refreshes it explicitly.
            void queryClient.invalidateQueries({
              queryKey: libraryQueryKeys.offlineSummariesAll(),
            });
            void queryClient.invalidateQueries({ queryKey: storageQueryKeys.summary() });
          },
          onStorageFull: (download, chapterTitle) => {
            notifyDownloadStorageFull(
              download,
              chapterTitle,
              () => void navigate({ to: '/storage' }),
            );
          },
        }),
      );
    };
    void loadEngine();
    return () => {
      cancelled = true;
    };
  }, [adapter, db, dbStatus, navigate, queryClient, setEngine]);

  return (
    <DownloadsContext value={engine}>
      <DownloadRuntime engine={engine} />
      {children}
    </DownloadsContext>
  );
}

export function useDownloadEngine(): DownloadEngine | null {
  return use(DownloadsContext);
}

/** The live progress of the chapter currently downloading, or null. */
export function useDownloadProgress(): DownloadProgress | null {
  const engine = useDownloadEngine();
  const store = useMemo(
    () =>
      engine === null
        ? null
        : {
            subscribe: (listener: () => void) => engine.subscribe(listener),
            getSnapshot: () => engine.getSnapshot(),
          },
    [engine],
  );
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getSnapshot ?? noSnapshot,
    noSnapshot,
  );
  if (snapshot === null || snapshot.active === null) return null;
  return {
    chapterId: snapshot.active.chapterId as ChapterId,
    completedPages: snapshot.active.completedPages,
    pageCount: snapshot.active.pageCount,
  };
}
