import { createLazyFileRoute } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  createSavedLibraryView,
  deleteSavedLibraryView,
  fetchLibrarySavedViews,
  fetchLibraryShelfCount,
  fetchShelfEditorOptions,
  libraryQueryKeys,
  updateSavedLibraryView,
  ShelvesSettingsPage,
} from '@/features/library';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/settings/shelves')({
  component: SettingsShelvesRoute,
});

function SettingsShelvesRoute() {
  return (
    <LocaleScope>
      <LocalizedSettingsShelvesRoute />
    </LocaleScope>
  );
}

function LocalizedSettingsShelvesRoute() {
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const queryClient = useQueryClient();
  const dbReady = dbStatus === 'ready' && db !== null;

  const shelves = useQuery({
    queryKey: libraryQueryKeys.savedViews(),
    queryFn: () => fetchLibrarySavedViews(db!),
    enabled: dbReady,
    staleTime: 0,
  });
  const options = useQuery({
    queryKey: libraryQueryKeys.shelfOptions(),
    queryFn: () => fetchShelfEditorOptions(db!),
    enabled: dbReady,
    staleTime: 0,
  });

  const refresh = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
  };
  const requireDb = () => {
    if (!dbReady) throw new Error('Local database is not ready.');
    return db!;
  };

  return (
    <ShelvesSettingsPage
      shelves={shelves.data}
      categories={options.data?.categories ?? []}
      providers={options.data?.providers ?? []}
      isLoading={dbStatus === 'loading' || (dbReady && (shelves.isPending || options.isPending))}
      isError={dbStatus === 'error' || (dbReady && (shelves.isError || options.isError))}
      onRetryLoad={() => {
        if (dbStatus === 'error') retryDb();
        else void refresh();
      }}
      onCreate={async (input) => {
        await createSavedLibraryView(requireDb(), input);
        await refresh();
      }}
      onUpdate={async (id, input) => {
        await updateSavedLibraryView(requireDb(), id, input);
        await refresh();
      }}
      onDelete={async (id) => {
        await deleteSavedLibraryView(requireDb(), id);
        await refresh();
      }}
      {...(dbReady
        ? {
            onPreview: (predicate: Parameters<typeof fetchLibraryShelfCount>[1]) =>
              fetchLibraryShelfCount(db!, predicate),
          }
        : {})}
    />
  );
}
