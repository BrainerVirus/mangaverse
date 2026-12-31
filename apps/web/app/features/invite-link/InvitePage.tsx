import { lazy, Suspense, type ReactNode } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { CircleAlert, LoaderCircle, RefreshCw } from '@app/design-system/icons';
import {
  Alert,
  AlertDescription,
  Button,
  Skeleton,
  StatusPage,
  ThemePet,
  buttonSizes,
  buttonVariants,
  cn,
} from '@app/design-system';
import { ChromelessWordmark } from '@/components/ChromelessWordmark.js';
import { ThemedStatusPage } from '@/components/StatusPage.js';
import { formatters } from '@/i18n/formatters';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useActivePet } from '@/lib/use-active-pet.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '@/providers/local-db-provider.js';
import type { PendingSignIn } from '../sync/actions.js';
import { UploadPreviewDialog } from '../sync/components/UploadPreviewDialog.js';
import { uploadRows } from '../sync/format.js';
import { useSignInFlow } from '../sync/useSignInFlow.js';
import { inviteLinkQueryKey, readInviteLink, type InviteLinkState } from './invite-link.js';

const LazyOpenAccountDataPanel = lazy(() =>
  import('../account/components/OpenAccountDataPanel.js').then((module) => ({
    default: module.OpenAccountDataPanel,
  })),
);

/** Whether signing in needs the user's choice about what is already on this device. */
function needsChoice(pending: PendingSignIn): boolean {
  return (
    pending.mode === 'second-account' || uploadRows(pending.counts).some((row) => row.count > 0)
  );
}

function Frame({ children }: { readonly children: ReactNode }) {
  return (
    <main id="main-content" className="flex min-h-dvh flex-col bg-background">
      <header className="page-frame">
        <div className="border-b border-border py-4">
          <ChromelessWordmark />
        </div>
      </header>
      <div className="flex flex-1 flex-col justify-center">{children}</div>
    </main>
  );
}

function PetArt({ mood }: { readonly mood: 'content' | 'worried' }) {
  return <ThemePet scene="alone" mood={mood} pet={useActivePet()} decorative />;
}

/** The button column under the copy, as wide as the page on phones. */
function Controls({ children }: { readonly children: ReactNode }) {
  return <div className="flex w-full max-w-100 flex-col gap-3">{children}</div>;
}

function CheckingInvite() {
  const { t } = useLingui();
  return (
    <StatusPage
      aria-busy="true"
      illustration={<PetArt mood="content" />}
      title={t({ id: 'invite.checking', message: 'Opening your invite' })}
    >
      <Controls>
        <Skeleton className="h-11 w-full" />
      </Controls>
    </StatusPage>
  );
}

function InviteUnavailable({ onRetry }: { readonly onRetry: () => void }) {
  const { t } = useLingui();
  return (
    <StatusPage
      focusHeading
      illustration={<PetArt mood="worried" />}
      title={t({ id: 'invite.unavailable.title', message: 'Your invite did not open' })}
      description={t({
        id: 'invite.unavailable.body',
        message: 'Check your connection and try again. Your link still works.',
      })}
    >
      <Controls>
        <Button size="lg" className="w-full" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          {t({ id: 'state.error.retry', message: 'Retry' })}
        </Button>
      </Controls>
    </StatusPage>
  );
}

function InviteGone() {
  const { t } = useLingui();
  return (
    <ThemedStatusPage
      scene="invite"
      focusHeading
      eyebrow={t({ id: 'invite.gone.eyebrow', message: 'Invite' })}
      title={t({ id: 'invite.gone.title', message: 'This link no longer works' })}
      description={t({
        id: 'invite.gone.body',
        message:
          'It was used or has expired. If you have an account, sign in with your email. If not, ask for a new invite.',
      })}
    >
      <Controls>
        <Link
          to="/"
          search={{ signIn: true }}
          className={cn(buttonVariants.default, buttonSizes.lg, 'w-full')}
        >
          {t({ id: 'invite.gone.signIn', message: 'Sign in with my email' })}
        </Link>
      </Controls>
    </ThemedStatusPage>
  );
}

