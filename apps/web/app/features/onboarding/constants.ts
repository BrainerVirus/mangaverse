export const ONBOARDING_STEP_IDS = [
  'welcome',
  'appearance',
  'reading',
  'languages',
  'sources',
  'ready',
] as const;

/** Step ids stored by earlier builds, mapped forward when a profile is read. */
export const LEGACY_ONBOARDING_STEP_IDS = {
  theme: 'appearance',
  preferences: 'languages',
  provider: 'sources',
} as const;

export const ONBOARDING_STORAGE_KEY = 'onboarding' as const;
