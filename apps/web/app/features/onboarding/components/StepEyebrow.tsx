import { useLingui } from '@lingui/react/macro';

import { ONBOARDING_STEP_IDS } from '../constants.js';

/** The small "STEP N OF 6" line above every step title (book Option A). */
export function StepEyebrow({ step }: { readonly step: number }) {
  const { t } = useLingui();
  const progress = { current: step, total: ONBOARDING_STEP_IDS.length };
  return (
    <p data-onboarding-eyebrow className="type-eyebrow text-muted-foreground">
      {t({ id: 'setup.progress', message: `Step ${progress.current} of ${progress.total}` })}
    </p>
  );
}
