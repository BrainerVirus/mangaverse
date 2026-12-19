import { lazy, Suspense, useRef } from 'react';
import { useLingui } from '@lingui/react/macro';
import { useGSAP } from '@gsap/react';
import { getRouteApi, Link } from '@tanstack/react-router';
import { Cloud, CloudOff, Lock } from 'lucide-react';
import { landingRise, useReducedMotion } from '@app/design-system/motion';
import { AmbientBackdrop, Badge, Card, buttonSizes, buttonVariants, cn } from '@app/design-system';
import { readSyncConfig } from '../sync/config.js';
import { accountGateRequired } from '../../lib/account-gate.js';
import {
  useLocalDb,
  useLocalDbRetry,
  useLocalDbStatus,
} from '../../providers/local-db-provider.js';
import { LocaleScope } from '../../i18n/LocaleScope.js';
import { SignInSkeleton } from '../sync/components/SignInSkeleton.js';

const indexRoute = getRouteApi('/');
const SignInGate = lazy(() =>
  import('../sync/components/SignInGate.js').then((module) => ({
    default: module.SignInGate,
  })),
);

/** The brand seal, drawn from theme tokens (same seal as the shell wordmark). */
function LandingSeal() {
  return (
    <svg className="size-7 shrink-0" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="7"
        fill="var(--primary)"
        stroke="var(--edge)"
        strokeWidth="2"
      />
      <rect
        x="5.5"
        y="5.5"
        width="21"
        height="21"
        rx="4.5"
        fill="none"
        stroke="var(--primary-foreground)"
        strokeWidth="1.4"
        opacity=".75"
      />
      <path
        d="M10 22V11l6 7 6-7v11"
        fill="none"
        stroke="var(--primary-foreground)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const STRIP_TILES = [
  {
    key: 'ink',
    tone: 'bg-muted',
    mark: 'absolute inset-x-2 bottom-3 h-1/2 rounded-badge bg-primary/35',
  },
  {
    key: 'sun',
    tone: 'bg-secondary',
    mark: 'absolute -right-4 top-2 size-12 rounded-badge bg-foreground/15',
  },
  {
    key: 'bloom',
    tone: 'bg-accent',
    mark: 'absolute inset-x-2 top-2 h-1/3 rounded-control bg-primary/30',
  },
  {
    key: 'wave',
    tone: 'bg-primary-soft',
    mark: 'absolute -left-3 bottom-2 size-10 rounded-badge bg-primary/25',
  },
  {
    key: 'peak',
    tone: 'bg-muted',
    mark: 'absolute inset-x-3 top-4 h-2/5 rotate-12 rounded-control bg-foreground/15',
  },
] as const;

/**
 * A decorative row of five cover-shaped tiles: theme tokens only, no text or imagery,
 * so it reads as "a shelf" in every theme without inventing or loading cover art.
 */
function CoverStrip() {
  return (
    <div
      aria-hidden="true"
      className="my-1.5 flex items-center justify-center gap-2 desktop:justify-start"
    >
      {STRIP_TILES.map(({ key, tone, mark }) => (
        <span
          key={key}
          className={cn(
            'relative aspect-2/3 w-16 shrink-0 overflow-hidden rounded-control edge shadow-sm even:translate-y-2.5 tablet:w-21',
            tone,
          )}
        >
          <span className={mark} />
        </span>
      ))}
    </div>
  );
}

function Highlights() {
  const { t } = useLingui();
  const items = [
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
        message: `No ads, no tracking, sources you choose.`,
      }),
    },
  ] as const;
  return (
    <ul
      aria-label={t({ id: 'landing.highlights', message: `MangaVerse highlights` })}
      className="mt-2 hidden flex-col gap-3 desktop:flex"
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
  const signingIn = indexRoute.useSearch({ select: (search) => search.signIn === true });
  // Kept across the sign-in toggle: the gate hands this back after verification,
  // so a visitor sent here from a deep link returns to it.
  const redirect = indexRoute.useSearch({ select: (search) => search.redirect });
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
        <header className="relative flex items-center px-4 py-4 tablet:px-8 tablet:py-5">
          <span className="inline-flex items-center gap-2.5">
            <LandingSeal />
            <span data-wordmark className="text-lg leading-none text-foreground">
              MangaVerse
            </span>
          </span>
        </header>
        <div className="relative mx-auto flex w-full max-w-130 flex-col gap-7 px-4 pb-12 tablet:max-w-130 tablet:pt-10 desktop:max-w-290 desktop:flex-row desktop:items-start desktop:gap-18 desktop:px-8 desktop:py-18">
          <section className="flex min-w-0 flex-col items-center gap-3.5 text-center desktop:flex-1 desktop:items-start desktop:text-left">
            {syncConfigured ? (
              <Badge as="span" variant="soft">
                {t({ id: 'landing.inviteBadge', message: `Invite-only preview` })}
              </Badge>
            ) : null}
            {/* oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes. */}
            <h1 className="type-display-xl text-balance text-foreground">
              {t({
                id: 'landing.headline',
                message: `Your manga shelf, everywhere you read.`,
              })}
            </h1>
            {/* oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes. */}
            <p className="type-body-lg max-w-md text-muted-foreground">
              {t({
                id: 'landing.promise',
                message: `A calm, local-first reader for manga, comics and webtoons. Sign in to sync, or just start reading.`,
              })}
            </p>
            <CoverStrip />
            <Highlights />
          </section>

          <Card data-landing-panel="" className="w-full desktop:w-110 desktop:shrink-0">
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
    </main>
  );
}
