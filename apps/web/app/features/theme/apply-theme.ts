import {
  resolveStatusAnimation,
  resolveStatusStyle,
  type ThemeDefinition,
  type ThemeSettings,
} from '@app/shared';
import { withThemeSwitchGuard } from '@app/design-system/motion';

import { setTitleBarColors } from '../../lib/window-chrome-store.js';
import { resolveBrandColors } from './brand-colors.js';
import { toHexColor } from './color.js';
import { buildThemeCssVariablesForDefinition } from './derive.js';
import { getBuiltInThemeDefinition } from './built-in-themes.js';
import {
  buildThemeMaterialVariables,
  resolveThemeTexture,
  THEME_MATERIAL_VARIABLES,
} from './material.js';
import { writeThemeBrandSnapshot, writeThemePaintSnapshot } from './paint-snapshot.js';
import { resolveThemeAppearance, resolveThemePet } from './resolve-theme.js';
import { applyTabIcon } from './tab-icon.js';
import { applyThemeColorMeta } from './theme-color.js';
import { resolveThemeDisplayFont } from './presets.js';
import { THEME_CSS_VARIABLES, type ThemeCssVariables } from './tokens.js';

/** Resolves a custom theme definition when the caller loaded one, else the built-in. */
export function resolveThemeDefinitionForSettings(
  settings: ThemeSettings,
  definition?: ThemeDefinition,
): ThemeDefinition {
  return definition ?? getBuiltInThemeDefinition(settings.themeId);
}

export function buildThemeCssVariables(
  settings: ThemeSettings,
  definition?: ThemeDefinition,
): ThemeCssVariables {
  const resolved = resolveThemeDefinitionForSettings(settings, definition);
  return buildThemeCssVariablesForDefinition(resolved, resolveThemeAppearance(settings));
}

/**
 * Paints a theme onto the root. The swap is instant (DESIGN.md §5, m19): the root carries
 * `data-theme-switching` while it repaints, so no control animates its new colours.
 */
export function applyThemeToRoot(
  root: HTMLElement,
  settings: ThemeSettings,
  definition?: ThemeDefinition,
): void {
  withThemeSwitchGuard(root, () => paintThemeOnRoot(root, settings, definition));
}

/**
 * Updates only the pet and status-page attributes on the root when no palette, font, or material
 * token changed, avoiding a full-document `data-theme-switching` transition-suppression recalc.
 */
export function applyThemeMetadataToRoot(root: HTMLElement, settings: ThemeSettings): void {
  const appearance = resolveThemeAppearance(settings);
  const pet = resolveThemePet(settings);
  root.dataset.pet = pet;
  root.dataset.statusStyle = resolveStatusStyle(settings.statusStyle);
  root.dataset.statusAnimation = resolveStatusAnimation(settings.statusAnimation);

  const brand = resolveBrandColors(settings.themeId, appearance);
  void writeThemeBrandSnapshot({
    pet,
    tile: brand.tile,
    ink: brand.ink,
    paper: brand.paper,
    radius: `${brand.radius}px`,
  });
}

