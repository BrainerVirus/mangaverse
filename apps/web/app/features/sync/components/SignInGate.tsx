import { lazy, Suspense } from 'react';
import { useLingui } from '@lingui/react/macro';
import { CircleAlert } from '@app/design-system/icons';
import { Alert, AlertDescription, Button } from '@app/design-system';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { LocaleScope } from '@/i18n/LocaleScope';
import { accountGateRequired } from '@/lib/account-gate.js';
import type { PendingSignIn } from '../actions.js';
import { uploadRows } from '../format.js';
import { useSignInFlow } from '../useSignInFlow.js';
import { SignInSkeleton } from './SignInSkeleton.js';
import { SignInForm } from './SignInForm.js';
import { UploadPreviewDialog } from './UploadPreviewDialog.js';

/** Whether signing in on the online web app needs the user's choice about existing local data. */
function needsUploadChoice(pending: PendingSignIn): boolean {
  return (
    pending.mode === 'second-account' || uploadRows(pending.counts).some((row) => row.count > 0)
  );
}

const LazyOpenAccountDataPanel = lazy(() =>
  import('../../account/components/OpenAccountDataPanel.js').then((module) => ({
    default: module.OpenAccountDataPanel,
  })),
);

export interface SignInGateProps {
  readonly db: LocalDataHandle | null;
  readonly dbReady: boolean;
  /** True when the local database failed to open; retry restarts it. */
  readonly dbFailed?: boolean;
  readonly onRetryDb?: () => void;
  /** Focus the email field when the visitor just opened the sign-in panel. */
  readonly autoFocusEmail?: boolean;
}

/**
 * The landing's focused sign-in flow: only the invite-only email-code form and its
 * upload preview, never the Settings → Sync status panels. While the database or the
 * session overview loads it paints the form-shaped skeleton; failures are a
 * destructive alert with Retry; an already signed-in device says so as a polite output
 * while the account gate hands it on.
 */
export function SignInGate(props: SignInGateProps) {
  return (
    <LocaleScope>
      <LocalizedSignInGate {...props} />
    </LocaleScope>
  );
}

function SignInGateForm({
  flow,
  autoFocusEmail,
}: {
  readonly flow: ReturnType<typeof useSignInFlow>;
  readonly autoFocusEmail: boolean;
}) {
  const webAccountOnly = accountGateRequired();
  const showPreview = flow.pending !== null && (!webAccountOnly || needsUploadChoice(flow.pending));
  const formError = flow.error ?? (!showPreview ? flow.completeError : null);

  return (
    <>
      <SignInForm
        variant="gate"
        autoFocusEmail={autoFocusEmail}
        isRequesting={flow.isRequesting}
        isSubmitting={flow.isSubmitting || (!showPreview && flow.isCompleting)}
        codeSent={flow.codeSent}
        error={formError}
        onRequestCode={flow.requestCode}
        onSubmit={async (input) => {
          const started = await flow.submitCode(input);
          if (started.kind === 'ready' && webAccountOnly && !needsUploadChoice(started.pending)) {
            await flow.complete(started.pending, 'upload');
          }
        }}
        onEditEmail={flow.editEmail}
      />
      {showPreview && flow.pending !== null ? (
        <UploadPreviewDialog
          pending={flow.pending}
          isSubmitting={flow.isCompleting}
          error={flow.completeError}
          onCancel={flow.cancelPreview}
          onChoose={flow.choose}
        />
      ) : null}
    </>
  );
}

function LocalizedSignInGate({
  db,
  dbReady,
  dbFailed = false,
  onRetryDb,
  autoFocusEmail = false,
}: SignInGateProps) {
  const { t } = useLingui();
  const flow = useSignInFlow(db, dbReady && !dbFailed);

  if (dbFailed) {
    return (
      <div className="flex flex-col gap-3">
        <Alert variant="destructive" density="compact" role="alert">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>
            {t({ id: 'landing.openFailed', message: `Couldn’t open your library to sign in.` })}
          </AlertDescription>
        </Alert>
        <Button type="button" size="lg" className="w-full" onClick={onRetryDb}>
          {t({ id: 'landing.retry', message: `Try again` })}
        </Button>
      </div>
    );
  }

  if (!dbReady || db === null) return <SignInSkeleton />;

  if (flow.config === null) {
    return (
      <p className="type-body text-muted-foreground">
        {t({
          id: 'sync.notConfigured',
          message: `Sync isn’t configured in this build. MangaVerse works fully offline and without an account.`,
        })}
      </p>
    );
  }

  if (flow.overviewQuery.isError) {
    return (
      <div className="flex flex-col gap-3">
        <Alert variant="destructive" density="compact" role="alert">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>
            {t({
              id: 'sync.loadError',
              message: `Could not load sync status. Try again.`,
            })}
          </AlertDescription>
        </Alert>
        <Button
          type="button"
          size="lg"
          className="w-full"
          onClick={() => void flow.overviewQuery.refetch()}
        >
          {t({ id: 'sync.retry', message: `Retry` })}
        </Button>
      </div>
    );
  }

  if (flow.overviewQuery.isPending) return <SignInSkeleton />;

  if (flow.overview.signedIn && flow.overview.keyNeeded) {
    return (
      <Suspense fallback={<SignInSkeleton />}>
        <LazyOpenAccountDataPanel db={db} config={flow.config} onOpened={flow.refresh} />
      </Suspense>
    );
  }

  if (flow.overview.signedIn) {
    return (
      <output className="block type-body text-muted-foreground">
        {t({ id: 'landing.signedInOpening', message: `Signed in. Opening MangaVerse…` })}
      </output>
    );
  }

  return <SignInGateForm flow={flow} autoFocusEmail={autoFocusEmail} />;
}
