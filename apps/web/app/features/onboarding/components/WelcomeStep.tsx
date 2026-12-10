import { HardDrive, ShieldCheck, SlidersHorizontal, SkipForward } from 'lucide-react';

/**
 * The static first step. Kept apart from `OnboardingPage` so the root can
 * server-render it as the first-visit surface without pulling the rest of the
 * onboarding form into the entry chunk.
 */
const WELCOME_FACTS = [
  {
    icon: HardDrive,
    title: 'Local-first storage',
    description:
      'Library entries, progress, and settings stay on your device. Optional cloud sync may come later.',
  },
  {
    icon: ShieldCheck,
    title: 'Extension safety',
    description: 'Providers install only after you review and confirm them.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Content responsibility',
    description:
      'You choose language and content filters. Providers may expose mature content when enabled.',
  },
  {
    icon: SkipForward,
    title: 'Skip anytime',
    description: 'This setup is optional. You can resume or replay it later from Settings.',
  },
] as const;

export function WelcomeStep() {
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 id="onboarding-step-welcome" className="type-display-lg text-foreground">
          Welcome to MangaVerse
        </h1>
        <p className="text-base text-muted-foreground">
          A calm, local-first reader for manga, comics, and webtoons. Your library lives on this
          device first.
        </p>
      </header>

      <ul className="flex flex-col gap-5" aria-label="Onboarding highlights">
        {WELCOME_FACTS.map(({ icon: Icon, title, description }) => (
          <li key={title} className="flex items-start gap-3">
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
