// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  advanceOnboardingStep,
  completeOnboarding,
  getDefaultOnboardingState,
  getOnboardingProgress,
  goToOnboardingStep,
  resolveOnboardingEntryState,
  retreatOnboardingStep,
  skipOnboarding,
  startOnboarding,
  validateOnboardingState,
} from './onboarding-state.js';
import type { OnboardingState } from './types.js';

describe('onboarding state machine', () => {
  it('returns stable defaults', () => {
    expect(getDefaultOnboardingState()).toEqual({
      status: 'not_started',
      currentStep: 'welcome',
      completedSteps: [],
    });
  });

  it('starts and advances through the six steps', () => {
    let state = getDefaultOnboardingState();
    state = startOnboarding(state, '2026-05-23T00:00:00.000Z');
    expect(state.status).toBe('in_progress');
    expect(state.startedAt).toBe('2026-05-23T00:00:00.000Z');

    state = advanceOnboardingStep(state, '2026-05-23T00:00:01.000Z');
    expect(state.currentStep).toBe('appearance');
    expect(state.completedSteps).toEqual(['welcome']);

    state = advanceOnboardingStep(state);
    expect(state.currentStep).toBe('reading');
    state = advanceOnboardingStep(state);
    expect(state.currentStep).toBe('languages');
    state = advanceOnboardingStep(state);
    expect(state.currentStep).toBe('sources');
    state = advanceOnboardingStep(state);
    expect(state.currentStep).toBe('ready');
    expect(state.status).toBe('in_progress');
  });

  it('completes on the final step', () => {
    let state: OnboardingState = {
      ...getDefaultOnboardingState(),
      status: 'in_progress',
      currentStep: 'ready',
      completedSteps: ['welcome', 'appearance', 'reading', 'languages', 'sources'],
      startedAt: '2026-05-23T00:00:00.000Z',
    };

    state = advanceOnboardingStep(state, '2026-05-23T00:00:05.000Z');
    expect(state.status).toBe('completed');
    expect(state.completedAt).toBe('2026-05-23T00:00:05.000Z');
    expect(state.currentStep).toBe('ready');
    expect(state.completedSteps).toEqual([
      'welcome',
      'appearance',
      'reading',
      'languages',
      'sources',
      'ready',
    ]);
  });

  it('supports skipping setup', () => {
    const skipped = skipOnboarding(getDefaultOnboardingState(), '2026-05-23T00:00:00.000Z');
    expect(skipped.status).toBe('skipped');
    expect(skipped.skippedAt).toBe('2026-05-23T00:00:00.000Z');
  });

  it('retreats to the previous step', () => {
    const state = retreatOnboardingStep({
      ...getDefaultOnboardingState(),
      status: 'in_progress',
      currentStep: 'reading',
      completedSteps: ['welcome', 'appearance'],
    });

    expect(state.currentStep).toBe('appearance');
  });

  it('moves to a named step for Ready edit links', () => {
    const state = goToOnboardingStep(
      {
        ...getDefaultOnboardingState(),
        status: 'in_progress',
        currentStep: 'ready',
        completedSteps: ['welcome', 'appearance'],
      },
      'appearance',
    );
    expect(state.currentStep).toBe('appearance');
    expect(state.status).toBe('in_progress');
  });

  it('never replays a finished flow: entry keeps the finished state', () => {
    const completed = completeOnboarding({
      ...getDefaultOnboardingState(),
      status: 'in_progress',
      currentStep: 'sources',
      completedSteps: ['welcome', 'appearance', 'reading', 'languages'],
    });
    expect(resolveOnboardingEntryState(completed)).toBe(completed);

    const skipped = skipOnboarding(getDefaultOnboardingState());
    expect(resolveOnboardingEntryState(skipped)).toBe(skipped);
  });

  it('starts an unfinished not_started flow on entry', () => {
    const started = resolveOnboardingEntryState(getDefaultOnboardingState());
    expect(started.status).toBe('in_progress');
    expect(started.currentStep).toBe('welcome');
  });

  it('reports progress for the active step', () => {
    expect(
      getOnboardingProgress({
        ...getDefaultOnboardingState(),
        currentStep: 'languages',
      }),
    ).toEqual({ current: 4, total: 6 });
  });
});

