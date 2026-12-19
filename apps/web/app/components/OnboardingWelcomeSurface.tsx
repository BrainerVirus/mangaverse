import { useLingui } from '@lingui/react/macro';
import { WelcomeStep } from '@/features/onboarding/components/WelcomeStep.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { WordmarkSeal } from '@/components/shell/ThemeMenu.js';

/**
 * What `/`, `/library` and `/discover` server-render for a browser with no
 * onboarding cookie. It is the same welcome step the onboarding route shows
 * while its database opens, inside the same chromeless onboarding layout, so
 * the first paint is real content rather than a skeleton, and hydration swaps
 * to the app shell once the database answers.
 */
export function OnboardingWelcomeSurface() {
  return (
    <LocaleScope>
      <LocalizedWelcomeSurface />
    </LocaleScope>
  );
}

function LocalizedWelcomeSurface() {
  const { t } = useLingui();
  return (
    <div className="flex min-h-full w-full flex-col">
      <header
        data-onboarding-header
        className="sticky top-0 z-20 border-b border-border bg-background"
      >
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
          <span className="inline-flex min-w-0 shrink-0 items-center gap-2">
            <WordmarkSeal />
            <span data-wordmark className="text-sm text-foreground">
              MangaVerse
            </span>
          </span>
        </div>
      </header>
      <section
        aria-label={t({ id: 'setup.title', message: `Onboarding` })}
        data-onboarding-fallback=""
        className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 pb-36 pt-6 sm:px-6 sm:pt-8"
      >
        <WelcomeStep />
      </section>
    </div>
  );
}
