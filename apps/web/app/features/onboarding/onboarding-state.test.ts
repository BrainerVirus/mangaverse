// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  advanceOnboardingStep,
  completeOnboarding,
  getDefaultOnboardingState,
  getOnboardingProgress,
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

  it('starts and advances through steps', () => {
    let state = getDefaultOnboardingState();
    state = startOnboarding(state, '2026-05-23T00:00:00.000Z');
    expect(state.status).toBe('in_progress');
    expect(state.startedAt).toBe('2026-05-23T00:00:00.000Z');

    state = advanceOnboardingStep(state, '2026-05-23T00:00:01.000Z');
    expect(state.currentStep).toBe('theme');
    expect(state.completedSteps).toEqual(['welcome']);

    state = advanceOnboardingStep(state, '2026-05-23T00:00:02.000Z');
    expect(state.currentStep).toBe('reading');
  });

  it('completes on the final step', () => {
    let state: OnboardingState = {
      ...getDefaultOnboardingState(),
      status: 'in_progress',
      currentStep: 'provider',
      completedSteps: ['welcome', 'theme', 'reading', 'preferences'],
      startedAt: '2026-05-23T00:00:00.000Z',
    };

    state = advanceOnboardingStep(state, '2026-05-23T00:00:05.000Z');
    expect(state.status).toBe('completed');
    expect(state.completedAt).toBe('2026-05-23T00:00:05.000Z');
    expect(state.completedSteps).toEqual([
      'welcome',
      'theme',
      'reading',
      'preferences',
      'provider',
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
      completedSteps: ['welcome', 'theme'],
    });

    expect(state.currentStep).toBe('theme');
  });

  it('replays finished flows from settings', () => {
    const replayed = resolveOnboardingEntryState(
      completeOnboarding({
        ...getDefaultOnboardingState(),
        status: 'in_progress',
        currentStep: 'provider',
        completedSteps: ['welcome', 'theme', 'reading', 'preferences'],
      }),
    );

    expect(replayed.status).toBe('in_progress');
    expect(replayed.currentStep).toBe('welcome');
    expect(replayed.completedSteps).toEqual([]);
    expect(replayed.startedAt).toBeTypeOf('string');
  });

  it('reports progress for the active step', () => {
    expect(
      getOnboardingProgress({
        ...getDefaultOnboardingState(),
        currentStep: 'preferences',
      }),
    ).toEqual({ current: 4, total: 5 });
  });
});

