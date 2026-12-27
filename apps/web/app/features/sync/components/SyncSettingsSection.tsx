import { lazy, Suspense, type ReactNode } from 'react';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { i18n } from '@/i18n/runtime';
import { feedback } from '@/lib/app-feedback';
import { LocaleScope } from '@/i18n/LocaleScope';
import { Button, SettingsSection, useStateReducer } from '@app/design-system';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  deleteMySyncData,
  removeLocalSyncData,
  runSyncNow,
  signOut,
  uploadAfterGenerationStop,
  type SyncRunOutcome,
} from '../actions.js';
import { syncQueryKeys } from '../query-keys.js';
import { useSignInFlow } from '../useSignInFlow.js';
import { hasDesktopBridge } from '../../diagnostics/create-app-platform-adapter.js';
import { SignInForm } from './SignInForm.js';
import { SyncDevicesPanel } from './SyncDevicesPanel.js';
import { SyncDeleteDialog, SyncRemoveDialog } from './SyncConfirmDialogs.js';
import { SyncStatusPanel } from './SyncStatusPanel.js';
import { UploadPreviewDialog } from './UploadPreviewDialog.js';

const LazyAccountEncryptionSection = lazy(() =>
  import('../../account/components/AccountEncryptionSection.js').then((module) => ({
    default: module.AccountEncryptionSection,
  })),
);

export interface SyncSettingsSectionProps {
  readonly db: LocalDataHandle | null;
  readonly dbReady: boolean;
  /**
   * `card` (Settings) frames the section as a settings card. `plain` (the landing) leaves the
   * content unframed inside the landing's own sign-in Card, which owns the heading
   * (proposal §3.5 Sign-in and Landing), so no second title repeats it.
   */
  readonly surface?: 'card' | 'plain';
  /** Explanatory sync notices are desktop-only; on web an account and syncing are assumed. */
  readonly isDesktop?: boolean;
}

interface SyncFrameProps {
  readonly surface: 'card' | 'plain';
  readonly isDesktop: boolean;
  readonly children: ReactNode;
}

function SyncFrame({ surface, isDesktop, children }: SyncFrameProps) {
  const { t } = useLingui();
  const title = t({ id: 'sync.title', message: `Sync` });
  // DESIGN.md §4 stacks: the status and signed-in devices panels are separate blocks, so
  // they need the shared 16px stack gap; without it the devices heading sits flush on the
  // status button row in the settings card and on the plain landing surface.
  const body = (
    <div className="flex flex-col gap-4" data-slot="sync-body">
      {children}
    </div>
  );

  if (surface === 'plain') return body;
  return (
    <SettingsSection
      title={title}
      {...(isDesktop
        ? {
            description: t({
              id: 'sync.description',
              message: `Optional. Copy library metadata and reading progress between devices.`,
            }),
          }
        : {})}
    >
      {body}
    </SettingsSection>
  );
}

type ConfirmAction = 'delete' | 'remove';

function syncMessage(outcome: SyncRunOutcome | undefined): string | null {
  if (outcome === undefined) return null;
  if (outcome.kind === 'synced') {
    const { pushed, pulled } = outcome;
    return pushed === 0 && pulled === 0
      ? i18n._(msg({ id: 'sync.upToDate', message: `Already up to date.` }))
      : i18n._(
          msg({
            id: 'sync.synced',
            comment: 'Counts of records sent to and received from the account.',
            message: `Synced: ${pushed} uploaded, ${pulled} downloaded.`,
          }),
        );
  }
  if (outcome.kind === 'failed' && outcome.code === 'storage-full') {
    return i18n._(
      msg({
        id: 'sync.storageFull',
        message: `Your account cloud storage is full. Local reading and saving still work. Delete sync data or remove items to free space.`,
      }),
    );
  }
  if (outcome.kind === 'failed' && outcome.code === 'update-needed') {
    return i18n._(
      msg({
        id: 'sync.updateNeeded',
        message: `This account uses end-to-end encryption. Update MangaVerse to continue syncing.`,
      }),
    );
  }
  if (outcome.kind === 'signed-out' || outcome.kind === 'failed') return outcome.message;
  return null;
}

