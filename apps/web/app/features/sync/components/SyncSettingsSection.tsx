import type { ReactNode } from 'react';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { i18n } from '@/i18n/runtime';
import { LocaleScope } from '@/i18n/LocaleScope';
import { Button, SettingsSection, useStateReducer } from '@app/design-system';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  cancelSignIn,
  completeSignIn,
  deleteMySyncData,
  removeLocalSyncData,
  requestSignInCode,
  runSyncNow,
  signOut,
  startSignIn,
  uploadAfterGenerationStop,
  type PendingSignIn,
  type RequestCodeResult,
  type SignInChoice,
  type StartSignInResult,
  type SyncRunOutcome,
} from '../actions.js';
import { readSyncConfig } from '../config.js';
import { syncQueryKeys } from '../query-keys.js';
import { EMPTY_SYNC_OVERVIEW, loadSyncOverview } from '../status.js';
import { SignInForm } from './SignInForm.js';
import { SyncDevicesPanel } from './SyncDevicesPanel.js';
import { SyncDeleteDialog, SyncRemoveDialog } from './SyncConfirmDialogs.js';
import { SyncStatusPanel } from './SyncStatusPanel.js';
import { UploadPreviewDialog } from './UploadPreviewDialog.js';

export interface SyncSettingsSectionProps {
  readonly db: LocalDataHandle | null;
  readonly dbReady: boolean;
  /**
   * `card` (Settings) frames the section as a settings card. `plain` (the landing) leaves the
   * content unframed inside the landing's own sign-in Card, which owns the heading
   * (proposal §3.5 Sign-in and Landing), so no second title repeats it.
   */
  readonly surface?: 'card' | 'plain';
}

interface SyncFrameProps {
  readonly surface: 'card' | 'plain';
  readonly children: ReactNode;
}

function SyncFrame({ surface, children }: SyncFrameProps) {
  const { t } = useLingui();
  const title = t({ id: 'sync.title', message: `Sync` });

  if (surface === 'plain') {
    return <div className="flex flex-col gap-3">{children}</div>;
  }
  return (
    <SettingsSection
      title={title}
      description={t({
        id: 'sync.description',
        message: `Optional. Copy library metadata and reading progress between devices.`,
      })}
    >
      {children}
    </SettingsSection>
  );
}

type ConfirmAction = 'delete' | 'remove';

/** The first sign-in step that failed, as the one line the form shows under its fields. */
function signInErrorMessage(
  request: RequestCodeResult | undefined,
  start: StartSignInResult | undefined,
): string | null {
  if (request?.kind === 'error') return request.message;
  if (start?.kind === 'error') return start.message;
  return null;
}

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
  onRetry,
  retryLabel,
}: {
  readonly message: string;
  readonly surface: 'card' | 'plain';
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
}) {
  const { t } = useLingui();
  return (
    <SyncFrame surface={surface}>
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

function LocalizedSyncSettingsSection({ db, dbReady, surface = 'card' }: SyncSettingsSectionProps) {
  const { t } = useLingui();

  const config = readSyncConfig();
  const queryClient = useQueryClient();
  const [confirm, dispatchConfirm] = useStateReducer(
    (_previous: ConfirmAction | null, next: ConfirmAction | null) => next,
    null as ConfirmAction | null,
  );
  // Stays true while the code step is open, including across a failed resend.
  const [codeSent, setCodeSent] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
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

  const requestMutation = useMutation({
    mutationFn: (email: string) => requestSignInCode(db, config!, email),
    onSuccess: (result) => {
      if (result.kind === 'sent') setCodeSent(true);
    },
    onSettled: refresh,
  });
  const startMutation = useMutation({
    mutationFn: (input: { email: string; code: string }) => startSignIn(db, config!, input),
    onSettled: refresh,
  });
  const completeMutation = useMutation({
    mutationFn: (input: { pending: PendingSignIn; choice: SignInChoice }) =>
      completeSignIn(db, config!, input.pending, input.choice),
    onSuccess: (result) => {
      if (result.kind === 'signed-in') {
        requestMutation.reset();
        startMutation.reset();
        setCodeSent(false);
      }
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
    return <UnavailableSection surface={surface} {...unavailable} />;
  }
  // Unreachable (the unavailable check above covers both), but it restores the non-null
  // narrowing for config/db that the early returns used to give the signed-in/out bodies.
  if (config === null || db === null) return null;

  const pending = startMutation.data?.kind === 'ready' ? startMutation.data.pending : null;

  return (
    <SyncFrame surface={surface}>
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
      ) : null}
      {overview.signedIn ? <SyncDevicesPanel db={db} config={config} /> : null}
      {!overview.signedIn ? (
        <SignInForm
          isRequesting={requestMutation.isPending}
          isSubmitting={startMutation.isPending}
          codeSent={codeSent}
          error={signInErrorMessage(requestMutation.data, startMutation.data)}
          onRequestCode={(email) => requestMutation.mutate(email)}
          onSubmit={(input) => startMutation.mutate(input)}
          onEditEmail={() => {
            requestMutation.reset();
            startMutation.reset();
            setCodeSent(false);
          }}
        />
      ) : null}

      {pending !== null ? (
        <UploadPreviewDialog
          pending={pending}
          isSubmitting={completeMutation.isPending}
          error={completeMutation.data?.kind === 'error' ? completeMutation.data.message : null}
          onCancel={() => {
            void cancelSignIn(db, pending).catch(refresh);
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
    </SyncFrame>
  );
}
