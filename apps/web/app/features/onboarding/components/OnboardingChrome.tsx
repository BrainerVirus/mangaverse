import { useLingui } from '@lingui/react/macro';
import { WordmarkSeal } from '@/components/shell/ThemeMenu.js';

import { ONBOARDING_STEP_IDS } from '../constants.js';
import type { OnboardingStepId } from '../types.js';

/** The localized step names, shared by the step label and the screen-reader step list. */
export function useStepLabels(): Record<OnboardingStepId, string> {
  const { t } = useLingui();
  return {
    welcome: t({ id: 'setup.step.welcome', message: `Welcome` }),
    appearance: t({ id: 'setup.step.appearance', message: `Appearance` }),
    reading: t({ id: 'setup.step.reading', message: `Reading` }),
    languages: t({ id: 'setup.step.languages', message: `Languages` }),
    sources: t({ id: 'setup.step.sources', message: `Sources` }),
    ready: t({ id: 'setup.step.ready', message: `Ready` }),
  };
}

/**
 * Option B "Step-local masthead": no sticky top bar or texture band — the compact seal and
 * wordmark sit in the scroll content as a ruled masthead and scroll away with the step.
 */
export function OnboardingMasthead() {
  return (
    <div
      data-onboarding-masthead=""
      className="mb-5 flex min-h-14 items-center border-b border-border pt-2.5 pb-3 sm:mb-6.5 sm:min-h-16"
    >
      <span className="inline-flex min-w-0 shrink-0 items-center gap-2">
        <WordmarkSeal className="size-6" />
        <span data-wordmark="" className="text-sm text-foreground">
          MangaVerse
        </span>
      </span>
    </div>
  );
}

/**
 * The single step label in the body ("Step 2 of 6 · Appearance"). The old header and the
 * duplicated eyebrow are gone, so this is the only place the step number and name appear.
 */
export function OnboardingStepLabel({ step }: { readonly step: number }) {
  const { t } = useLingui();
  const labels = useStepLabels();
  const progress = { current: step, total: ONBOARDING_STEP_IDS.length };
  const stepId = ONBOARDING_STEP_IDS[step - 1];
  const label = stepId === undefined ? undefined : labels[stepId];
  return (
    <p
      data-onboarding-step-label=""
      className="type-meta font-semibold tracking-wide text-muted-foreground tabular-nums"
    >
      <span className="font-bold text-foreground">
        {t({ id: 'setup.progress', message: `Step ${progress.current} of ${progress.total}` })}
      </span>
      {label === undefined ? null : <span> · {label}</span>}
    </p>
  );
}
