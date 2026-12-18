import { useCallback, type ReactNode } from 'react';
import { useLingui } from '@lingui/react/macro';
import type { MigrationWizardStep } from '../types.js';

const STEP_IDS: readonly MigrationWizardStep[] = [
  'source',
  'titles',
  'preflight',
  'applying',
  'result',
];

const STEP_ORDER: Readonly<Record<MigrationWizardStep, number>> = {
  source: 0,
  titles: 1,
  preflight: 2,
  applying: 3,
  result: 4,
};

/** The five wizard steps with the current one marked for screen readers and sighted readers. */
export function MigrationStepper({ step }: { readonly step: MigrationWizardStep }) {
  const { t } = useLingui();
  const labels: Readonly<Record<MigrationWizardStep, string>> = {
    source: t({ id: 'migration.steps.source', message: 'Providers' }),
    titles: t({ id: 'migration.steps.titles', message: 'Titles' }),
    preflight: t({ id: 'migration.steps.preflight', message: 'Preflight' }),
    applying: t({ id: 'migration.steps.applying', message: 'Apply' }),
    result: t({ id: 'migration.steps.result', message: 'Verify' }),
  };
  const current = STEP_ORDER[step] + 1;
  const total = STEP_IDS.length;
  return (
    <nav aria-label={t({ id: 'migration.steps.aria', message: 'Migration steps' })}>
      <p className="text-xs text-muted-foreground sm:hidden">
        {t({
          id: 'migration.stepProgress',
          message: `Step ${current} of ${total} · ${labels[step]}`,
        })}
      </p>
      <ol className="type-body hidden flex-wrap gap-x-4 gap-y-1 sm:flex">
        {STEP_IDS.map((id) => (
          <li
            key={id}
            aria-current={id === step ? 'step' : undefined}
            className={
              id === step
                ? 'font-medium text-foreground'
                : STEP_ORDER[id] < STEP_ORDER[step]
                  ? 'text-foreground'
                  : 'text-muted-foreground'
            }
          >
            {labels[id]}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * One step's focus region: the keyed section remounts on a step change and
 * takes focus so keyboard and screen-reader users land on the new step.
 */
export function StepFocusRegion({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  const focusOnMount = useCallback((node: HTMLElement | null) => {
    if (node !== null) node.focus({ preventScroll: true });
  }, []);
  return (
    <section
      ref={focusOnMount}
      tabIndex={-1}
      aria-label={label}
      className="flex flex-col gap-6 focus-visible:outline-hidden"
    >
      {children}
    </section>
  );
}