function paintThemeOnRoot(
  root: HTMLElement,
  settings: ThemeSettings,
  definition?: ThemeDefinition,
): void {
  const appearance = resolveThemeAppearance(settings);
  const resolved = resolveThemeDefinitionForSettings(settings, definition);
  const cssVariables = buildThemeCssVariablesForDefinition(resolved, appearance);
  const materialVariables = buildThemeMaterialVariables(resolved, appearance);

  root.classList.remove('light', 'dark');
  root.classList.add(appearance);
  // The approved wash belongs to the Minimal palette (`default`); a built-in or custom theme paints its own
  // canvas and keeps its contrast until it defines a wash of its own (DESIGN.md §2.3).
  root.dataset.wash = settings.themeId === 'default' ? 'on' : 'off';

  // DESIGN.md §2.6: the texture slot is a stylesheet pattern keyed by id, so no image or
  // gradient string travels through a theme definition.
  root.dataset.texture = resolveThemeTexture(resolved);

  // Redesign foundation: per-theme display typography and theme pet.
  const displayFont = resolveThemeDisplayFont(settings.themeId);
  root.dataset.displayFont = displayFont.id;
  root.dataset.displayGlow = displayFont.glow ? 'on' : 'off';
  const pet = resolveThemePet(settings);
  root.dataset.pet = pet;
  // Status pages read these from the document, so the root crash page (outside every provider)
  // wears the chosen illustration style and animation concept too.
  root.dataset.statusStyle = resolveStatusStyle(settings.statusStyle);
  root.dataset.statusAnimation = resolveStatusAnimation(settings.statusAnimation);

  for (const key of THEME_CSS_VARIABLES) {
    root.style.setProperty(key, cssVariables[key]);
  }
  for (const key of THEME_MATERIAL_VARIABLES) {
    root.style.setProperty(key, materialVariables[key]);
  }
  root.style.setProperty('--font-display', displayFont.family);
  root.style.setProperty('--font-display-weight', String(displayFont.weight));
  root.style.setProperty('--font-display-tracking', displayFont.tracking);
  root.style.setProperty('--font-wordmark-tracking', displayFont.wordmarkTracking);
  root.style.setProperty('--font-wordmark-case', displayFont.wordmarkCase);
  root.style.setProperty('--font-display-scale', String(displayFont.scale ?? 1));
  root.style.setProperty(
    '--font-eyebrow',
    displayFont.eyebrow === 'mono' ? 'var(--font-family-mono)' : 'var(--font-family-sans)',
  );

  const brand = resolveBrandColors(settings.themeId, appearance);
  const brandRadius = `${brand.radius}px`;
  root.style.setProperty('--brand-tile', brand.tile);
  root.style.setProperty('--brand-ink', brand.ink);
  root.style.setProperty('--brand-paper', brand.paper);
  root.style.setProperty('--brand-radius', brandRadius);

  void writeThemePaintSnapshot({
    appearance,
    background: cssVariables['--background'],
    foreground: cssVariables['--foreground'],
    edgeWidth: materialVariables['--edge-width'],
  });
  void writeThemeBrandSnapshot({
    pet,
    tile: brand.tile,
    ink: brand.ink,
    paper: brand.paper,
    radius: brandRadius,
  });

  if (typeof document !== 'undefined' && root === document.documentElement) {
    applyThemeColorMeta(document, cssVariables['--background']);
    applyTabIcon(document, settings.themeId);
  }

  // The desktop's overlay controls sit on the title bar, which paints the sidebar's chrome colours.
  const color = toHexColor(cssVariables['--sidebar']);
  const symbolColor = toHexColor(cssVariables['--sidebar-foreground']);
  if (color !== undefined && symbolColor !== undefined) setTitleBarColors(color, symbolColor);
}

const BRAND_VARIABLES = ['--brand-tile', '--brand-ink', '--brand-paper', '--brand-radius'] as const;

const DISPLAY_VARIABLES = [
  '--font-display',
  '--font-display-weight',
  '--font-display-tracking',
  '--font-wordmark-tracking',
  '--font-wordmark-case',
  '--font-display-scale',
  '--font-eyebrow',
] as const;

export function clearAppliedTheme(root: HTMLElement): void {
  for (const key of [
    ...THEME_CSS_VARIABLES,
    ...THEME_MATERIAL_VARIABLES,
    ...DISPLAY_VARIABLES,
    ...BRAND_VARIABLES,
  ]) {
    root.style.removeProperty(key);
  }
  delete root.dataset.wash;
  delete root.dataset.texture;
  delete root.dataset.displayFont;
  delete root.dataset.displayGlow;
  delete root.dataset.pet;
  delete root.dataset.statusStyle;
  delete root.dataset.statusAnimation;
}
