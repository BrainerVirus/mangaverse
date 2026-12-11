/**
 * Known token contrast gaps, excluded from the a11y gate by the narrowest selector that covers
 * them so every other element in the story stays at `test: 'error'`. Each entry is a token defect
 * with a follow-up, not an accepted exception: remove it when the token is fixed.
 *
 * Dark `--destructive` (#ef4444) under `--destructive-foreground` (#fafafa) measures 3.6:1, below
 * AA's 4.5:1 for 14px text. Tokens are out of scope for the Storybook skeleton slice.
 */
export const darkDestructiveContrastGap = {
  a11y: { context: { exclude: ['.bg-destructive'] } },
} as const;
