import { SettingsSection, useStateReducer } from '@app/design-system';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  completeSignIn,
  deleteMySyncData,
  removeLocalSyncData,
  runSyncNow,
  signOut,
  startSignIn,
  uploadAfterGenerationStop,
  type PendingSignIn,
  type SignInChoice,
  type SyncRunOutcome,
} from '../actions.js';
import { readSyncConfig } from '../config.js';
import { syncQueryKeys } from '../query-keys.js';
import { EMPTY_SYNC_OVERVIEW, loadSyncOverview } from '../status.js';
import { SignInForm } from './SignInForm.js';
import { SyncDeleteDialog, SyncRemoveDialog } from './SyncConfirmDialogs.js';
import { SyncStatusPanel } from './SyncStatusPanel.js';
import { UploadPreviewDialog } from './UploadPreviewDialog.js';

export interface SyncSettingsSectionProps {
  readonly db: LocalDataHandle | null;
  readonly dbReady: boolean;
}

type ConfirmAction = 'delete' | 'remove';

const SECTION_DESCRIPTION = 'Optional. Copy library metadata and reading progress between devices.';

function syncMessage(outcome: SyncRunOutcome | undefined): string | null {
  if (outcome === undefined) return null;
  if (outcome.kind === 'synced') {
    return outcome.pushed === 0 && outcome.pulled === 0
      ? 'Already up to date.'
      : `Synced: ${outcome.pushed} uploaded, ${outcome.pulled} downloaded.`;
  }
  if (outcome.kind === 'signed-out' || outcome.kind === 'failed') return outcome.message;
  return null;
}

function UnavailableSection({ message }: { readonly message: string }) {
  return (
    <SettingsSection title="Sync" description={SECTION_DESCRIPTION}>
      <p className="type-body text-muted-foreground">{message}</p>
    </SettingsSection>
  );
}

/**
 * Settings → Sync (#227): invite sign-in, status, Sync now, delete-my-sync-data and
 * sign-out. A build without Supabase, or a window on the desktop data host, explains
 * itself instead of offering controls it cannot honor.
 */
export function SyncSettingsSection({ db, dbReady }: SyncSettingsSectionProps) {
  const config = readSyncConfig();
  const queryClient = useQueryClient();
  const [confirm, dispatchConfirm] = useStateReducer(
    (_previous: ConfirmAction | null, next: ConfirmAction | null) => next,
    null as ConfirmAction | null,
  );

  const overviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, config !== null),
    enabled: dbReady && db !== null,
  });
  const overview = overviewQuery.data ?? EMPTY_SYNC_OVERVIEW;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
  };

  const startMutation = useMutation({
    mutationFn: (input: { email: string; code: string }) => startSignIn(db, config!, input),
    onSettled: refresh,
  });
  const completeMutation = useMutation({
    mutationFn: (input: { pending: PendingSignIn; choice: SignInChoice }) =>
      completeSignIn(db, config!, input.pending, input.choice),
    onSuccess: (result) => {
      if (result.kind === 'signed-in') startMutation.reset();
    },
    onSettled: refresh,
  });
  const syncMutation = useMutation({
    mutationFn: () => runSyncNow(db, config!),
    onSettled: refresh,
  });
  const deleteMutation = useMutation({
    mutationFn: () => deleteMySyncData(db, config!),
    onSettled: (result) => {
      if (result?.kind === 'deleted') dispatchConfirm(null);
      refresh();
    },
  });
  const uploadAgainMutation = useMutation({
    mutationFn: () => uploadAfterGenerationStop(db, config!),
    onSettled: refresh,
  });

  if (config === null) {
    return (
      <UnavailableSection message="Sync isn’t configured in this build. MangaVerse works fully offline and without an account." />
    );
  }
  if (!dbReady || db === null) {
    return <UnavailableSection message="Sync status loads with your library." />;
  }
  if (overviewQuery.isLoading) {
    return <UnavailableSection message="Sync status loads with your library." />;
  }
  if (!overview.available) {
    return (
      <UnavailableSection message="Sync needs this device’s local database, which this build does not expose yet. Local reading and your library are unaffected." />
    );
  }

  const pending = startMutation.data?.kind === 'ready' ? startMutation.data.pending : null;

  return (
    <SettingsSection title="Sync" description={SECTION_DESCRIPTION}>
      {overview.signedIn ? (
        <SyncStatusPanel
          overview={overview}
          syncMessage={syncMessage(syncMutation.data)}
          syncFailed={syncMutation.data?.kind === 'failed'}
          isSyncing={syncMutation.isPending}
          isUploadingAgain={uploadAgainMutation.isPending}
          onSyncNow={() => syncMutation.mutate()}
          onSignOut={() => {
            signOut(db);
            refresh();
          }}
          onDelete={() => dispatchConfirm('delete')}
          onRemove={() => dispatchConfirm('remove')}
          onUploadAgain={() => uploadAgainMutation.mutate()}
        />
      ) : (
        <SignInForm
          isSubmitting={startMutation.isPending}
          error={startMutation.data?.kind === 'error' ? startMutation.data.message : null}
          onSubmit={(input) => startMutation.mutate(input)}
        />
      )}

      {pending !== null ? (
        <UploadPreviewDialog
          pending={pending}
          isSubmitting={completeMutation.isPending}
          error={completeMutation.data?.kind === 'error' ? completeMutation.data.message : null}
          onCancel={() => {
            completeMutation.reset();
            startMutation.reset();
          }}
          onChoose={(choice) => {
            completeMutation.reset();
            completeMutation.mutate({ pending, choice });
          }}
        />
      ) : null}

      <SyncDeleteDialog
        open={confirm === 'delete'}
        isDeleting={deleteMutation.isPending}
        error={deleteMutation.data?.kind === 'error' ? deleteMutation.data.message : null}
        onCancel={() => dispatchConfirm(null)}
        onConfirm={() => deleteMutation.mutate()}
      />
      <SyncRemoveDialog
        open={confirm === 'remove'}
        onCancel={() => dispatchConfirm(null)}
        onConfirm={() => {
          removeLocalSyncData(db);
          dispatchConfirm(null);
          refresh();
        }}
      />
    </SettingsSection>
  );
}
