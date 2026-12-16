import { lazy, Suspense, useRef } from 'react';
import { useLingui } from '@lingui/react/macro';
import { useGSAP } from '@gsap/react';
import { getRouteApi, Link } from '@tanstack/react-router';
import { HardDrive, ShieldCheck, WifiOff } from 'lucide-react';
import { landingRise, useReducedMotion } from '@app/design-system/motion';
import {
  AmbientBackdrop,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageContainer,
  buttonSizes,
  buttonVariants,
  cn,
} from '@app/design-system';
import {
  useLocalDb,
  useLocalDbRetry,
  useLocalDbStatus,
} from '../../providers/local-db-provider.js';
import { LocaleScope } from '../../i18n/LocaleScope.js';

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
  const { t } = useLingui();

  if (status === 'error') {
    return (
      <div className="flex flex-col gap-2">
        <p role="alert">
          {t({ id: 'landing.openFailed', message: `Couldn’t open your library to sign in.` })}
        </p>
        <Button type="button" onClick={retry} variant="outline" size="lg" className="self-start">
          {t({ id: 'landing.retry', message: `Try again` })}
        </Button>
      </div>
    );
  }
  return (
    <Suspense
      fallback={<output>{t({ id: 'landing.opening', message: `Opening sign-in…` })}</output>}
    >
      <SyncSettingsSection db={db} dbReady={status === 'ready'} surface="plain" />
    </Suspense>
  );
}

export function LandingPage() {
  return (
    <LocaleScope>
      <LocalizedLandingPage />
    </LocaleScope>
  );
}

function LocalizedLandingPage() {
  const { t } = useLingui();
  const signingIn = indexRoute.useSearch({ select: (search) => search.signIn === true });
  // Kept across the sign-in toggle: the gate hands this back after verification,
  // so a visitor sent here from a deep link returns to it.
  const redirect = indexRoute.useSearch({ select: (search) => search.redirect });
  const stackRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  // The preference as it was at mount: the rise is a first-paint gesture, so a later
  // setting change must never replay it (or animate a page that mounted reduced).
  const mountReducedMotion = useRef(reducedMotion);

  // First paint only (m18): the hero blocks rise in where they stand; the sign-in
  // toggle swaps the second block in place without replaying the rise.
  useGSAP(
    () => {
      const stack = stackRef.current;
      if (stack)
        landingRise(Array.from(stack.children), { reducedMotion: mountReducedMotion.current });
    },
    { scope: stackRef, dependencies: [] },
  );

  return (
    <main className="relative isolate flex min-h-dvh items-center justify-center">
      <AmbientBackdrop />
      <PageContainer variant="read">
        <div ref={stackRef} className="relative flex flex-col gap-6">
          {/* Proposal §3.5 Sign-in and Landing: a decorative texture-hero band
              (no text over it, DESIGN.md §2.6), then the display wordmark, the
              promise, and the three value lines. */}
          {/* oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes. */}
          <div aria-hidden="true" className="texture-hero h-24 rounded-box" />
          <header className="flex flex-col gap-3">
            {/* oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes. */}
            <h1 className="type-display-xl text-foreground">MangaVerse</h1>
            <p className="type-body text-muted-foreground">
              {t({
                id: 'landing.promise',
                message: `Read manga, comics and webtoons. Your library stays on this device unless you choose to sync it.`,
              })}
            </p>
            <ul
              aria-label={t({ id: 'landing.highlights', message: `MangaVerse highlights` })}
              className="flex flex-col gap-2"
            >
              <li className="flex items-center gap-2">
                <HardDrive className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="type-body text-foreground">
                  {t({
                    id: 'landing.localFirst',
                    message: `Local-first — your library stays on this device`,
                  })}
                </span>
              </li>
              <li className="flex items-center gap-2">
                <WifiOff className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="type-body text-foreground">
                  {t({ id: 'landing.offline', message: `Works offline` })}
                </span>
              </li>
              <li className="flex items-center gap-2">
                <ShieldCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="type-body text-foreground">
                  {t({ id: 'landing.private', message: `Private — reading needs no account` })}
                </span>
              </li>
            </ul>
          </header>
          {signingIn ? (
            <>
              <Card>
                <CardHeader>
                  <CardTitle level={2}>{t({ id: 'landing.signIn', message: `Sign in` })}</CardTitle>
                </CardHeader>
                <CardContent>
                  <InvitedSignIn />
                </CardContent>
              </Card>
              {/* The form's Send code is the one primary action here; the way out stays
                  reachable as quiet, content-width links instead of two full-width bars. */}
              <div className="flex flex-wrap gap-2">
                <Link to="/onboarding" className={cn(buttonVariants.outline, buttonSizes.default)}>
                  {t({ id: 'landing.startLocal', message: `Start reading locally` })}
                </Link>
                <Link
                  to="/"
                  search={{ signIn: undefined, redirect }}
                  className={cn(buttonVariants.ghost, buttonSizes.default)}
                >
                  {t({ id: 'landing.back', message: `Back to welcome` })}
                </Link>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link to="/onboarding" className={cn(buttonVariants.default, buttonSizes.lg)}>
                {t({ id: 'landing.startLocal', message: `Start reading locally` })}
              </Link>
              <Link
                to="/"
                search={{ signIn: true, redirect }}
                className={cn(buttonVariants.outline, buttonSizes.lg)}
              >
                {t({ id: 'landing.signInInvited', message: `Sign in if invited` })}
              </Link>
            </div>
          )}
        </div>
      </PageContainer>
    </main>
  );
}
