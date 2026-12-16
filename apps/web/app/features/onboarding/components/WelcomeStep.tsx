import { useLingui } from '@lingui/react/macro';
import { HardDrive, ShieldCheck, SlidersHorizontal, SkipForward } from 'lucide-react';

/**
 * The static first step. Kept apart from `OnboardingPage` so the root can
 * server-render it as the first-visit surface without pulling the rest of the
 * onboarding form into the entry chunk. Callers provide the `LocaleScope`.
 */
export function WelcomeStep() {
  const { t } = useLingui();
  const facts = [
    {
      key: 'local',
      icon: HardDrive,
      title: t({ id: 'welcome.localTitle', message: `Local-first storage` }),
      description: t({
        id: 'welcome.local',
        message: `Library entries, progress, and settings stay on your device. Optional cloud sync may come later.`,
      }),
    },
    {
      key: 'safety',
      icon: ShieldCheck,
      title: t({ id: 'welcome.safetyTitle', message: `Extension safety` }),
      description: t({
        id: 'welcome.safety',
        message: `Providers install only after you review and confirm them.`,
      }),
    },
    {
      key: 'content',
      icon: SlidersHorizontal,
      title: t({ id: 'welcome.contentTitle', message: `Content responsibility` }),
      description: t({
        id: 'welcome.content',
        message: `You choose language and content filters. Providers may expose mature content when enabled.`,
      }),
    },
    {
      key: 'skip',
      icon: SkipForward,
      title: t({ id: 'welcome.skipTitle', message: `Skip anytime` }),
      description: t({
        id: 'welcome.skip',
        message: `This setup is optional. You can resume or replay it later from Settings.`,
      }),
    },
  ];
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 id="onboarding-step-welcome" className="type-display-lg text-foreground">
          {t({ id: 'welcome.title', message: `Welcome to MangaVerse` })}
        </h1>
        <p className="text-base text-muted-foreground">
          {t({
            id: 'welcome.intro',
            message: `A calm, local-first reader for manga, comics, and webtoons. Your library lives on this device first.`,
          })}
        </p>
      </header>

      <ul
        className="flex flex-col gap-5"
        aria-label={t({ id: 'welcome.highlights', message: `Onboarding highlights` })}
      >
        {facts.map(({ key, icon: Icon, title, description }) => (
          <li key={key} className="flex items-start gap-3">
            <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="flex flex-col gap-1.5">
              <h2 className="type-label text-foreground">{title}</h2>
              <p className="type-body text-muted-foreground">{description}</p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
