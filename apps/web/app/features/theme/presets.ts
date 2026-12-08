import type { ThemeOverrides } from '@app/shared';

export const THEME_PRESET_IDS = [
  'default',
  'minimal-light',
  'minimal-dark',
  'vercel-monochrome',
  'sakura',
  'cyberpunk',
  'amoled-black',
  'warm-paper',
  'high-contrast',
  'system',
] as const;

export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];

export interface ThemeColorTokens {
  readonly background: string;
  readonly foreground: string;
  readonly surface: string;
  readonly accent: string;
  readonly border: string;
  readonly readerBackground: string;
  readonly primary: string;
  readonly destructive: string;
  readonly destructiveGlass: string;
  readonly success: string;
  readonly successGlass: string;
  readonly warning: string;
  readonly warningGlass: string;
}

export interface ThemePresetDefinition {
  readonly id: ThemePresetId;
  readonly name: string;
  readonly description: string;
  readonly light: ThemeColorTokens;
  readonly dark: ThemeColorTokens;
  /** Tokens the seeds cannot express, pinned per appearance on top of the legacy overrides. */
  readonly overrides?: {
    readonly light?: ThemeOverrides;
    readonly dark?: ThemeOverrides;
  };
}

const MINIMAL_LIGHT: ThemeColorTokens = {
  background: '#fafafa',
  foreground: '#1a1a1a',
  surface: '#ffffff',
  accent: '#f4f4f5',
  border: '#e4e4e7',
  readerBackground: '#fafafa',
  primary: '#18181b',
  // DESIGN §3.4 status tokens for the light canvas. The old #ef4444/#22c55e/
  // #f59e0b measured under 4.5:1 on the light surfaces these presets paint.
  destructive: '#dc2626',
  destructiveGlass: '#b91c1c',
  success: '#16a34a',
  successGlass: '#15803d',
  warning: '#d97706',
  warningGlass: '#b45309',
};

const MINIMAL_DARK: ThemeColorTokens = {
  background: '#09090b',
  foreground: '#fafafa',
  surface: '#18181b',
  accent: '#27272a',
  border: '#27272a',
  readerBackground: '#09090b',
  primary: '#fafafa',
  destructive: '#ef4444',
  destructiveGlass: '#ef4444',
  success: '#22c55e',
  successGlass: '#22c55e',
  warning: '#f59e0b',
  warningGlass: '#f59e0b',
};

/**
 * The default Minimal theme is the shell's own palette (DESIGN.md §3, `globals.css`
 * `:root` / `.dark`), so applying it after first paint changes nothing. A test pins
 * every themed variable to the stylesheet. Tokens the seeds cannot express (`--muted`
 * sits apart from `--accent`, `--popover` apart from `--surface`, ...) are overridden
 * in `DEFAULT_LIGHT_OVERRIDES` and `DEFAULT_DARK_OVERRIDES`.
 */
const DEFAULT_LIGHT: ThemeColorTokens = {
  ...MINIMAL_LIGHT,
  background: '#f7f5f2', // §3.1 Warm Parchment
  foreground: '#141210', // §3.2 Deep Ink
  surface: '#ffffff', // §3.1 Pure Paper
  accent: '#e8e2d9', // §3.3 Toasted Almond
  border: '#e3ddd4', // §3.3 Sandstone Hairline
  readerBackground: '#faf8f5',
  primary: '#ff5a3c',
};

const DEFAULT_DARK: ThemeColorTokens = {
  ...MINIMAL_DARK,
  background: '#0c0b0a', // §3.1 Midnight Ink
  foreground: '#f5f2eb', // §3.2 Warm Bone
  surface: '#141210', // §3.1 Deep Ink
  accent: '#262320', // §3.3 Ash Almond
  border: '#2a2724', // §3.3 Charcoal Hairline
  readerBackground: '#0c0b0a',
  primary: '#ff7a5c',
};

// Keep the default focus ring neutral: coral cannot mark focus against all wash stops.
const DEFAULT_PRIMARY_FOREGROUND = '#1a0d09';
const DEFAULT_LIGHT_OVERRIDES: ThemeOverrides = {
  '--muted': '#ece8e3', // §3.2 Soft Linen
  '--muted-foreground': '#5c5651',
  '--secondary': '#ece8e3',
  '--secondary-foreground': '#1c1917',
  '--accent-foreground': '#1c1917',
  '--primary-foreground': DEFAULT_PRIMARY_FOREGROUND,
  '--ring': '#78716c',
  '--sidebar': '#f0ece6', // §3.7 Warm Stone
};