describe('validateOnboardingState', () => {
  it('accepts a valid state object', () => {
    const result = validateOnboardingState({
      status: 'in_progress',
      currentStep: 'appearance',
      completedSteps: ['welcome'],
      startedAt: '2026-05-23T00:00:00.000Z',
    });

    expect(result.ok).toBe(true);
  });

  it('maps legacy stored step ids forward', () => {
    const result = validateOnboardingState({
      status: 'in_progress',
      currentStep: 'preferences',
      completedSteps: ['welcome', 'theme', 'reading'],
      startedAt: '2026-05-23T00:00:00.000Z',
    });

    expect(result.ok && result.value).toMatchObject({
      status: 'in_progress',
      currentStep: 'languages',
      completedSteps: ['welcome', 'appearance', 'reading'],
    });

    const provider = validateOnboardingState({
      status: 'completed',
      currentStep: 'provider',
      completedSteps: ['theme', 'preferences', 'provider'],
    });
    expect(provider.ok && provider.value).toMatchObject({
      currentStep: 'sources',
      completedSteps: ['appearance', 'languages', 'sources'],
    });
  });

  it('deduplicates legacy and current ids that map to the same step', () => {
    const result = validateOnboardingState({
      status: 'in_progress',
      currentStep: 'theme',
      completedSteps: ['theme', 'appearance'],
    });
    expect(result.ok && result.value.completedSteps).toEqual(['appearance']);
    expect(result.ok && result.value.currentStep).toBe('appearance');
  });

  it('rejects invalid step ids', () => {
    const result = validateOnboardingState({
      status: 'in_progress',
      currentStep: 'invalid',
      completedSteps: [],
    });

    expect(result.ok).toBe(false);
  });

  it('rejects non-ISO timestamps', () => {
    const result = validateOnboardingState({
      status: 'in_progress',
      currentStep: 'appearance',
      completedSteps: [],
      startedAt: 'May 23, 2026',
    });

    expect(result.ok).toBe(false);
  });

  it('rejects non-object input with the object message', () => {
    for (const input of [null, 'state', 42, ['welcome']]) {
      const result = validateOnboardingState(input);
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'onboarding.invalid', message: 'Onboarding state must be an object.' },
      });
    }
  });

  it('rejects a missing, unknown or non-string status', () => {
    for (const status of [undefined, 'banana', 42]) {
      const result = validateOnboardingState({
        status,
        currentStep: 'appearance',
        completedSteps: [],
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'onboarding.invalid', message: 'Invalid onboarding status.' },
      });
    }
  });

  it('rejects a non-string current step', () => {
    const result = validateOnboardingState({
      status: 'in_progress',
      currentStep: 42,
      completedSteps: [],
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'onboarding.invalid', message: 'Invalid onboarding step.' },
    });
  });

  it('rejects non-array completedSteps and invalid completed entries', () => {
    expect(
      validateOnboardingState({
        status: 'in_progress',
        currentStep: 'appearance',
        completedSteps: 'welcome',
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'onboarding.invalid', message: 'completedSteps must be an array.' },
    });
    for (const completedSteps of [['welcome', 'banana'], [42]]) {
      expect(
        validateOnboardingState({
          status: 'in_progress',
          currentStep: 'appearance',
          completedSteps,
        }),
      ).toMatchObject({
        ok: false,
        error: { code: 'onboarding.invalid', message: 'Invalid completed step.' },
      });
    }
  });

  it('rejects each non-ISO timestamp field by name', () => {
    const base = { status: 'in_progress', currentStep: 'appearance', completedSteps: [] };
    expect(validateOnboardingState({ ...base, startedAt: 42 })).toMatchObject({
      ok: false,
      error: { message: 'startedAt must be an ISO timestamp.' },
    });
    expect(validateOnboardingState({ ...base, completedAt: 'nope' })).toMatchObject({
      ok: false,
      error: { message: 'completedAt must be an ISO timestamp.' },
    });
    expect(validateOnboardingState({ ...base, skippedAt: 'nope' })).toMatchObject({
      ok: false,
      error: { message: 'skippedAt must be an ISO timestamp.' },
    });
  });
});
