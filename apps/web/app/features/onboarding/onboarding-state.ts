import type { AppResult } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';
import { z } from 'zod';

import { LEGACY_ONBOARDING_STEP_IDS, ONBOARDING_STEP_IDS } from './constants.js';
import type { OnboardingState, OnboardingStatus, OnboardingStepId } from './types.js';

const STEP_SET = new Set<string>(ONBOARDING_STEP_IDS);
const LEGACY_STEP_MAP: Readonly<Record<string, OnboardingStepId>> = LEGACY_ONBOARDING_STEP_IDS;
const STATUS_SET = new Set<OnboardingStatus>([
  'not_started',
  'in_progress',
  'completed',
  'skipped',
]);

const ISO_TIMESTAMP = z.iso.datetime();

function isIsoTimestamp(value: string): boolean {
  return ISO_TIMESTAMP.safeParse(value).success;
}

/** Maps a stored step id (including a legacy id) to a current step, or undefined when invalid. */
function resolveStep(value: unknown): OnboardingStepId | undefined {
  if (typeof value !== 'string') return undefined;
  if (STEP_SET.has(value)) return value as OnboardingStepId;
  return LEGACY_STEP_MAP[value];
}

export function getDefaultOnboardingState(): OnboardingState {
  return {
    status: 'not_started',
    currentStep: 'welcome',
    completedSteps: [],
  };
}

export function validateOnboardingState(input: unknown): AppResult<OnboardingState> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return err(
      createAppError({
        code: 'onboarding.invalid',
        message: 'Onboarding state must be an object.',
      }),
    );
  }

  const record = input as Record<string, unknown>;
  const status = record['status'];
  if (typeof status !== 'string' || !STATUS_SET.has(status as OnboardingStatus)) {
    return err(
      createAppError({ code: 'onboarding.invalid', message: 'Invalid onboarding status.' }),
    );
  }

  const currentStep = resolveStep(record['currentStep']);
  if (currentStep === undefined) {
    return err(createAppError({ code: 'onboarding.invalid', message: 'Invalid onboarding step.' }));
  }

  const rawCompleted = record['completedSteps'];
  if (!Array.isArray(rawCompleted)) {
    return err(
      createAppError({ code: 'onboarding.invalid', message: 'completedSteps must be an array.' }),
    );
  }

  const completedSteps: OnboardingStepId[] = [];
  const seenCompleted = new Set<OnboardingStepId>();
  for (const step of rawCompleted) {
    const resolved = resolveStep(step);
    if (resolved === undefined) {
      return err(
        createAppError({ code: 'onboarding.invalid', message: 'Invalid completed step.' }),
      );
    }
    if (!seenCompleted.has(resolved)) {
      seenCompleted.add(resolved);
      completedSteps.push(resolved);
    }
  }

  const startedAt = record['startedAt'];
  if (startedAt !== undefined && (typeof startedAt !== 'string' || !isIsoTimestamp(startedAt))) {
    return err(
      createAppError({
        code: 'onboarding.invalid',
        message: 'startedAt must be an ISO timestamp.',
      }),
    );
  }

  const completedAt = record['completedAt'];
  if (
    completedAt !== undefined &&
    (typeof completedAt !== 'string' || !isIsoTimestamp(completedAt))
  ) {
    return err(
      createAppError({
        code: 'onboarding.invalid',
        message: 'completedAt must be an ISO timestamp.',
      }),
    );
  }

  const skippedAt = record['skippedAt'];
  if (skippedAt !== undefined && (typeof skippedAt !== 'string' || !isIsoTimestamp(skippedAt))) {
    return err(
      createAppError({
        code: 'onboarding.invalid',
        message: 'skippedAt must be an ISO timestamp.',
      }),
    );
  }

  return ok({
    status: status as OnboardingStatus,
    currentStep,
    completedSteps,
    ...(typeof startedAt === 'string' ? { startedAt } : {}),
    ...(typeof completedAt === 'string' ? { completedAt } : {}),
    ...(typeof skippedAt === 'string' ? { skippedAt } : {}),
  });
}

export function isOnboardingFinished(state: OnboardingState): boolean {
  return state.status === 'completed' || state.status === 'skipped';
}

function getOnboardingStepIndex(step: OnboardingStepId): number {
  return ONBOARDING_STEP_IDS.indexOf(step);
}

export function getOnboardingProgress(state: OnboardingState): {
  readonly current: number;
  readonly total: number;
} {
  const index = getOnboardingStepIndex(state.currentStep);
  return {
    current: index + 1,
    total: ONBOARDING_STEP_IDS.length,
  };
}

export function startOnboarding(
  state: OnboardingState,
  now = new Date().toISOString(),
): OnboardingState {
  if (state.status === 'in_progress') {
    return state;
  }

  return {
    status: 'in_progress',
    currentStep: state.currentStep,
    completedSteps: state.completedSteps,
    startedAt: state.startedAt ?? now,
  };
}

export function advanceOnboardingStep(
  state: OnboardingState,
  now = new Date().toISOString(),
): OnboardingState {
  const active = startOnboarding(state, now);
  const completedSteps = active.completedSteps.includes(active.currentStep)
    ? active.completedSteps
    : [...active.completedSteps, active.currentStep];

  const currentIndex = getOnboardingStepIndex(active.currentStep);
  const nextStep = ONBOARDING_STEP_IDS[currentIndex + 1];

  if (nextStep === undefined) {
    return completeOnboarding({ ...active, completedSteps }, now);
  }

  return {
    ...active,
    completedSteps,
    currentStep: nextStep,
  };
}

export function retreatOnboardingStep(state: OnboardingState): OnboardingState {
  const active = startOnboarding(state);
  const currentIndex = getOnboardingStepIndex(active.currentStep);
  const previousStep = ONBOARDING_STEP_IDS[currentIndex - 1];

  if (previousStep === undefined) {
    return active;
  }

  return {
    ...active,
    currentStep: previousStep,
  };
}

/** Moves to a named step (Ready's Edit links), keeping the persisted completion history. */
export function goToOnboardingStep(
  state: OnboardingState,
  step: OnboardingStepId,
): OnboardingState {
  const active = startOnboarding(state);
  return { ...active, currentStep: step };
}

export function skipOnboarding(
  state: OnboardingState,
  now = new Date().toISOString(),
): OnboardingState {
  return {
    ...startOnboarding(state, now),
    status: 'skipped',
    skippedAt: now,
  };
}

export function completeOnboarding(
  state: OnboardingState,
  now = new Date().toISOString(),
): OnboardingState {
  const active = startOnboarding(state, now);
  const completedSteps = ONBOARDING_STEP_IDS.filter(
    (step) => active.completedSteps.includes(step) || step === active.currentStep,
  );

  return {
    ...active,
    status: 'completed',
    currentStep: 'ready',
    completedSteps,
    completedAt: now,
  };
}

/**
 * The state the route works on. A finished profile stays finished: `/onboarding`
 * is never replayed, and the route redirects it to the library.
 */
export function resolveOnboardingEntryState(state: OnboardingState): OnboardingState {
  if (isOnboardingFinished(state)) {
    return state;
  }

  if (state.status === 'not_started') {
    return startOnboarding(state);
  }

  return state;
}