const DEFAULT_DARK_OVERRIDES: ThemeOverrides = {
  '--muted': '#1a1816', // §3.2 Charred Linen
  '--muted-foreground': '#c1bbb7',
  '--popover': '#1c1917', // §3.1 Espresso
  '--secondary': '#1a1816',
  '--primary-foreground': DEFAULT_PRIMARY_FOREGROUND,
  '--ring': '#a8a29e',
  '--sidebar': '#161412', // §3.7 Ink Rail
};

export const THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    id: 'default',
    name: 'Minimal',
    description: 'Balanced light and dark surfaces for everyday reading.',
    light: DEFAULT_LIGHT,
    dark: DEFAULT_DARK,
    overrides: { light: DEFAULT_LIGHT_OVERRIDES, dark: DEFAULT_DARK_OVERRIDES },
  },
  {
    id: 'minimal-light',
    name: 'Minimal Light',
    description: 'Quiet white and gray surfaces for daytime use.',
    light: MINIMAL_LIGHT,
    dark: MINIMAL_LIGHT,
  },
  {
    id: 'minimal-dark',
    name: 'Minimal Dark',
    description: 'Balanced dark UI for low-glare browsing.',
    light: MINIMAL_DARK,
    dark: MINIMAL_DARK,
  },
  {
    id: 'vercel-monochrome',
    name: 'Vercel Monochrome',
    description: 'Crisp black, white, and gray hierarchy.',
    light: {
      background: '#ffffff',
      foreground: '#000000',
      surface: '#fafafa',
      accent: '#ededed',
      border: '#eaeaea',
      readerBackground: '#ffffff',
      primary: '#000000',
      destructive: '#e00',
      destructiveGlass: '#b91c1c',
      success: '#0070f3',
      successGlass: '#15803d',
      warning: '#f5a623',
      warningGlass: '#b45309',
    },
    dark: {
      background: '#000000',
      foreground: '#ffffff',
      surface: '#111111',
      accent: '#1a1a1a',
      border: '#333333',
      readerBackground: '#000000',
      primary: '#ffffff',
      destructive: '#ff4444',
      destructiveGlass: '#ff4444',
      success: '#0070f3',
      successGlass: '#167bfa',
      warning: '#f5a623',
      warningGlass: '#f5a623',
    },
  },
  {
    id: 'sakura',
    name: 'Sakura',
    description: 'Warm whites with soft pink accents.',
    light: {
      background: '#fff7f9',
      foreground: '#4a2c36',
      surface: '#fff0f4',
      accent: '#ffd6e3',
      border: '#f5ccd8',
      readerBackground: '#fff7f9',
      primary: '#d4577a',
      destructive: '#dc2626',
      destructiveGlass: '#b91c1c',
      success: '#16a34a',
      successGlass: '#15803d',
      warning: '#d97706',
      warningGlass: '#b45309',
    },
    dark: {
      background: '#1a1014',
      foreground: '#fce7ef',
      surface: '#261820',
      accent: '#3d2430',
      border: '#4a2c36',
      readerBackground: '#140c10',
      primary: '#f472b6',
      destructive: '#f87171',
      destructiveGlass: '#f87171',
      success: '#4ade80',
      successGlass: '#4ade80',
      warning: '#fbbf24',
      warningGlass: '#fbbf24',
    },
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk',
    description: 'Deep dark surfaces with electric accent glow.',
    light: {
      background: '#f4f0ff',
      foreground: '#1a1033',
      surface: '#ebe4ff',
      accent: '#ddd0ff',
      border: '#c4b5fd',
      readerBackground: '#f0ebff',
      primary: '#7c3aed',
      destructive: '#ef4444',
      destructiveGlass: '#b91c1c',
      success: '#10b981',
      successGlass: '#15803d',
      warning: '#f59e0b',
      warningGlass: '#b45309',
    },
    dark: {
      background: '#0a0614',
      foreground: '#e9d5ff',
      surface: '#150d28',
      accent: '#1f1440',
      border: '#312060',
      readerBackground: '#050310',
      primary: '#22d3ee',
      destructive: '#fb7185',
      destructiveGlass: '#fb7185',
      success: '#34d399',
      successGlass: '#34d399',
      warning: '#fbbf24',
      warningGlass: '#fbbf24',
    },
    // The shared #71717a neutral only reaches 4.32:1 on the electric-violet canvas
    // (#f4f0ff). A violet-tinted gray keeps the preset's identity and clears 4.5:1
    // (5.0:1). Dark already clears 7.8:1, so it keeps the neutral.
    overrides: { light: { '--muted-foreground': '#6b6480' } },
  },
  {
    id: 'amoled-black',
    name: 'AMOLED Black',
    description: 'True black surfaces tuned for OLED displays.',
    light: MINIMAL_LIGHT,
    dark: {
      background: 'oklch(0 0 0)',
      foreground: 'oklch(0.9702 0 0)',
      surface: 'oklch(0.145 0 0)',
      accent: 'oklch(0.21 0 0)',
      border: 'oklch(0.24 0 0)',
      readerBackground: 'oklch(0 0 0)',
      primary: 'oklch(1 0 0)',
      destructive: 'oklch(0.6368 0.2078 25.33)',
      destructiveGlass: 'oklch(0.6368 0.2078 25.33)',
      success: 'oklch(0.7227 0.192 149.58)',
      successGlass: 'oklch(0.7227 0.192 149.58)',
      warning: 'oklch(0.7686 0.1647 70.08)',
      warningGlass: 'oklch(0.7686 0.1647 70.08)',
    },
  },
  {
    id: 'warm-paper',
    name: 'Warm Paper',
    description: 'Sepia paper tones with low-glare text.',
    light: {
      background: '#f5ead6',
      foreground: '#3d2f1f',
      surface: '#faf3e6',
      accent: '#ead9bc',
      border: '#dcc9a8',
      readerBackground: '#f0e4cc',
      primary: '#8b6914',
      destructive: '#b45309',
      destructiveGlass: '#b91c1c',
      success: '#15803d',
      successGlass: '#15803d',
      warning: '#a16207',
      warningGlass: '#b45309',
    },
    dark: {
      background: '#1f1810',
      foreground: '#ead9bc',
      surface: '#2a2118',
      accent: '#3d3020',
      border: '#4a3a28',
      readerBackground: '#18120c',
      primary: '#d4a853',
      destructive: '#f87171',
      destructiveGlass: '#f87171',
      success: '#4ade80',
      successGlass: '#4ade80',
      warning: '#fbbf24',
      warningGlass: '#fbbf24',
    },
    // The shared #71717a neutral only reaches 4.06:1 on the sepia canvas
    // (#f5ead6). A warm brown-gray keeps the paper tone and clears 4.5:1 (5.2:1).
    // Dark already clears 6.8:1, so it keeps the neutral.
    overrides: { light: { '--muted-foreground': '#6f5f49' } },
  },
  {
    id: 'high-contrast',
    name: 'High Contrast',
    description: 'Strict contrast and strong focus states.',
    light: {
      background: '#ffffff',
      foreground: '#000000',
      surface: '#ffffff',
      accent: '#e5e5e5',
      border: '#000000',
      readerBackground: '#ffffff',
      primary: '#0000ee',
      destructive: '#cc0000',
      destructiveGlass: '#b91c1c',
      success: '#006600',
      successGlass: '#15803d',
      warning: '#996600',
      warningGlass: '#b45309',
    },
    dark: {
      background: '#000000',
      foreground: '#ffffff',
      surface: '#000000',
      accent: '#1a1a1a',
      border: '#ffffff',
      readerBackground: '#000000',
      primary: '#66b3ff',
      destructive: '#ff6666',
      destructiveGlass: '#ff6666',
      success: '#66ff66',
      successGlass: '#66ff66',
      warning: '#ffcc66',
      warningGlass: '#ffcc66',
    },
  },
  {
    id: 'system',
    name: 'System',
    description: 'Follows your device light or dark preference.',
    light: MINIMAL_LIGHT,
    dark: MINIMAL_DARK,
  },
] as const;

const PRESET_BY_ID = new Map(THEME_PRESETS.map((preset) => [preset.id, preset]));

export function getThemePreset(presetId: string): ThemePresetDefinition {
  return PRESET_BY_ID.get(presetId as ThemePresetId) ?? PRESET_BY_ID.get('default')!;
}

export function isThemePresetId(value: string): value is ThemePresetId {
  return PRESET_BY_ID.has(value as ThemePresetId);
}
