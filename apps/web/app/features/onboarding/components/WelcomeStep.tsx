import { useLingui } from '@lingui/react/macro';
import { CloudOff, Lock, Shapes } from 'lucide-react';
import { ThemePet } from '@app/design-system';
import { resolveThemePet } from '@/features/theme';
import type { ThemeSettings } from '@app/shared';

export interface WelcomeStepProps {
  /** Active theme settings, so the pet matches the chosen theme and override. */
  readonly themeSettings?: ThemeSettings | undefined;
  /** Focus target for the step heading after a step change. */
  readonly headingRef?: ((node: HTMLHeadingElement | null) => void) | undefined;
}

/**
 * The static first step. Kept apart from `OnboardingPage` so the root can
 * server-render it as the first-visit surface without pulling the rest of the
 * onboarding form into the entry chunk. Callers provide the `LocaleScope`.
 */
export function WelcomeStep({ themeSettings, headingRef }: WelcomeStepProps) {
  const { t } = useLingui();
  const facts = [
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
      title: t({ id: 'welcome.sourcesTitle', message: `Sources you choose` }),
      description: t({
        id: 'welcome.sources',
        message: `MangaDex is built in; add others when you're ready.`,
      }),
    },
  ];
  return (
    <>
      <div className="flex justify-center" data-onboarding-pet="welcome">
        <ThemePet
          scene="welcome"
          decorative
          animated={false}
          size={280}
          {...(themeSettings !== undefined ? { themeId: themeSettings.themeId } : {})}
          {...(themeSettings !== undefined ? { pet: resolveThemePet(themeSettings) } : {})}
        />
      </div>
      <header className="flex flex-col gap-2">
        <h1 ref={headingRef} tabIndex={-1} className="type-display-lg text-foreground outline-none">
          {t({ id: 'welcome.title', message: `Welcome to MangaVerse` })}
        </h1>
        <p className="text-base text-muted-foreground">
          {t({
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
          id: 'welcome.skipNote',
          message: `Skip anytime — every choice stays editable in Settings.`,
        })}
      </p>
    </>
  );
}
