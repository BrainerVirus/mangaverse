import type { ThemeDefinition } from '../src/index.js';

/**
 * Theme fixtures for the theme stories. Real presets carry runtime colour data; the stories pass
 * token references instead, so no raw colour enters the story sources and each preview follows the
 * story's own light or dark token set.
 */
export const TOKEN_THEME: ThemeDefinition = {
  id: 'tokens',
  name: 'Current tokens',
  background: 'var(--background)',
  foreground: 'var(--foreground)',
  surface: 'var(--card)',
  accent: 'var(--accent)',
  border: 'var(--border)',
  readerBackground: 'var(--reader-background)',
  primary: 'var(--primary)',
  destructive: 'var(--destructive)',
  success: 'var(--success)',
  warning: 'var(--warning)',
};

/** The same tokens rearranged, so two tiles in a picker read as different themes. */
export const INVERTED_THEME: ThemeDefinition = {
  ...TOKEN_THEME,
  id: 'inverted',
  name: 'Inverted tokens',
  background: 'var(--foreground)',
  foreground: 'var(--background)',
  surface: 'var(--muted-foreground)',
  accent: 'var(--primary)',
  primary: 'var(--accent)',
};

export const THEMES: readonly ThemeDefinition[] = [TOKEN_THEME, INVERTED_THEME];
