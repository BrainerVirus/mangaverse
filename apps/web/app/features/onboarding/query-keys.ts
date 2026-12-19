export const onboardingQueryKeys = {
  all: ['onboarding'] as const,
  /**
   * The onboarding row, shared by the gate and the route. There is no separate
   * entry key: a finished profile is never replayed, so the route never needs a
   * synthetic in-progress copy apart from the gate's persisted state.
   */
  state: () => [...onboardingQueryKeys.all, 'state'] as const,
};