/** Coming in with an invite: what its button does, and when it may be pressed. */
function useInviteSignIn(token: string) {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const flow = useSignInFlow(db, dbStatus === 'ready');

  // The link is used from the first accepted answer on, so nothing after it can go back.
  const markGone = () => {
    queryClient.setQueryData<InviteLinkState>(inviteLinkQueryKey(token), { kind: 'gone' });
  };
  const accept = async () => {
    const started = await flow.signIn({ invite: token });
    if (started.kind === 'error') {
      if (started.code === 'invite-gone' || started.code === 'invalid-code') markGone();
      return;
    }
    if (needsChoice(started.pending)) return;
    const completed = await flow.complete(started.pending, 'upload');
    if (completed.kind === 'error') markGone();
  };
  // A signed-in reader is on their way into the app, and must not spend a link meant for a guest.
  const signedIn = flow.isSignedIn || flow.overview.signedIn;
  const busy = flow.isSubmitting || flow.isCompleting || signedIn;
  const checking = dbStatus === 'loading' || (dbStatus === 'ready' && flow.overviewQuery.isPending);
  const dbFailed = dbStatus === 'error';
  return { accept, busy, checking, db, dbFailed, flow, markGone, retryDb };
}

function OpenInvite({
  token,
  invite,
}: {
  readonly token: string;
  readonly invite: Extract<InviteLinkState, { kind: 'open' }>;
}) {
  const { t } = useLingui();
  const { accept, busy, checking, db, dbFailed, flow, markGone, retryDb } = useInviteSignIn(token);
  const { email } = invite;
  const expires = formatters().day.format(new Date(invite.expiresAt));

  if (flow.overview.signedIn && flow.overview.keyNeeded && db !== null && flow.config !== null) {
    return (
      <div className="page-frame py-8">
        <div className="mx-auto w-full max-w-compact">
          <Suspense fallback={<Skeleton className="h-40 w-full" />}>
            <LazyOpenAccountDataPanel db={db} config={flow.config} onOpened={flow.refresh} />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <StatusPage
      focusHeading
      illustration={<PetArt mood="content" />}
      title={t({ id: 'invite.title', message: 'You are invited to MangaVerse' })}
      description={
        <span className="wrap-anywhere">
          <Trans id="invite.for">
            Invite for <strong className="text-foreground">{email}</strong>
          </Trans>
        </span>
      }
    >
      <Controls>
        {dbFailed || flow.startFailed ? (
          <Alert variant="destructive" density="compact" role="alert">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>
              {dbFailed
                ? t({ id: 'landing.openFailed', message: `Couldn’t open your library to sign in.` })
                : t({
                    id: 'invite.failed',
                    message: 'That did not work. Check your connection and try again.',
                  })}
            </AlertDescription>
          </Alert>
        ) : null}
        <Button
          size="lg"
          className="w-full"
          disabled={busy || checking}
          aria-busy={busy}
          onClick={() => {
            if (dbFailed) retryDb();
            // A rejection shows as `startFailed`.
            else void accept().catch(() => undefined);
          }}
        >
          {busy ? (
            <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          ) : null}
          {dbFailed
            ? t({ id: 'landing.retry', message: `Try again` })
            : t({ id: 'invite.accept', message: 'Come in' })}
        </Button>
        <p className="type-meta text-muted-foreground">
          {t({ id: 'invite.hint', message: `Works once. Expires on ${expires}.` })}
        </p>
      </Controls>
      {flow.pending !== null && needsChoice(flow.pending) ? (
        <UploadPreviewDialog
          pending={flow.pending}
          isSubmitting={flow.isCompleting}
          error={flow.completeError}
          onCancel={() => {
            flow.cancelPreview();
            markGone();
          }}
          onChoose={flow.choose}
        />
      ) : null}
    </StatusPage>
  );
}

function Invite() {
  // The page stays while the next one loads, and by then the address is already that page's.
  const token = useRouterState({
    select: ({ location, resolvedLocation }) =>
      (location.pathname === '/invite' ? location : (resolvedLocation ?? location)).hash,
  });
  const invite = useQuery({
    queryKey: inviteLinkQueryKey(token),
    queryFn: () => readInviteLink(token),
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
  });
  if (invite.data?.kind === 'open') return <OpenInvite token={token} invite={invite.data} />;
  if (invite.data?.kind === 'gone') return <InviteGone />;
  if (invite.isError && !invite.isFetching)
    return <InviteUnavailable onRetry={() => void invite.refetch()} />;
  return <CheckingInvite />;
}

/**
 * `/invite#<token>`: an invited person's way in, outside the app shell. The link is used only by
 * the button, because mail scanners open links.
 */
export function InvitePage() {
  return (
    <LocaleScope>
      <Frame>
        <Invite />
      </Frame>
    </LocaleScope>
  );
}
