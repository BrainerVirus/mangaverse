import { useLingui } from '@lingui/react/macro';
import { WelcomeStep } from '@/features/onboarding/components/WelcomeStep.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { OnboardingMasthead } from '@/features/onboarding/components/OnboardingChrome.js';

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
      <section
        aria-label={t({ id: 'setup.title', message: `Onboarding` })}
        data-onboarding-fallback=""
        className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 pb-8 sm:px-6 sm:pb-10"
      >
        <OnboardingMasthead />
        <WelcomeStep />
      </section>
    </div>
  );
}
