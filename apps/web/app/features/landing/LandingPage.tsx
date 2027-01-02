import { lazy, Suspense, useRef } from 'react';
import { useLingui } from '@lingui/react/macro';
import { useGSAP } from '@gsap/react';
import { Link, useSearch } from '@tanstack/react-router';
import { BookOpen, Cloud, CloudOff, Lock } from '@app/design-system/icons';
import { landingRise, useReducedMotion } from '@app/design-system/motion';
import { AmbientBackdrop, Badge, Card, buttonSizes, buttonVariants, cn } from '@app/design-system';
import { BrandLogo } from '../../components/BrandLogo.js';
import { readSyncConfig } from '../sync/config.js';
import { accountGateRequired } from '../../lib/account-gate.js';
import {
  useLocalDb,
  useLocalDbRetry,
  useLocalDbStatus,
} from '../../providers/local-db-provider.js';
import { LocaleScope } from '../../i18n/LocaleScope.js';
import { LandingCoverStrip } from './LandingCovers.js';
import { SignInSkeleton } from '../sync/components/SignInSkeleton.js';

const SignInGate = lazy(() =>
  import('../sync/components/SignInGate.js').then((module) => ({
    default: module.SignInGate,
  })),
);

function Highlights({ onlineOnly }: { readonly onlineOnly: boolean }) {
  const { t } = useLingui();
  const items = onlineOnly
    ? ([
        {
          key: 'sync',
          icon: Cloud,
          title: t({ id: 'landing.highlightOnlineSyncTitle', message: `Synced library` }),
          body: t({
            id: 'landing.highlightOnlineSyncBody',
            message: `Your shelf and reading progress stay in sync across devices.`,
          }),
        },
        {
          key: 'reader',
          icon: BookOpen,
          title: t({ id: 'landing.highlightReaderTitle', message: `Calm reader` }),
          body: t({
            id: 'landing.highlightReaderBody',
            message: `Distraction-free reading for manga, comics and webtoons.`,
          }),
        },
        {
          key: 'private',
          icon: Lock,
          title: t({ id: 'landing.highlightPrivateTitle', message: `Private` }),
          body: t({
            id: 'landing.highlightPrivateBody',
            message: `No ads, no tracking, shops you choose.`,
          }),
        },
      ] as const)
    : ([
        {
          key: 'local',
          icon: CloudOff,
          title: t({ id: 'landing.highlightLocalTitle', message: `Local-first` }),
          body: t({
            id: 'landing.highlightLocalBody',
            message: `Your shelf lives on your device and works offline.`,
          }),
        },
        {
          key: 'sync',
          icon: Cloud,
          title: t({ id: 'landing.highlightSyncTitle', message: `Optional sync` }),
          body: t({
            id: 'landing.highlightSyncBody',
            message: `Progress and library across devices.`,
          }),
        },
        {
          key: 'private',
          icon: Lock,
          title: t({ id: 'landing.highlightPrivateTitle', message: `Private` }),
          body: t({
            id: 'landing.highlightPrivateBody',
            message: `No ads, no tracking, shops you choose.`,
          }),
        },
      ] as const);
  return (
    <ul
      aria-label={t({ id: 'landing.highlights', message: `MangaVerse highlights` })}
      className="mt-2 hidden w-full gap-x-8 gap-y-3 desktop:grid min-[1536px]:mt-6 min-[1536px]:grid-cols-3"
    >
      {items.map(({ key, icon: Icon, title, body }) => (
        <li key={key} className="flex items-start gap-3">
          <Icon className="mt-0.5 size-5 shrink-0 text-foreground" aria-hidden="true" />
          <span className="type-body text-muted-foreground">
            <b className="block font-semibold text-foreground">{title}</b>
            {body}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PanelHeader({ description }: { readonly description: string }) {
  const { t } = useLingui();
  return (
    <header className="flex flex-col gap-1.5">
      <h2 className="type-title text-foreground">
        {t({ id: 'signin.title', message: `Sign in to sync` })}
      </h2>
      <p className="type-body text-muted-foreground">{description}</p>
    </header>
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
  // Not strictly of `/`: after a sign-in the landing stays while the next page loads, and by then
  // the address is already that page's.
  const signingIn = useSearch({ strict: false, select: (search) => search.signIn === true });
  // Kept across the sign-in toggle: the gate hands this back after verification,
  // so a visitor sent here from a deep link returns to it.
  const redirect = useSearch({ strict: false, select: (search) => search.redirect });
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const stackRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  // The preference as it was at mount: the rise is a first-paint gesture, so a later
  // setting change must never replay it (or animate a page that mounted reduced).
  const mountReducedMotion = useRef(reducedMotion);

  const syncConfigured = readSyncConfig() !== null;
  const gateRequired = accountGateRequired();
  const showGate = gateRequired || (syncConfigured && signingIn);

  // First paint only (m18): the header and the hero/card grid rise in where they stand;
  // the sign-in toggle swaps the panel contents in place without replaying the rise.
  useGSAP(
    () => {
      const stack = stackRef.current;
      if (stack)
        landingRise(Array.from(stack.children), { reducedMotion: mountReducedMotion.current });
    },
    { scope: stackRef, dependencies: [] },
  );

  const inviteIntro = t({
    id: 'signin.gateIntro',
    message: `Enter your invite email and we’ll send a 6-digit code. Sync is invite-only, and there is no public sign-up.`,
  });

  return (
    // Option A "Hero + Action Card": top-aligned, never vertically centred, so a step
    // change, error, keyboard or resize grows the panel downward without moving the hero.
    <main
      id="main-content"
      data-landing
      className="relative isolate flex min-h-dvh flex-col overflow-x-clip"
    >
      <AmbientBackdrop />
      {/* The theme's hero texture as a decorative band behind the hero only (no text over
          it; DESIGN.md §2.6), fading out before the form. */}
      <div
        aria-hidden="true"
        className="texture-hero pointer-events-none absolute inset-x-0 top-0 h-75 mask-b-from-30%"
      />
      <div ref={stackRef} className="relative flex flex-1 flex-col">
        <header className="relative flex items-center page-frame py-4 tablet:py-5">
          <span className="inline-flex items-center gap-2.5">
            <BrandLogo />
            <span data-wordmark className="text-lg leading-none text-foreground">
              MangaVerse
            </span>
          </span>
        </header>
        <div className="relative mx-auto flex w-full max-w-130 flex-col pb-12 tablet:pt-10 landing-frame desktop:max-w-none desktop:flex-row desktop:items-start desktop:py-18">
          <section className="flex min-w-0 flex-col items-center gap-3.5 text-center desktop:flex-1 desktop:items-start desktop:text-left">
            {syncConfigured ? (
              <Badge as="span" variant="soft">
                {t({ id: 'landing.inviteBadge', message: `Invite-only preview` })}
              </Badge>
            ) : null}
            {/* oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes. */}
            <h1 className="landing-headline type-display-xl flex min-h-27 items-center text-balance text-foreground tablet:min-h-33 desktop:min-h-0">
              {t({
                id: 'landing.headline',
                message: `Your manga shelf, everywhere you read.`,
              })}
            </h1>
            {/* oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes. */}
            <p className="type-body-lg max-w-md text-muted-foreground">
              {gateRequired
                ? t({
                    id: 'landing.promiseOnline',
                    message: `A calm reader for manga, comics and webtoons. Sign in with your invite to keep your shelf in sync.`,
                  })
                : t({
                    id: 'landing.promise',
                    message: `A calm, local-first reader for manga, comics and webtoons. Sign in to sync, or just start reading.`,
                  })}
            </p>
            <LandingCoverStrip />
            <Highlights onlineOnly={gateRequired} />
          </section>

          <div className="landing-panel desktop:shrink-0">
            <Card data-landing-panel="" className="w-full">
              <div className="flex flex-col gap-4 p-5 tablet:p-6">
                {syncConfigured && showGate ? (
                  <>
                    <Suspense fallback={<SignInSkeleton />}>
                      <SignInGate
                        db={db}
                        dbReady={dbStatus === 'ready'}
                        dbFailed={dbStatus === 'error'}
                        onRetryDb={retryDb}
                        autoFocusEmail={!gateRequired && signingIn}
                      />
                    </Suspense>
                    {!gateRequired ? (
                      <div className="flex flex-col gap-3">
                        <div className="flex items-center gap-3 type-meta text-muted-foreground">
                          <span aria-hidden="true" className="h-px flex-1 bg-border" />
                          <span>{t({ id: 'landing.or', message: `or` })}</span>
                          <span aria-hidden="true" className="h-px flex-1 bg-border" />
                        </div>
                        <Link
                          to="/library"
                          className={cn(
                            buttonVariants.ghost,
                            buttonSizes.lg,
                            'h-auto min-h-11 w-full whitespace-normal px-4 py-2 text-center',
                          )}
                        >
                          {t({
                            id: 'landing.continueLocal',
                            message: `Continue without an account`,
                          })}
                        </Link>
                        <Link
                          to="/"
                          search={{ signIn: undefined, redirect }}
                          className="self-center rounded-control type-meta text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        >
                          {t({ id: 'landing.back', message: `Back to welcome` })}
                        </Link>
                      </div>
                    ) : null}
                  </>
                ) : !syncConfigured ? (
                  <>
                    <PanelHeader
                      description={t({
                        id: 'sync.notConfigured',
                        message: `Sync isn’t configured in this build. MangaVerse works fully offline and without an account.`,
                      })}
                    />
                    <Link
                      to="/library"
                      className={cn(
                        buttonVariants.default,
                        buttonSizes.lg,
                        'h-auto min-h-11 w-full whitespace-normal px-4 py-2 text-center',
                      )}
                    >
                      {t({ id: 'landing.startLocal', message: `Start reading locally` })}
                    </Link>
                  </>
                ) : (
                  <>
                    <PanelHeader description={inviteIntro} />
                    <div className="flex flex-col gap-3">
                      <Link
                        to="/library"
                        className={cn(
                          buttonVariants.default,
                          buttonSizes.lg,
                          'h-auto min-h-11 w-full whitespace-normal px-4 py-2 text-center',
                        )}
                      >
                        {t({ id: 'landing.startLocal', message: `Start reading locally` })}
                      </Link>
                      <Link
                        to="/"
                        search={{ signIn: true, redirect }}
                        className={cn(
                          buttonVariants.outline,
                          buttonSizes.lg,
                          'h-auto min-h-11 w-full whitespace-normal px-4 py-2 text-center',
                        )}
                      >
                        {t({ id: 'landing.signInInvited', message: `Sign in if invited` })}
                      </Link>
                    </div>
                  </>
                )}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </main>
  );
}
