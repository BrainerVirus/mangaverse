export const syncQueryKeys = {
  all: ['sync'] as const,
  overview: () => ['sync', 'overview'] as const,
  keyOverview: () => ['sync', 'key-overview'] as const,
  /** One remote-completion check per signed-in account before onboarding routing. */
  onboardingCheck: (accountId: string | null) =>
    ['sync', 'onboarding-check', accountId ?? 'none'] as const,
};
