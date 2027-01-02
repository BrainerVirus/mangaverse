import { useLingui } from '@lingui/react/macro';
import { Cloud, CloudOff, Lock, Shapes } from '@app/design-system/icons';
import { ThemePet } from '@app/design-system';
import { resolveThemePet } from '@/features/theme';
import { accountGateRequired } from '@/lib/account-gate.js';
import type { ThemeSettings } from '@app/shared';
import { LandingCover } from '@/features/landing/LandingCovers.js';

import { OnboardingStepLabel } from './OnboardingChrome.js';

export interface WelcomeStepProps {
  /** Active theme settings, so the pet matches the chosen theme and override. */
  readonly themeSettings?: ThemeSettings | undefined;
  /** Focus target for the step heading after a step change. */
  readonly headingRef?: ((node: HTMLHeadingElement | null) => void) | undefined;
}

/**
 * The approved Welcome art (book Option A): a fan of three illustrated volumes, the theme's
 * pet peeking out at the lower right with its "Hi!" balloon. Fixed box, so the heading below
 * never moves while the art settles; decorative and static (no motion to reduce).
 */
function WelcomeArt({ themeSettings }: { readonly themeSettings: ThemeSettings | undefined }) {
  return (
    <div
      aria-hidden="true"
      data-onboarding-pet="welcome"
      className="relative mx-auto h-48 w-72 shrink-0"
    >
      <LandingCover
        cover="blade"
        volume={1}
        className="absolute top-1.5 left-1/2 z-10 -ml-14 w-28 -translate-x-16 -rotate-12"
      />
      <LandingCover
        cover="burst"
        className="absolute top-1.5 left-1/2 z-10 -ml-14 w-28 translate-x-16 rotate-11"
      />
      <LandingCover cover="moon" volume={4} className="absolute top-0 left-1/2 z-20 -ml-14 w-28" />
      <span className="absolute -bottom-3 left-1/2 z-30 ml-5 block w-32">
        <ThemePet
          scene="welcome"
          decorative
          animated={false}
          size={280}
          {...(themeSettings !== undefined ? { themeId: themeSettings.themeId } : {})}
          {...(themeSettings !== undefined ? { pet: resolveThemePet(themeSettings) } : {})}
        />
      </span>
    </div>
  );
}

/**
 * The static first step. Kept apart from `OnboardingPage` so the root can
 * server-render it as the first-visit surface without pulling the rest of the
 * onboarding form into the entry chunk. Callers provide the `LocaleScope`.
 */
export function WelcomeStep({ themeSettings, headingRef }: WelcomeStepProps) {
  const { t } = useLingui();
  const onlineOnly = accountGateRequired();
  const facts = onlineOnly
    ? [
        {
          key: 'sync',
          icon: Cloud,
          title: t({ id: 'welcome.syncTitle', message: `Synced library` }),
          description: t({
            id: 'welcome.sync',
            message: `Your library and reading progress follow your account across devices.`,
          }),
        },
        {
          key: 'private',
          icon: Lock,
          title: t({ id: 'welcome.privateTitle', message: `Private by default` }),
          description: t({
            id: 'welcome.privateOnline',
            message: `No ads, no tracking — invite-only access.`,
          }),
        },
        {
          key: 'sources',
          icon: Shapes,
          title: t({ id: 'welcome.sourcesTitle', message: `Shops you choose` }),
          description: t({
            id: 'welcome.sources',
            message: `MangaDex is built in; add others when you're ready.`,
          }),
        },
      ]
    : [
        {
          key: 'offline',
          icon: CloudOff,
          title: t({ id: 'welcome.offlineTitle', message: `Works offline` }),
          description: t({
            id: 'welcome.offline',
            message: `Downloads and progress stay on your device.`,
          }),
        },
        {
          key: 'private',
          icon: Lock,
          title: t({ id: 'welcome.privateTitle', message: `Private by default` }),
          description: t({
            id: 'welcome.private',
            message: `No account, no tracking. Sync is optional.`,
          }),
        },
        {
          key: 'sources',
          icon: Shapes,
          title: t({ id: 'welcome.sourcesTitle', message: `Shops you choose` }),
          description: t({
            id: 'welcome.sources',
            message: `MangaDex is built in; add others when you're ready.`,
          }),
        },
      ];
  return (
    <>
      <WelcomeArt themeSettings={themeSettings} />
      <header className="flex flex-col gap-2">
        <OnboardingStepLabel step={1} />
        <h1 ref={headingRef} tabIndex={-1} className="type-display-lg text-foreground outline-none">
          {t({ id: 'welcome.title', message: `Welcome to MangaVerse` })}
        </h1>
        <p className="text-base text-muted-foreground">
          {onlineOnly
            ? t({
                id: 'welcome.leadOnline',
                message: `A calm reader for manga, comics and webtoons. Your library and reading progress stay synced with your account.`,
              })
            : t({
                id: 'welcome.lead',
                message: `A local-first reader for manga, comics and webtoons. Your library lives on this device, and no account is needed.`,
              })}
        </p>
      </header>

      <ul
        className="grid gap-4 sm:grid-cols-3"
        aria-label={t({ id: 'welcome.highlights', message: `Onboarding highlights` })}
      >
        {facts.map(({ key, icon: Icon, title, description }) => (
          <li key={key} className="flex items-start gap-3">
            <Icon className="mt-0.5 size-5 shrink-0 text-foreground" aria-hidden="true" />
            <div className="flex flex-col gap-1">
              <h2 className="type-label text-foreground">{title}</h2>
              <p className="type-meta text-muted-foreground">{description}</p>
            </div>
          </li>
        ))}
      </ul>

      <p className="type-body text-muted-foreground">
        {t({
          id: 'welcome.editNote',
          message: `Every choice stays editable in Settings.`,
        })}
      </p>
    </>
  );
}
