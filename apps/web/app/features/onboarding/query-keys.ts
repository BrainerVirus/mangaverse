export const onboardingQueryKeys = {
  all: ['onboarding'] as const,
  /** The persisted row, as the onboarding gate reads it. */
  state: () => [...onboardingQueryKeys.all, 'state'] as const,
  /**
   * What the onboarding route shows: the persisted row resolved for entry (a
   * finished profile replays from step 1). Kept apart from `state` so the
   * replay's synthetic in-progress state never reaches the gate, which would
   * paint the first-run welcome over the app.
   */
  entry: () => [...onboardingQueryKeys.all, 'entry'] as const,
};
