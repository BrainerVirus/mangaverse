import { useLingui } from '@lingui/react/macro';
import { PageContainer } from '@app/design-system';
import { WelcomeStep } from '@/features/onboarding/components/WelcomeStep.js';
import { LocaleScope } from '@/i18n/LocaleScope';

/**
 * What `/`, `/library` and `/discover` server-render for a browser with no
 * onboarding cookie. It is the same welcome step the onboarding route shows
 * while its database opens, so the first paint is real content rather than a
 * skeleton, and hydration swaps to the app shell once the database answers.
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
    <PageContainer variant="read">
      <section
        aria-label={t({ id: 'setup.title', message: `Onboarding` })}
        data-onboarding-fallback=""
        className="flex w-full max-w-2xl flex-col"
      >
        <div className="mb-8 flex items-center justify-between gap-3">
          <p className="type-body text-muted-foreground">
            {t({ id: 'setup.setup', message: `Setup` })}
          </p>
        </div>
        <div className="flex flex-col gap-6">
          <WelcomeStep />
        </div>
      </section>
    </PageContainer>
  );
}
