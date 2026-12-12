import { lazy, Suspense } from 'react';
import { getRouteApi, Link } from '@tanstack/react-router';
import {
  AmbientBackdrop,
  Button,
  PageContainer,
  PageHeader,
  buttonSizes,
  buttonVariants,
  cn,
} from '@app/design-system';
import {
  useLocalDb,
  useLocalDbRetry,
  useLocalDbStatus,
} from '../../providers/local-db-provider.js';

const indexRoute = getRouteApi('/');
const SyncSettingsSection = lazy(() =>
  import('../sync/components/SyncSettingsSection.js').then((module) => ({
    default: module.SyncSettingsSection,
  })),
);

function InvitedSignIn() {
  const db = useLocalDb();
  const status = useLocalDbStatus();
  const retry = useLocalDbRetry();

  if (status === 'error') {
    return (
      <div className="flex flex-col gap-2">
        <p role="alert">Couldn’t open your library to sign in.</p>
        <Button type="button" onClick={retry} variant="outline" size="lg" className="self-start">
          Try again
        </Button>
      </div>
    );
  }
  return (
    <Suspense fallback={<output>Opening sign-in…</output>}>
      <SyncSettingsSection db={db} dbReady={status === 'ready'} surface="plain" />
    </Suspense>
  );
}

export function LandingPage() {
  const signingIn = indexRoute.useSearch({ select: (search) => search.signIn === true });
  // Kept across the sign-in toggle: the gate hands this back after verification,
  // so a visitor sent here from a deep link returns to it.
  const redirect = indexRoute.useSearch({ select: (search) => search.redirect });

  return (
    <main className="relative isolate flex min-h-dvh items-center justify-center">
      <AmbientBackdrop />
      <PageContainer variant="read">
        <div className="relative flex flex-col gap-6">
          <PageHeader
            title="MangaVerse"
            description="Read manga, comics and webtoons. Your library stays on this device unless you choose to sync it."
          />
          {signingIn ? (
            <>
              <InvitedSignIn />
              {/* The form's Send code is the one primary action here; the way out stays
                  reachable as quiet, content-width links instead of two full-width bars. */}
              <div className="flex flex-wrap gap-2">
                <Link to="/onboarding" className={cn(buttonVariants.outline, buttonSizes.default)}>
                  Start reading locally
                </Link>
                <Link
                  to="/"
                  search={{ signIn: undefined, redirect }}
                  className={cn(buttonVariants.ghost, buttonSizes.default)}
                >
                  Back to welcome
                </Link>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link to="/onboarding" className={cn(buttonVariants.default, buttonSizes.lg)}>
                Start reading locally
              </Link>
              <Link
                to="/"
                search={{ signIn: true, redirect }}
                className={cn(buttonVariants.outline, buttonSizes.lg)}
              >
                Sign in if invited
              </Link>
            </div>
          )}
        </div>
      </PageContainer>
    </main>
  );
}
