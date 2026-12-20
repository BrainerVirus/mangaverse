import type { LocalDataHandle } from '@/data/local-data-handle';

import { ONBOARDING_STEP_IDS, ONBOARDING_STORAGE_KEY } from './constants.js';
import {
  getDefaultOnboardingState,
  isOnboardingFinished,
  validateOnboardingState,
} from './onboarding-state.js';
import type { OnboardingState } from './types.js';

/** A completed form of any local profile; remote completion marks every step done. */
function withRemoteCompletion(state: OnboardingState): OnboardingState {
  return {
    ...state,
    status: 'completed',
    currentStep: 'ready',
    completedSteps: [...ONBOARDING_STEP_IDS],
  };
}

export async function fetchOnboardingState(db: LocalDataHandle): Promise<OnboardingState> {
  const { getAppSetting, getOnboardingCompleted } = await import('@/data/onboarding-repository');
  const raw = await getAppSetting(db, ONBOARDING_STORAGE_KEY);
  let state = getDefaultOnboardingState();
  if (raw !== undefined) {
    const parsed = validateOnboardingState(raw);
    if (parsed.ok) state = parsed.value;
  }
  if (isOnboardingFinished(state)) return state;
  // The signed-in account's completion (local per-account record or pulled synced field)
  // skips onboarding on this tab/browser/device even when the device row is untouched.
  if (await getOnboardingCompleted(db)) return withRemoteCompletion(state);
  return state;
}
