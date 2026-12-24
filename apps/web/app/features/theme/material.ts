import type { ThemeDefinition, ThemeGeometry, ThemeMaterial, ThemeTexture } from '@app/shared';

import { getBuiltInThemeDefinition, isBuiltInThemeId } from './built-in-themes.js';
import { parseCssColor } from './color.js';
import {
  accentTextColor,
  buildThemeCssVariablesForDefinition,
  progressFillColor,
} from './derive.js';
import { LEGACY_THEME_GEOMETRY, LEGACY_THEME_MATERIAL } from './geometry.js';
import type { ThemeAppearance } from './tokens.js';

/**
 * The geometry and material variables a theme paints on the root beside its colour roles
 * (DESIGN.md §2.6). The reader stage tier (`--glass-stage`, `--glass-depth-*-stage`,
 * `--stage-*`) is deliberately absent: the stage never follows the app theme.
 */
export const THEME_MATERIAL_VARIABLES = [
  '--radius-box',
  '--radius-control',
  '--radius-btn',
  '--radius-badge',
  '--radius-glass',
  '--edge-width',
  '--edge',
  '--surface',
  '--surface-raised',
  '--primary-soft',
  // Derived, not stored: the primary walked to 3.1:1 against `--muted` (`progressFillColor`).
  '--progress-fill',
  // Derived too: the same colour, readable as text on a popover (`accentTextColor`).
  '--accent-text',
  '--glass-thin',
  '--glass-regular',
  '--glass-thick',
  '--glass-muted-foreground',
  '--elevation-1',
  '--elevation-2',
  '--elevation-3',
  '--elevation-4',
] as const;

type ThemeMaterialVariable = (typeof THEME_MATERIAL_VARIABLES)[number];
export type ThemeMaterialVariables = Readonly<Record<ThemeMaterialVariable, string>>;

/** A theme stored before geometry inherits its built-in origin's shape, else the legacy one. */
function originDefinition(definition: ThemeDefinition): ThemeDefinition | undefined {
  const origin = definition.basedOn;
  return origin !== undefined && isBuiltInThemeId(origin)
    ? getBuiltInThemeDefinition(origin)
    : undefined;
}

export function resolveThemeGeometry(definition: ThemeDefinition): ThemeGeometry {
  return definition.geometry ?? originDefinition(definition)?.geometry ?? LEGACY_THEME_GEOMETRY;
}

export function resolveThemeMaterial(
  definition: ThemeDefinition,
  appearance: ThemeAppearance,
): ThemeMaterial {
  return (
    definition[appearance].material ??
    originDefinition(definition)?.[appearance].material ??
    LEGACY_THEME_MATERIAL[appearance]
  );
}

export function resolveThemeTexture(definition: ThemeDefinition): ThemeTexture {
  return resolveThemeGeometry(definition).texture;
}

function trimAlpha(alpha: number): string {
  return String(Number(alpha.toFixed(3)));
}

/** `rgb(r g b / a)` for an sRGB tint; other notations go through `color-mix`. */
export function formatGlassFill(tint: string, alpha: number): string {
  const rgb = parseCssColor(tint);
  if (rgb === undefined) {
    return `color-mix(in srgb, ${tint} ${trimAlpha(alpha * 100)}%, transparent)`;
  }
  const [red, green, blue] = rgb.map((channel) => Math.round(channel * 255));
  return `rgb(${red} ${green} ${blue} / ${trimAlpha(alpha)})`;
}

export function buildThemeMaterialVariables(
  definition: ThemeDefinition,
  appearance: ThemeAppearance,
): ThemeMaterialVariables {
  const geometry = resolveThemeGeometry(definition);
  const material = resolveThemeMaterial(definition, appearance);
  const { glass, elevation } = material;
  const colors = buildThemeCssVariablesForDefinition(definition, appearance);

  const progressFill = progressFillColor(colors['--primary'], colors['--muted']);
  return {
    '--radius-box': geometry.radius.box,
    '--radius-control': geometry.radius.control,
    '--radius-btn': geometry.radius.btn,
    '--radius-badge': geometry.radius.badge,
    '--radius-glass': geometry.radius.glass,
    '--edge-width': geometry.edgeWidth,
    '--edge': material.edge,
    '--surface': material.surface,
    '--surface-raised': material.surfaceRaised,
    '--primary-soft': material.primarySoft,
    '--progress-fill': progressFill,
    '--accent-text': accentTextColor(progressFill, {
      popover: colors['--popover'],
      muted: colors['--muted'],
      foreground: colors['--popover-foreground'],
    }),
    '--glass-thin': formatGlassFill(glass.tint, glass.thin),
    '--glass-regular': formatGlassFill(glass.tint, glass.regular),
    '--glass-thick': formatGlassFill(glass.tint, glass.thick),
    '--glass-muted-foreground': material.glassMutedForeground,
    '--elevation-1': elevation[0],
    '--elevation-2': elevation[1],
    '--elevation-3': elevation[2],
    '--elevation-4': elevation[3],
  };
}
