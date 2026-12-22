export const extensionsQueryKeys = {
  all: ['extensions'] as const,
  page: () => [...extensionsQueryKeys.all, 'page'] as const,
  /**
   * Remote update checks. Outside `all`, so a local write (a toggle, a setting)
   * never refetches them; pass the installed set so a changed one checks again.
   */
  updates: (installed?: string): readonly unknown[] =>
    installed === undefined ? ['extension-updates'] : ['extension-updates', installed],
  ui: () => [...extensionsQueryKeys.all, 'ui'] as const,
  detail: (providerId: string) => [...extensionsQueryKeys.all, 'detail', providerId] as const,
  providerSettings: (providerId: string) =>
    [...extensionsQueryKeys.all, 'settings', providerId] as const,
  /**
   * The level (or 'summary') narrows the key. Calling it with only the
   * provider id returns the base prefix, so invalidating refreshes every level.
   */
  activity: (
    providerId: string,
    level?: 'all' | 'info' | 'warn' | 'error' | 'summary',
  ): readonly unknown[] =>
    level === undefined
      ? [...extensionsQueryKeys.all, 'activity', providerId]
      : [...extensionsQueryKeys.all, 'activity', providerId, level],
};