interface UnavailableState {
  readonly message: string;
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
}

/**
 * Which unavailable note (if any) the section shows before the signed-in/out bodies, in the
 * original precedence: unconfigured build, database not ready, overview load error (with
 * Retry), overview loading, overview unavailable on this build. Messages are pre-translated by
 * the caller so this stays a pure decision over the query/config state.
 */
function unavailableState(input: {
  readonly configured: boolean;
  readonly dbReady: boolean;
  readonly isError: boolean;
  readonly isLoading: boolean;
  readonly available: boolean;
  readonly messages: {
    readonly notConfigured: string;
    readonly loading: string;
    readonly loadError: string;
    readonly unavailable: string;
    readonly retry: string;
  };
  readonly onRetry: () => void;
}): UnavailableState | null {
  if (!input.configured) return { message: input.messages.notConfigured };
  if (!input.dbReady) return { message: input.messages.loading };
  if (input.isError) {
    return {
      message: input.messages.loadError,
      onRetry: input.onRetry,
      retryLabel: input.messages.retry,
    };
  }
  if (input.isLoading) return { message: input.messages.loading };
  if (!input.available) return { message: input.messages.unavailable };
  return null;
}

function UnavailableSection({
  message,
  surface,
  isDesktop,
  onRetry,
  retryLabel,
}: {
  readonly message: string;
  readonly surface: 'card' | 'plain';
  readonly isDesktop: boolean;
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
}) {
  const { t } = useLingui();
  return (
    <SyncFrame surface={surface} isDesktop={isDesktop}>
      <p className="type-body text-muted-foreground">{message}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {retryLabel ?? t({ id: 'sync.retry', message: `Retry` })}
        </Button>
      ) : null}
    </SyncFrame>
  );
}

/**
 * Settings → Sync (#227/#481): email-code sign-in, status, Sync now, delete-my-sync-data and
 * sign-out. A build without Supabase, or a window on the desktop data host, explains
 * itself instead of offering controls it cannot honor.
 */
export function SyncSettingsSection(props: SyncSettingsSectionProps) {
  return (
    <LocaleScope>
      <LocalizedSyncSettingsSection {...props} />
    </LocaleScope>
  );
}

