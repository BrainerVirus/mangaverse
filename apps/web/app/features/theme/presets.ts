import type { ThemeGeometry, ThemeMaterial, ThemeOverrides, ThemePetId } from '@app/shared';

/** The fresh-install theme (ledger decision f987c686). */
export const DEFAULT_THEME_ID = 'hanko-pop';

/** The manga themes come first; the legacy presets stay so stored selections still resolve. */
export const MANGA_THEME_IDS = [
  'hanko-pop',
  'sumi-tone',
  'sumi-glass',
  'gekiga',
  'shojo-bloom',
  'neon-yatai',
  'mecha-draft',
] as const;

type MangaThemeId = (typeof MANGA_THEME_IDS)[number];

export const THEME_PRESET_IDS = [
  ...MANGA_THEME_IDS,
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

/** Self-hosted display face ids matching `@app/design-system`'s lazy display-font loaders. */
export type ThemeDisplayFontId =
  | 'inter'
  | 'dela-gothic-one'
  | 'shippori-mincho'
  | 'cormorant-garamond'
  | 'anton'
  | 'zen-maru-gothic'
  | 'chakra-petch'
  | 'jetbrains-mono';

/** Per-theme display typography tokens (owner decision: "bring the best of each theme"). */
export interface ThemeDisplayFont {
  readonly id: ThemeDisplayFontId;
  /** Full self-hosted family stack, exact per the approved table. */
  readonly family: string;
  readonly weight: number;
  readonly tracking: string;
  readonly wordmarkCase: 'none' | 'uppercase';
  readonly wordmarkTracking: string;
  /** 11px eyebrows: Inter in every theme except Mecha Draft's mono. */
  readonly eyebrow: 'body' | 'mono';
  /** Neon Yatai: soft primary glow on h1/wordmark in dark mode only. */
  readonly glow: boolean;
  /** Optional optical size multiplier for display headings (book previews). */
  readonly scale?: number;
  /** Fallback stack without the self-hosted family (used before the face loads). */
  readonly fallback: string;
}

export interface ThemePresetDefinition {
  readonly id: ThemePresetId;
  readonly name: string;
  readonly description: string;
  readonly light: ThemeColorTokens;
  readonly dark: ThemeColorTokens;
  /** Display typography; classic presets default to Inter. */
  readonly font?: ThemeDisplayFont;
  /** Theme pet id; classic/custom themes fall back to Sumi. */
  readonly pet?: ThemePetId;
  /** Whether detail pages paint the cover glow halo behind the cover. */
  readonly coverGlow?: boolean;
  /** Tokens the seeds cannot express, pinned per appearance on top of the legacy overrides. */
  readonly overrides?: {
    readonly light?: ThemeOverrides;
    readonly dark?: ThemeOverrides;
  };
  /**
   * Manga themes carry their own geometry and material (DESIGN.md §2.6) and derive every
   * colour role they do not pin. Legacy presets omit both: they keep the legacy shape and
   * their frozen hand-tuned tokens.
   */
  readonly geometry?: ThemeGeometry;
  readonly material?: { readonly light: ThemeMaterial; readonly dark: ThemeMaterial };
}

/**
 * One appearance of a manga theme, in the vocabulary of the approved boards
 * (`.git/workit/notes/design-options/README.md`): token values only, no board code.
 */
interface BoardTokens {
  /** The outer frame: the rail and title bar. */
  readonly canvas: string;
  readonly bg: string;
  readonly surface: string;
  readonly surfaceRaised: string;
  readonly ink: string;
  readonly muted: string;
  /** Control boundary, at least 3:1 on `bg` and `surface`; also the focus ring. */
  readonly edge: string;
  /** Hairline dividers (`--border`). */
  readonly rule: string;
  /** The quiet fill (`--muted`, `--accent`). */
  readonly track: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly primarySoft: string;
  readonly glass: ThemeMaterial['glass'];
  readonly elevation: ThemeMaterial['elevation'];
  readonly status: Pick<
    ThemeColorTokens,
    'destructive' | 'destructiveGlass' | 'success' | 'successGlass' | 'warning' | 'warningGlass'
  >;
}

/** The reader stage keeps the shell's calm canvas in every manga theme (DESIGN.md §7.6). */
const STAGE_LIGHT = '#faf8f5';
const STAGE_DARK = '#0c0b0a';

/** Status shades measured for warm and cool light canvases (4.5:1 as text on regular glass). */
const STATUS_LIGHT: BoardTokens['status'] = {
  destructive: '#c81e1e',
  destructiveGlass: '#b91c1c',
  success: '#15803d',
  successGlass: '#15803d',
  warning: '#b45309',
  warningGlass: '#b45309',
};

const STATUS_DARK: BoardTokens['status'] = {
  destructive: '#f87171',
  destructiveGlass: '#f87171',
  success: '#4ade80',
  successGlass: '#4ade80',
  warning: '#fbbf24',
  warningGlass: '#fbbf24',
};

function boardColors(tokens: BoardTokens, readerBackground: string): ThemeColorTokens {
  return {
    background: tokens.bg,
    foreground: tokens.ink,
    surface: tokens.surface,
    accent: tokens.track,
    border: tokens.rule,
    readerBackground,
    primary: tokens.accent,
    ...tokens.status,
  };
}

function boardOverrides(tokens: BoardTokens, dark: boolean): ThemeOverrides {
  return {
    '--muted-foreground': tokens.muted,
    '--primary-foreground': tokens.onAccent,
    '--ring': tokens.edge,
    '--sidebar': tokens.canvas,
    // Status text on glass is measured against the theme's own glass (theme-contrast.test.ts),
    // not walked against the legacy tier the derivation assumes.
    '--destructive-glass': tokens.status.destructiveGlass,
    '--success-glass': tokens.status.successGlass,
    '--warning-glass': tokens.status.warningGlass,
    '--destructive-foreground': dark ? tokens.bg : '#ffffff',
  };
}

function boardMaterial(tokens: BoardTokens): ThemeMaterial {
  return {
    surface: tokens.surface,
    surfaceRaised: tokens.surfaceRaised,
    primarySoft: tokens.primarySoft,
    edge: tokens.edge,
    glassMutedForeground: tokens.muted,
    glass: tokens.glass,
    elevation: tokens.elevation,
  };
}

/** The classic/custom fallback: Inter, no display glow, Sumi as the brand pet. */
export const DEFAULT_DISPLAY_FONT: ThemeDisplayFont = {
  id: 'inter',
  family: '"Inter", ui-sans-serif, system-ui, sans-serif',
  weight: 600,
  tracking: '-0.02em',
  wordmarkCase: 'none',
  wordmarkTracking: '-0.02em',
  eyebrow: 'body',
  glow: false,
  fallback: 'ui-sans-serif, system-ui, sans-serif',
};

const MANGA_DISPLAY_FONTS: Readonly<Record<MangaThemeId, ThemeDisplayFont>> = {
  'hanko-pop': {
    id: 'dela-gothic-one',
    family: '"Dela Gothic One", "Arial Black", Inter, system-ui, sans-serif',
    weight: 400,
    tracking: '-0.01em',
    wordmarkCase: 'none',
    wordmarkTracking: '-0.02em',
    eyebrow: 'body',
    glow: false,
    fallback: '"Arial Black", Inter, system-ui, sans-serif',
  },
  'sumi-tone': {
    id: 'shippori-mincho',
    family: '"Shippori Mincho", "Hiragino Mincho ProN", "Yu Mincho", Georgia, serif',
    weight: 600,
    tracking: '0em',
    wordmarkCase: 'none',
    wordmarkTracking: '0.01em',
    eyebrow: 'body',
    glow: false,
    fallback: '"Hiragino Mincho ProN", "Yu Mincho", Georgia, serif',
  },
  'sumi-glass': {
    id: 'cormorant-garamond',
    family:
      '"Cormorant Garamond Variable", "Cormorant Garamond", "Iowan Old Style", Georgia, serif',
    weight: 500,
    tracking: '-0.005em',
    wordmarkCase: 'none',
    wordmarkTracking: '0.02em',
    eyebrow: 'body',
    glow: false,
    scale: 1.12,
    fallback: '"Iowan Old Style", Georgia, serif',
  },
  gekiga: {
    id: 'anton',
    family: '"Anton", Impact, "Arial Narrow Bold", sans-serif',
    weight: 400,
    tracking: '0.01em',
    wordmarkCase: 'uppercase',
    wordmarkTracking: '0.04em',
    eyebrow: 'body',
    glow: false,
    scale: 1.1,
    fallback: 'Impact, "Arial Narrow Bold", sans-serif',
  },
  'shojo-bloom': {
    id: 'zen-maru-gothic',
    family: '"Zen Maru Gothic", "Hiragino Maru Gothic ProN", ui-rounded, Inter, sans-serif',
    weight: 700,
    tracking: '0em',
    wordmarkCase: 'none',
    wordmarkTracking: '0em',
    eyebrow: 'body',
    glow: false,
    fallback: '"Hiragino Maru Gothic ProN", ui-rounded, Inter, sans-serif',
  },
  'neon-yatai': {
    id: 'chakra-petch',
    family: '"Chakra Petch", Bahnschrift, "DIN Condensed", "Arial Narrow", sans-serif',
    weight: 700,
    tracking: '0.02em',
    wordmarkCase: 'uppercase',
    wordmarkTracking: '0.08em',
    eyebrow: 'body',
    glow: true,
    scale: 1.2,
    fallback: 'Bahnschrift, "DIN Condensed", "Arial Narrow", sans-serif',
  },
  'mecha-draft': {
    id: 'jetbrains-mono',
    family: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    weight: 700,
    tracking: '-0.02em',
    wordmarkCase: 'uppercase',
    wordmarkTracking: '0.02em',
    eyebrow: 'mono',
    glow: false,
    fallback: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
};

const MANGA_PETS: Readonly<Record<MangaThemeId, ThemePetId>> = {
  'hanko-pop': 'pon',
  'sumi-tone': 'sumi',
  'sumi-glass': 'kiri',
  gekiga: 'onimaru',
  'shojo-bloom': 'momo',
  'neon-yatai': 'kon',
  'mecha-draft': 'kiko',
};

/** Opaque/flat themes keep covers quiet; frosted themes show the soft halo. */
const MANGA_COVER_GLOW: Readonly<Record<MangaThemeId, boolean>> = {
  'hanko-pop': false,
  'sumi-tone': false,
  'sumi-glass': true,
  gekiga: false,
  'shojo-bloom': true,
  'neon-yatai': true,
  'mecha-draft': true,
};

/** The default pet for classic and custom themes (family lead). */
export const DEFAULT_THEME_PET: ThemePetId = 'sumi';

function mangaTheme(input: {
  readonly id: MangaThemeId;
  readonly name: string;
  readonly description: string;
  readonly geometry: ThemeGeometry;
  readonly light: BoardTokens;
  readonly dark: BoardTokens;
}): ThemePresetDefinition {
  return {
    id: input.id,
    name: input.name,
    description: input.description,
    light: boardColors(input.light, STAGE_LIGHT),
    dark: boardColors(input.dark, STAGE_DARK),
    overrides: {
      light: boardOverrides(input.light, false),
      dark: boardOverrides(input.dark, true),
    },
    geometry: input.geometry,
    material: { light: boardMaterial(input.light), dark: boardMaterial(input.dark) },
    font: MANGA_DISPLAY_FONTS[input.id],
    pet: MANGA_PETS[input.id],
    coverGlow: MANGA_COVER_GLOW[input.id],
  };
}

/** Flat themes paint their glass as an opaque surface (no translucency to fall back from). */
const OPAQUE = { thin: 1, regular: 1, thick: 1 } as const;
/** Translucent themes hold at least .86 on the regular tier (round-2 measurement). */
const FROSTED = { thin: 0.72, regular: 0.86, thick: 0.92 } as const;

/** Round 2's shared geometry: cover 10 / control 12 / card 18 / bar 22 / pill. */
function sharedGeometry(edgeWidth: string, texture: ThemeGeometry['texture']): ThemeGeometry {
  return {
    radius: {
      box: '1.125rem',
      control: '0.75rem',
      btn: '9999px',
      badge: '9999px',
      glass: '1.375rem',
    },
    edgeWidth,
    texture,
  };
}

function hardOffset(color: string): ThemeMaterial['elevation'] {
  return [`2px 2px 0 ${color}`, `3px 3px 0 ${color}`, `4px 4px 0 ${color}`, `6px 6px 0 ${color}`];
}

const SOFT_LIGHT: ThemeMaterial['elevation'] = [
  '0 1px 2px rgb(28 25 22 / 0.05)',
  '0 1px 2px rgb(28 25 22 / 0.05), 0 10px 28px rgb(28 25 22 / 0.1)',
  '0 2px 4px rgb(28 25 22 / 0.06), 0 18px 44px rgb(28 25 22 / 0.14)',
  '0 28px 72px rgb(28 25 22 / 0.22)',
];

const SOFT_DARK: ThemeMaterial['elevation'] = [
  '0 1px 2px rgb(0 0 0 / 0.35), inset 0 1px 0 rgb(255 255 255 / 0.03)',
  '0 1px 2px rgb(0 0 0 / 0.4), 0 8px 24px rgb(0 0 0 / 0.45)',
  '0 2px 4px rgb(0 0 0 / 0.45), 0 16px 40px rgb(0 0 0 / 0.55)',
  '0 24px 64px rgb(0 0 0 / 0.6)',
];

const HANKO_POP = mangaTheme({
  id: 'hanko-pop',
  name: 'Hanko Pop',
  description: 'Stamp red, heavy ink edges and hard offset shadows.',
  geometry: {
    radius: {
      box: '1.25rem',
      control: '0.875rem',
      btn: '0.875rem',
      badge: '9999px',
      glass: '1.5rem',
    },
    edgeWidth: '3px',
    texture: 'burst',
  },
  light: {
    canvas: '#ffe7c2',
    bg: '#fff6e5',
    surface: '#ffffff',
    surfaceRaised: '#ffffff',
    ink: '#121010',
    muted: '#4d463f',
    edge: '#121010',
    rule: '#ecdcbc',
    track: '#f1e2c6',
    accent: '#c8261b',
    onAccent: '#fffaf0',
    primarySoft: 'rgb(200 38 27 / 0.12)',
    glass: { tint: '#ffffff', ...OPAQUE },
    elevation: hardOffset('#121010'),
    status: STATUS_LIGHT,
  },
  // Designed for this slice: warm night paper, the stamp lifted to #ff5a47 so ink-dark
  // text sits on it, and a warm grey edge instead of a 3px bright outline.
  dark: {
    canvas: '#0d0a08',
    bg: '#16110e',
    surface: '#211a16',
    surfaceRaised: '#2a221d',
    ink: '#fff3e0',
    muted: '#c9bca8',
    // Lifted from #94897a so focus also clears 3:1 over the stylesheet's dark wash stops.
    edge: '#a39886',
    rule: '#3b322b',
    track: '#2d251f',
    accent: '#ff5a47',
    onAccent: '#16110e',
    primarySoft: 'rgb(255 90 71 / 0.18)',
    glass: { tint: '#211a16', ...OPAQUE },
    elevation: hardOffset('#000000'),
    status: STATUS_DARK,
  },
});

const SUMI_TONE = mangaTheme({
  id: 'sumi-tone',
  name: 'Sumi & Tone',
  description: 'Quiet ink on paper with screentone and a coral seal.',
  geometry: {
    radius: {
      box: '0.375rem',
      control: '0.25rem',
      btn: '0.25rem',
      badge: '0.1875rem',
      glass: '0.5rem',
    },
    edgeWidth: '1.5px',
    texture: 'tone',
  },
  light: {
    canvas: '#ece4d5',
    bg: '#f7f1e6',
    surface: '#fffaf1',
    surfaceRaised: '#fffaf1',
    ink: '#1d1a17',
    muted: '#5f574e',
    edge: '#1d1a17',
    rule: '#e2d8c8',
    track: '#e2d8c8',
    accent: '#ff5a3c',
    onAccent: '#1a0d09',
    primarySoft: 'rgb(255 90 60 / 0.14)',
    glass: { tint: '#fffaf1', ...OPAQUE },
    elevation: SOFT_LIGHT,
    status: STATUS_LIGHT,
  },
  // Designed for this slice: the negative plate (paper and ink swap), warm not neutral.
  dark: {
    canvas: '#0f0d0b',
    bg: '#171411',
    surface: '#201c18',
    surfaceRaised: '#29241f',
    ink: '#f2eadb',
    muted: '#b5ab9b',
    edge: '#8a8072',
    rule: '#3a342d',
    track: '#3a342d',
    accent: '#ff7a5c',
    onAccent: '#1a0d09',
    primarySoft: 'rgb(255 122 92 / 0.18)',
    glass: { tint: '#201c18', ...OPAQUE },
    elevation: SOFT_DARK,
    status: STATUS_DARK,
  },
});

const SUMI_GLASS = mangaTheme({
  id: 'sumi-glass',
  name: 'Sumi Glass',
  description: 'Frosted glass over screentone paper, with pill controls.',
  geometry: {
    radius: {
      box: '1.5rem',
      control: '0.875rem',
      btn: '9999px',
      badge: '9999px',
      glass: '1.75rem',
    },
    edgeWidth: '1px',
    texture: 'tone',
  },
  light: {
    canvas: '#e9e2d5',
    bg: '#f4eee4',
    surface: '#fffaf3',
    surfaceRaised: '#fffaf3',
    ink: '#1c1916',
    muted: '#58514a',
    // OKLCH lightness only, down from #8a8075: 3:1 on the --muted trough (was 2.82).
    edge: '#847a6f',
    rule: '#e3dbcd',
    track: '#e3dbcd',
    accent: '#ff5a3c',
    onAccent: '#1a0d09',
    primarySoft: 'rgb(255 90 60 / 0.14)',
    glass: { tint: '#fffbf5', ...FROSTED },
    elevation: SOFT_LIGHT,
    status: STATUS_LIGHT,
  },
  // Designed for this slice and re-measured at .86 glass (round-2 lesson).
  dark: {
    canvas: '#0e0d0c',
    bg: '#151310',
    surface: '#1d1a17',
    surfaceRaised: '#262220',
    ink: '#f4eee4',
    muted: '#bfb6a9',
    // OKLCH lightness only, up from #7f776c: 3:1 on the --muted trough (was 2.92).
    edge: '#837b6f',
    rule: '#36312b',
    track: '#36312b',
    accent: '#ff7a5c',
    onAccent: '#1a0d09',
    primarySoft: 'rgb(255 122 92 / 0.18)',
    glass: { tint: '#1d1a17', ...FROSTED },
    elevation: SOFT_DARK,
    status: STATUS_DARK,
  },
});

const GEKIGA = mangaTheme({
  id: 'gekiga',
  name: 'Gekiga',
  description: 'Newsprint greys, heavy blacks and a single blood red.',
  geometry: sharedGeometry('2px', 'hatch'),
  light: {
    canvas: '#d6d3cd',
    bg: '#ecebe7',
    surface: '#f8f7f4',
    surfaceRaised: '#f8f7f4',
    ink: '#111111',
    muted: '#4f4c48',
    edge: '#111111',
    rule: '#b9b5ae',
    track: '#cfccc6',
    accent: '#b0141c',
    onAccent: '#ffffff',
    primarySoft: 'rgb(176 20 28 / 0.12)',
    glass: { tint: '#f8f7f4', ...OPAQUE },
    elevation: hardOffset('#111111'),
    status: STATUS_LIGHT,
  },
  dark: {
    canvas: '#050505',
    bg: '#0e0e0e',
    surface: '#1a1a1a',
    surfaceRaised: '#222222',
    ink: '#efede8',
    muted: '#a8a39b',
    // OKLCH lightness only, up from #77736c: 3:1 on the --muted trough (was 2.75).
    edge: '#7f7b74',
    rule: '#33312e',
    track: '#33312e',
    accent: '#ff4040',
    onAccent: '#0e0e0e',
    primarySoft: 'rgb(255 64 64 / 0.18)',
    glass: { tint: '#1a1a1a', ...OPAQUE },
    elevation: hardOffset('#000000'),
    status: STATUS_DARK,
  },
});

const SHOJO_BLOOM = mangaTheme({
  id: 'shojo-bloom',
  name: 'Shōjo Bloom',
  description: 'Rose and lavender tones with sparkle screentone.',
  geometry: sharedGeometry('1.5px', 'sparkle'),
  light: {
    canvas: '#f6e4ec',
    bg: '#fff6f9',
    surface: '#ffffff',
    surfaceRaised: '#ffffff',
    ink: '#3b1d33',
    muted: '#74506a',
    // OKLCH lightness only, down from #b07a98: 3:1 on the --muted trough (was 2.56), the rail
    // (2.83) and thick glass over black imagery (2.89).
    edge: '#a26d8b',
    rule: '#f0d3e0',
    track: '#f4d6e3',
    accent: '#ff8fb8',
    onAccent: '#3b1d33',
    primarySoft: 'rgb(255 143 184 / 0.2)',
    glass: { tint: '#ffffff', ...FROSTED },
    elevation: [
      '0 1px 2px rgb(194 24 91 / 0.08)',
      '0 6px 16px -8px rgb(194 24 91 / 0.35)',
      '0 12px 28px -10px rgb(194 24 91 / 0.38)',
      '0 24px 56px -16px rgb(59 29 51 / 0.35)',
    ],
    status: STATUS_LIGHT,
  },
  dark: {
    canvas: '#130a12',
    bg: '#1d121c',
    surface: '#2a1a28',
    surfaceRaised: '#33212f',
    ink: '#fbe9f2',
    muted: '#c9a6bb',
    edge: '#9b6c8a',
    rule: '#3e2a3b',
    track: '#3e2a3b',
    accent: '#ff8fb8',
    onAccent: '#2a0f20',
    primarySoft: 'rgb(255 143 184 / 0.18)',
    glass: { tint: '#2a1a28', ...FROSTED },
    elevation: [
      '0 1px 2px rgb(0 0 0 / 0.4)',
      '0 8px 20px -10px rgb(0 0 0 / 0.6)',
      '0 14px 32px -12px rgb(0 0 0 / 0.65)',
      '0 24px 64px rgb(0 0 0 / 0.6)',
    ],
    status: STATUS_DARK,
  },
});

const NEON_YATAI = mangaTheme({
  id: 'neon-yatai',
  name: 'Neon Yatai',
  description: 'Night-market signage: violet black with magenta and cyan light.',
  geometry: sharedGeometry('1.5px', 'scanline'),
  light: {
    canvas: '#e4e1ef',
    bg: '#f4f2fa',
    surface: '#ffffff',
    surfaceRaised: '#ffffff',
    ink: '#15122b',
    muted: '#514c70',
    edge: '#7a74a3',
    rule: '#dedaf0',
    track: '#dcd8ec',
    accent: '#ff3ea5',
    onAccent: '#15122b',
    primarySoft: 'rgb(255 62 165 / 0.14)',
    glass: { tint: '#ffffff', ...FROSTED },
    elevation: [
      '0 1px 2px rgb(21 18 43 / 0.06)',
      '0 8px 18px -10px rgb(255 62 165 / 0.55)',
      '0 14px 30px -12px rgb(255 62 165 / 0.5)',
      '0 24px 64px rgb(21 18 43 / 0.25)',
    ],
    status: STATUS_LIGHT,
  },
  dark: {
    canvas: '#07060d',
    bg: '#0d0b18',
    surface: '#16132a',
    surfaceRaised: '#1d1935',
    ink: '#f3f0ff',
    muted: '#a9a3c9',
    // OKLCH lightness only, up from #6a62a8: 3:1 on the --muted trough (was 2.65) and thick
    // glass over white imagery (2.74).
    edge: '#736cb3',
    rule: '#2a2550',
    track: '#2a2550',
    accent: '#ff3ea5',
    onAccent: '#0d0b18',
    primarySoft: 'rgb(255 62 165 / 0.18)',
    glass: { tint: '#16132a', ...FROSTED },
    elevation: [
      '0 0 0 1px rgb(255 62 165 / 0.12)',
      '0 0 0 1px rgb(255 62 165 / 0.25), 0 10px 24px -12px rgb(255 62 165 / 0.55)',
      '0 0 0 1px rgb(255 62 165 / 0.3), 0 16px 36px -12px rgb(255 62 165 / 0.5)',
      '0 24px 64px rgb(0 0 0 / 0.7)',
    ],
    status: STATUS_DARK,
  },
});

const MECHA_DRAFT = mangaTheme({
  id: 'mecha-draft',
  name: 'Mecha Draft',
  description: 'Blueprint greys and blues with a hazard-amber primary.',
  geometry: sharedGeometry('1.5px', 'grid'),
  light: {
    canvas: '#dbe2e8',
    bg: '#eef2f5',
    surface: '#fbfcfd',
    surfaceRaised: '#fbfcfd',
    ink: '#0f1a24',
    muted: '#47566a',
    edge: '#5b6b7e',
    rule: '#d4dce4',
    // One step below the board's track: #d4dce4 sat 10 sRGB from the #dbe2e8 rail.
    track: '#cdd6df',
    accent: '#ffb21a',
    onAccent: '#0f1a24',
    primarySoft: 'rgb(255 178 26 / 0.18)',
    glass: { tint: '#fbfcfd', ...FROSTED },
    elevation: [
      '0 1px 0 rgb(15 26 36 / 0.08)',
      '0 1px 0 rgb(15 26 36 / 0.08), 0 6px 16px rgb(15 26 36 / 0.08)',
      '0 1px 0 rgb(15 26 36 / 0.1), 0 12px 32px rgb(15 26 36 / 0.12)',
      '0 24px 64px rgb(15 26 36 / 0.22)',
    ],
    status: STATUS_LIGHT,
  },
  dark: {
    canvas: '#071019',
    bg: '#0b1622',
    surface: '#122131',
    surfaceRaised: '#182a3d',
    ink: '#e6eef5',
    muted: '#93a6b9',
    // OKLCH lightness only, up from #5a7896: 3:1 on the --muted trough (was 2.76) and thick
    // glass over white imagery (2.81).
    edge: '#61809e',
    rule: '#213449',
    track: '#213449',
    accent: '#ffb21a',
    onAccent: '#0b1622',
    primarySoft: 'rgb(255 178 26 / 0.16)',
    glass: { tint: '#122131', ...FROSTED },
    elevation: [
      '0 1px 0 rgb(0 0 0 / 0.4)',
      '0 1px 0 rgb(0 0 0 / 0.4), 0 8px 24px rgb(0 0 0 / 0.4)',
      '0 2px 0 rgb(0 0 0 / 0.45), 0 16px 40px rgb(0 0 0 / 0.5)',
      '0 24px 64px rgb(0 0 0 / 0.6)',
    ],
    status: STATUS_DARK,
  },
});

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
  HANKO_POP,
  SUMI_TONE,
  SUMI_GLASS,
  GEKIGA,
  SHOJO_BLOOM,
  NEON_YATAI,
  MECHA_DRAFT,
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
  return PRESET_BY_ID.get(presetId as ThemePresetId) ?? PRESET_BY_ID.get(DEFAULT_THEME_ID)!;
}

export function isThemePresetId(value: string): value is ThemePresetId {
  return PRESET_BY_ID.has(value as ThemePresetId);
}

export function resolveThemeDisplayFont(presetId: string): ThemeDisplayFont {
  return PRESET_BY_ID.get(presetId as ThemePresetId)?.font ?? DEFAULT_DISPLAY_FONT;
}

export function resolveThemePresetPet(presetId: string): ThemePetId {
  return PRESET_BY_ID.get(presetId as ThemePresetId)?.pet ?? DEFAULT_THEME_PET;
}

export function resolveThemeCoverGlow(presetId: string): boolean {
  return PRESET_BY_ID.get(presetId as ThemePresetId)?.coverGlow === true;
}