describe('validateOnboardingState', () => {
  it('accepts a valid state object', () => {
    const result = validateOnboardingState({
      status: 'in_progress',
      currentStep: 'theme',
      completedSteps: ['welcome'],
      startedAt: '2026-05-23T00:00:00.000Z',
    });

    expect(result.ok).toBe(true);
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
      currentStep: 'theme',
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
      const result = validateOnboardingState({ status, currentStep: 'theme', completedSteps: [] });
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
        currentStep: 'theme',
        completedSteps: 'welcome',
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'onboarding.invalid', message: 'completedSteps must be an array.' },
    });
    for (const completedSteps of [['welcome', 'banana'], [42]]) {
      expect(
        validateOnboardingState({ status: 'in_progress', currentStep: 'theme', completedSteps }),
      ).toMatchObject({
        ok: false,
        error: { code: 'onboarding.invalid', message: 'Invalid completed step.' },
      });
    }
  });

  it('rejects each non-ISO timestamp field by name', () => {
    const base = { status: 'in_progress', currentStep: 'theme', completedSteps: [] };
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

  it('preserves all three timestamps on a valid finished state', () => {
    const input = {
      status: 'completed',
      currentStep: 'provider',
      completedSteps: ['welcome'],
      startedAt: '2026-05-23T00:00:00.000Z',
      completedAt: '2026-05-23T01:00:00.000Z',
      skippedAt: '2026-05-23T02:00:00.000Z',
    };

    expect(validateOnboardingState(input)).toEqual({ ok: true, value: input });
  });

  it('omits timestamp keys that were not supplied', () => {
    const result = validateOnboardingState({
      status: 'not_started',
      currentStep: 'welcome',
      completedSteps: [],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).not.toHaveProperty('startedAt');
    expect(result.value).not.toHaveProperty('completedAt');
    expect(result.value).not.toHaveProperty('skippedAt');
  });
});

describe('onboarding state machine edges', () => {
  it('retreating on the first step stays on the first step (still starting the flow)', () => {
    const state = retreatOnboardingStep(getDefaultOnboardingState());

    expect(state.currentStep).toBe('welcome');
    expect(state.status).toBe('in_progress');
  });

  it('advancing does not duplicate a step already in completedSteps', () => {
    const state = advanceOnboardingStep({
      ...getDefaultOnboardingState(),
      status: 'in_progress',
      currentStep: 'theme',
      completedSteps: ['welcome', 'theme'],
    });

    expect(state.currentStep).toBe('reading');
    expect(state.completedSteps).toEqual(['welcome', 'theme']);
  });

  it('starting an in-progress flow returns the same state untouched', () => {
    const active: OnboardingState = {
      ...getDefaultOnboardingState(),
      status: 'in_progress',
      currentStep: 'theme',
      startedAt: '2026-05-23T00:00:00.000Z',
    };

    expect(startOnboarding(active, '2026-06-01T00:00:00.000Z')).toBe(active);
  });

  it('restarting a finished flow keeps its original startedAt and drops finish stamps', () => {
    const finished: OnboardingState = {
      ...getDefaultOnboardingState(),
      status: 'completed',
      currentStep: 'provider',
      startedAt: '2026-05-23T00:00:00.000Z',
      completedAt: '2026-05-23T01:00:00.000Z',
    };

    const restarted = startOnboarding(finished, '2026-06-01T00:00:00.000Z');

    expect(restarted.status).toBe('in_progress');
    expect(restarted.startedAt).toBe('2026-05-23T00:00:00.000Z');
    expect(restarted).not.toHaveProperty('completedAt');
  });

  it('completing a not-started flow stamps startedAt and lands on the final step marker', () => {
    const completed = completeOnboarding(getDefaultOnboardingState(), '2026-05-23T03:00:00.000Z');

    expect(completed).toMatchObject({
      status: 'completed',
      currentStep: 'provider',
      completedSteps: ['welcome'],
      startedAt: '2026-05-23T03:00:00.000Z',
      completedAt: '2026-05-23T03:00:00.000Z',
    });
  });

  it('skipping mid-flow keeps the current step and original start', () => {
    const skipped = skipOnboarding(
      {
        ...getDefaultOnboardingState(),
        status: 'in_progress',
        currentStep: 'reading',
        completedSteps: ['welcome', 'theme'],
        startedAt: '2026-05-23T00:00:00.000Z',
      },
      '2026-05-23T04:00:00.000Z',
    );

    expect(skipped).toMatchObject({
      status: 'skipped',
      currentStep: 'reading',
      completedSteps: ['welcome', 'theme'],
      startedAt: '2026-05-23T00:00:00.000Z',
      skippedAt: '2026-05-23T04:00:00.000Z',
    });
  });

  it('entry resolution starts a not-started flow and leaves an active flow untouched', () => {
    const started = resolveOnboardingEntryState(getDefaultOnboardingState());
    expect(started.status).toBe('in_progress');
    expect(started.startedAt).toBeTypeOf('string');

    const active: OnboardingState = {
      ...getDefaultOnboardingState(),
      status: 'in_progress',
      currentStep: 'theme',
    };
    expect(resolveOnboardingEntryState(active)).toBe(active);
  });

  it('entry resolution replays a skipped flow like a completed one', () => {
    const replayed = resolveOnboardingEntryState(
      skipOnboarding(getDefaultOnboardingState(), '2026-05-23T00:00:00.000Z'),
    );

    expect(replayed).toMatchObject({
      status: 'in_progress',
      currentStep: 'welcome',
      completedSteps: [],
    });
  });
});