function LocalizedSyncSettingsSection({
  db,
  dbReady,
  surface = 'card',
  isDesktop = hasDesktopBridge(),
}: SyncSettingsSectionProps) {
  const { t } = useLingui();

  const queryClient = useQueryClient();
  const [confirm, dispatchConfirm] = useStateReducer(
    (_previous: ConfirmAction | null, next: ConfirmAction | null) => next,
    null as ConfirmAction | null,
  );
  const flow = useSignInFlow(db, dbReady);
  const {
    config,
    overviewQuery,
    overview,
    codeSent,
    pending,
    error,
    completeError,
    isRequesting,
    isSubmitting,
    isCompleting,
  } = flow;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
  };
  const endSession = (action: typeof signOut) => {
    void action(db)
      .catch((error: unknown) => {
        feedback.onFailure(error, {
          source: 'sync.signOut',
          feedback: {
            surface: 'toast',
            message: t({
              id: 'sync.cleanupFailed',
              message: `Could not finish signing out. A sync key may still be on this device.`,
            }),
          },
        });
      })
      .finally(refresh);
  };

  const deleteCleanupFailed = t({
    id: 'sync.deleteCleanupFailed',
    message: `Could not finish deleting sync data. A sync key may still be on this device.`,
  });

  const syncMutation = useMutation({
    mutationFn: () => runSyncNow(db, config!),
    onSettled: refresh,
  });
  const deleteMutation = useMutation({
    mutationFn: () => deleteMySyncData(db, config!),
    onError: (deleteError) => {
      feedback.onFailure(deleteError, {
        source: 'sync.delete',
        feedback: { surface: 'toast', message: deleteCleanupFailed },
      });
    },
    onSettled: (result) => {
      if (result?.kind === 'deleted') dispatchConfirm(null);
      refresh();
    },
  });
  const uploadAgainMutation = useMutation({
    mutationFn: () => uploadAfterGenerationStop(db, config!),
    onSettled: refresh,
  });

  const unavailable = unavailableState({
    configured: config !== null,
    dbReady: dbReady && db !== null,
    isError: overviewQuery.isError,
    isLoading: overviewQuery.isLoading,
    available: overview.available,
    messages: {
      notConfigured: t({
        id: 'sync.notConfigured',
        message: `Sync isn’t configured in this build. MangaVerse works fully offline and without an account.`,
      }),
      loading: t({ id: 'sync.loading', message: `Sync status loads with your library.` }),
      loadError: t({ id: 'sync.loadError', message: `Could not load sync status. Try again.` }),
      unavailable: t({
        id: 'sync.unavailable',
        message: `Sync needs this device’s local database, which this build does not expose yet. Local reading and your library are unaffected.`,
      }),
      retry: t({ id: 'sync.retry', message: `Retry` }),
    },
    onRetry: () => void overviewQuery.refetch(),
  });
  if (unavailable !== null) {
    return <UnavailableSection surface={surface} isDesktop={isDesktop} {...unavailable} />;
  }
  // Unreachable (the unavailable check above covers both), but it restores the non-null
  // narrowing for config/db that the early returns used to give the signed-in/out bodies.
  if (config === null || db === null) return null;

  return (
    <SyncFrame surface={surface} isDesktop={isDesktop}>
      {overview.signedIn ? (
        <SyncStatusPanel
          overview={overview}
          syncMessage={syncMessage(syncMutation.data)}
          syncFailed={syncMutation.data?.kind === 'failed'}
          isSyncing={syncMutation.isPending}
          isUploadingAgain={uploadAgainMutation.isPending}
          isDesktop={isDesktop}
          onSyncNow={() => syncMutation.mutate()}
          onSignOut={() => endSession(signOut)}
          onDelete={() => {
            deleteMutation.reset();
            dispatchConfirm('delete');
          }}
          onRemove={() => dispatchConfirm('remove')}
          onUploadAgain={() => uploadAgainMutation.mutate()}
        />
      ) : null}
      {overview.signedIn ? (
        <Suspense fallback={null}>
          <LazyAccountEncryptionSection
            db={db}
            config={config}
            keyNeededLocally={overview.keyNeeded}
          />
        </Suspense>
      ) : null}
      {overview.signedIn ? <SyncDevicesPanel db={db} config={config} /> : null}
      {!overview.signedIn ? (
        <SignInForm
          isRequesting={isRequesting}
          isSubmitting={isSubmitting}
          codeSent={codeSent}
          error={error}
          onRequestCode={flow.requestCode}
          onSubmit={flow.submitCode}
          onEditEmail={flow.editEmail}
        />
      ) : null}

      {pending !== null ? (
        <UploadPreviewDialog
          pending={pending}
          isSubmitting={isCompleting}
          error={completeError}
          isDesktop={isDesktop}
          onCancel={flow.cancelPreview}
          onChoose={flow.choose}
        />
      ) : null}

      <SyncDeleteDialog
        open={confirm === 'delete'}
        isDeleting={deleteMutation.isPending}
        error={
          deleteMutation.data?.kind === 'error'
            ? deleteMutation.data.message
            : deleteMutation.isError
              ? deleteCleanupFailed
              : null
        }
        onCancel={() => dispatchConfirm(null)}
        onConfirm={() => deleteMutation.mutate()}
      />
      <SyncRemoveDialog
        open={confirm === 'remove'}
        onCancel={() => dispatchConfirm(null)}
        onConfirm={() => {
          endSession(removeLocalSyncData);
          dispatchConfirm(null);
        }}
      />
    </SyncFrame>
  );
}
