import { isPlainObject } from './object.js';
import type { AppResult } from './result.js';
import { createAppError, err, ok } from './result.js';

/** Version of the stored theme document. Bump when the shape changes incompatibly. */
export const THEME_DEFINITION_SCHEMA_VERSION = 1 as const;

/**
 * The user-editable core. Every other token is derived from these seeds so a theme
 * stays coherent; advanced users can still pin individual CSS variables via `overrides`.
 */
export const THEME_SEED_TOKEN_NAMES = [
  'background',
  'foreground',
  'accent',
  'primary',
  'surface',
  'border',
  'readerBackground',
  'destructive',
  'success',
  'warning',
] as const;

export type ThemeSeedTokenName = (typeof THEME_SEED_TOKEN_NAMES)[number];

export type ThemeSeeds = Readonly<Record<ThemeSeedTokenName, string>>;

/**
 * The allow-list for per-token overrides. It is also the exact set of CSS variables
 * the theme layer paints, so moving this list here lets the backup validator reject
 * unknown tokens without importing `@app/theme` (which depends on this package).
 */
export const THEME_OVERRIDE_TOKENS = [
  '--background',
  '--foreground',
  '--muted',
  '--muted-foreground',
  '--popover',
  '--popover-foreground',
  '--card',
  '--card-foreground',
  '--border',
  '--input',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--secondary-foreground',
  '--accent',
  '--accent-foreground',
  '--destructive',
  '--destructive-glass',
  '--destructive-foreground',
  '--success',
  '--success-glass',
  '--warning',
  '--warning-glass',
  '--ring',
  '--reader-background',
  '--sidebar',
  '--sidebar-foreground',
  '--sidebar-border',
  '--sidebar-accent',
  '--sidebar-accent-foreground',
] as const;

export type ThemeOverrideToken = (typeof THEME_OVERRIDE_TOKENS)[number];

const THEME_OVERRIDE_TOKEN_SET: ReadonlySet<string> = new Set(THEME_OVERRIDE_TOKENS);

/** Per-token CSS variables (`--accent`, `--ring`, …) keyed the way they are applied. */
export type ThemeOverrides = Readonly<Partial<Record<ThemeOverrideToken, string>>>;

/** Custom themes are the only definitions a backup carries; built-ins come from code. */
export const CUSTOM_THEME_ID_PREFIX = 'custom:' as const;

export function isCustomThemeId(value: string): boolean {
  return value.startsWith(CUSTOM_THEME_ID_PREFIX) && value.length > CUSTOM_THEME_ID_PREFIX.length;
}

/** The radius roles behind `rounded-box|control|btn|badge|glass` (DESIGN.md §4). */
export const THEME_RADIUS_ROLES = ['box', 'control', 'btn', 'badge', 'glass'] as const;
export type ThemeRadiusRole = (typeof THEME_RADIUS_ROLES)[number];

/**
 * The texture slot a theme fills (DESIGN.md §2.6). Each id maps to a decorative pattern
 * in the shared stylesheet, painted from the theme's own ink; `none` is flat.
 */
export const THEME_TEXTURES = [
  'none',
  'tone',
  'burst',
  'hatch',
  'sparkle',
  'scanline',
  'grid',
] as const;
export type ThemeTexture = (typeof THEME_TEXTURES)[number];

/** Appearance-independent shape: one radius scale, one edge width and one texture per theme. */
export interface ThemeGeometry {
  /** CSS lengths in `px` or `rem`; `9999px` is a pill. */
  readonly radius: Readonly<Record<ThemeRadiusRole, string>>;
  /** The control edge width in `px` (0.5–4). */
  readonly edgeWidth: string;
  readonly texture: ThemeTexture;
}

/** The four elevation steps behind `shadow-sm|md|lg|xl` (DESIGN.md §2.4). */
export type ThemeElevationScale = readonly [string, string, string, string];

/** Per-appearance material: the paint that is not a seed-derived colour role. */
export interface ThemeMaterial {
  /** `--surface`: content surfaces and the thin/regular glass solid fallback. */
  readonly surface: string;
  /** `--surface-raised`: raised overlays and the thick glass solid fallback. */
  readonly surfaceRaised: string;
  /** `--primary-soft`: the translucent primary tint. */
  readonly primarySoft: string;
  /** `--edge`: the control boundary colour, at least 3:1 on the canvas and surface. */
  readonly edge: string;
  /** `--glass-muted-foreground`: secondary text on app glass. */
  readonly glassMutedForeground: string;
  /** App glass tint and the alpha of each tier. The reader stage tier is never themed. */
  readonly glass: {
    readonly tint: string;
    readonly thin: number;
    readonly regular: number;
    readonly thick: number;
  };
  readonly elevation: ThemeElevationScale;
}

export interface ThemeAppearanceDefinition {
  readonly seeds: ThemeSeeds;
  readonly overrides?: ThemeOverrides;
  /** Absent on themes stored before per-theme material; derived defaults apply. */
  readonly material?: ThemeMaterial;
}

export interface ThemeDefinition {
  readonly schemaVersion: typeof THEME_DEFINITION_SCHEMA_VERSION;
  readonly id: string;
  readonly name: string;
  /** Built-in preset id this theme was started from, if any. */
  readonly basedOn?: string;
  /** Absent on themes stored before per-theme geometry; derived defaults apply. */
  readonly geometry?: ThemeGeometry;
  readonly light: ThemeAppearanceDefinition;
  readonly dark: ThemeAppearanceDefinition;
}

/** A radius is a plain `px`/`rem` length: no functions, no `var()`, nothing to inject. */
export const THEME_RADIUS_PATTERN = /^(?:0|\d{1,4}(?:\.\d{1,4})?(?:px|rem))$/;
export const THEME_EDGE_WIDTH_PATTERN = /^(?:0\.[5-9]\d{0,3}|[1-3](?:\.\d{1,4})?|4)px$/;
/**
 * A shadow list is lengths, `inset` and colour functions; the character set has no `;`,
 * braces, quotes or `:`, and resource or variable functions are refused.
 */
const THEME_SHADOW_CHARACTERS = /^[\w\s#.,%()/-]+$/;
const THEME_SHADOW_FORBIDDEN = /url\(|var\(|env\(|attr\(|image|expression/i;
const THEME_SHADOW_MAX_LENGTH = 240;

export function isThemeShadow(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= THEME_SHADOW_MAX_LENGTH &&
    THEME_SHADOW_CHARACTERS.test(value) &&
    !THEME_SHADOW_FORBIDDEN.test(value)
  );
}

function isUnitInterval(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function validateGeometryShape(value: unknown, issues: ThemeDefinitionIssue[]): void {
  if (!isPlainObject(value)) {
    issues.push({ path: 'geometry', message: 'geometry must be an object.' });
    return;
  }
  const radius = value['radius'];
  if (!isPlainObject(radius)) {
    issues.push({ path: 'geometry.radius', message: 'radius must be an object.' });
  } else {
    for (const role of THEME_RADIUS_ROLES) {
      const length = radius[role];
      if (typeof length !== 'string' || !THEME_RADIUS_PATTERN.test(length)) {
        issues.push({
          path: `geometry.radius.${role}`,
          message: `Radius "${role}" must be a px or rem length.`,
        });
      }
    }
  }
  const edgeWidth = value['edgeWidth'];
  if (typeof edgeWidth !== 'string' || !THEME_EDGE_WIDTH_PATTERN.test(edgeWidth)) {
    issues.push({ path: 'geometry.edgeWidth', message: 'edgeWidth must be 0.5px to 4px.' });
  }
  const texture = value['texture'];
  if (typeof texture !== 'string' || !(THEME_TEXTURES as readonly string[]).includes(texture)) {
    issues.push({
      path: 'geometry.texture',
      message: `texture must be one of ${THEME_TEXTURES.join(', ')}.`,
    });
  }
}

const MATERIAL_COLOR_KEYS = [
  'surface',
  'surfaceRaised',
  'primarySoft',
  'edge',
  'glassMutedForeground',
] as const;

function validateMaterialShape(value: unknown, path: string, issues: ThemeDefinitionIssue[]): void {
  if (!isPlainObject(value)) {
    issues.push({ path, message: 'material must be an object.' });
    return;
  }
  for (const key of MATERIAL_COLOR_KEYS) {
    if (!isNonEmptyString(value[key])) {
      issues.push({ path: `${path}.${key}`, message: `"${key}" must be a CSS color string.` });
    }
  }
  const glass = value['glass'];
  if (!isPlainObject(glass)) {
    issues.push({ path: `${path}.glass`, message: 'glass must be an object.' });
  } else {
    if (!isNonEmptyString(glass['tint'])) {
      issues.push({
        path: `${path}.glass.tint`,
        message: 'glass tint must be a CSS color string.',
      });
    }
    for (const tier of ['thin', 'regular', 'thick'] as const) {
      if (!isUnitInterval(glass[tier])) {
        issues.push({ path: `${path}.glass.${tier}`, message: 'Glass alpha must be 0 to 1.' });
      }
    }
  }
  const elevation = value['elevation'];
  if (!Array.isArray(elevation) || elevation.length !== 4) {
    issues.push({ path: `${path}.elevation`, message: 'elevation must list four shadows.' });
  } else {
    elevation.forEach((shadow, index) => {
      if (!isThemeShadow(shadow)) {
        issues.push({
          path: `${path}.elevation.${index}`,
          message: 'Elevation must be a box-shadow of lengths and colors.',
        });
      }
    });
  }
}

export interface ThemeDefinitionIssue {
  readonly path: string;
  readonly message: string;
}

export type ThemeDefinitionValidation = AppResult<ThemeDefinition> & {
  readonly issues: readonly ThemeDefinitionIssue[];
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Structural validation used by the backup document and the `themes` repository,
 * which cannot reach the culori engine in `@app/theme` (that package depends on
 * `@app/shared`, not the other way round). Color syntax is validated by
 * `@app/theme` before a definition is stored; this layer rejects shapes that could
 * smuggle in unknown tokens or built-in ids.
 */
export function validateThemeDefinitionShape(input: unknown): ThemeDefinitionValidation {
  const issues: ThemeDefinitionIssue[] = [];

  if (!isPlainObject(input)) {
    return {
      ok: false,
      error: createAppError({
        code: 'theme.invalid',
        message: 'Theme definition must be an object.',
      }),
      issues: [{ path: '', message: 'Theme definition must be an object.' }],
    };
  }

  if (input['schemaVersion'] !== THEME_DEFINITION_SCHEMA_VERSION) {
    issues.push({
      path: 'schemaVersion',
      message: `Expected schemaVersion ${THEME_DEFINITION_SCHEMA_VERSION}.`,
    });
  }
  if (!isNonEmptyString(input['id'])) {
    issues.push({ path: 'id', message: 'Theme id is required.' });
  } else if (!isCustomThemeId(input['id'])) {
    issues.push({
      path: 'id',
      message: 'Only custom themes can be stored; the id must start with "custom:".',
    });
  }
  if (!isNonEmptyString(input['name'])) {
    issues.push({ path: 'name', message: 'Theme name is required.' });
  }
  if (input['basedOn'] !== undefined && !isNonEmptyString(input['basedOn'])) {
    issues.push({ path: 'basedOn', message: 'basedOn must be a non-empty string.' });
  }
  if (input['geometry'] !== undefined) {
    validateGeometryShape(input['geometry'], issues);
  }

  for (const appearance of ['light', 'dark'] as const) {
    const value = input[appearance];
    if (!isPlainObject(value)) {
      issues.push({ path: appearance, message: `${appearance} appearance is required.` });
      continue;
    }

    const seeds = value['seeds'];
    if (!isPlainObject(seeds)) {
      issues.push({ path: `${appearance}.seeds`, message: 'seeds must be an object.' });
    } else {
      for (const name of THEME_SEED_TOKEN_NAMES) {
        if (!isNonEmptyString(seeds[name])) {
          issues.push({
            path: `${appearance}.seeds.${name}`,
            message: `Seed "${name}" must be a CSS color string.`,
          });
        }
      }
    }

    const overrides = value['overrides'];
    if (overrides !== undefined) {
      if (!isPlainObject(overrides)) {
        issues.push({ path: `${appearance}.overrides`, message: 'overrides must be an object.' });
      } else {
        for (const [token, color] of Object.entries(overrides)) {
          if (!THEME_OVERRIDE_TOKEN_SET.has(token)) {
            issues.push({
              path: `${appearance}.overrides.${token}`,
              message: `Override token "${token}" is not allow-listed.`,
            });
            continue;
          }
          if (!isNonEmptyString(color)) {
            issues.push({
              path: `${appearance}.overrides.${token}`,
              message: 'Override values must be CSS color strings.',
            });
          }
        }
      }
    }

    if (value['material'] !== undefined) {
      validateMaterialShape(value['material'], `${appearance}.material`, issues);
    }
  }

  if (issues.length > 0) {
    const [first] = issues;
    return {
      ok: false,
      error: createAppError({
        code: 'theme.invalid',
        message: `${first?.path === '' ? '' : `${first?.path}: `}${first?.message ?? 'Invalid theme definition.'}`,
        details: { path: first?.path ?? '' },
      }),
      issues,
    };
  }

  return { ok: true, value: input as unknown as ThemeDefinition, issues: [] };
}

/** Copies geometry into its public shape, dropping unknown keys. */
export function normalizeThemeGeometry(geometry: ThemeGeometry): ThemeGeometry {
  return {
    radius: Object.fromEntries(
      THEME_RADIUS_ROLES.map((role) => [role, geometry.radius[role]]),
    ) as unknown as ThemeGeometry['radius'],
    edgeWidth: geometry.edgeWidth,
    texture: geometry.texture,
  };
}

/** Copies material into its public shape, dropping unknown keys. */
export function normalizeThemeMaterial(material: ThemeMaterial): ThemeMaterial {
  return {
    surface: material.surface,
    surfaceRaised: material.surfaceRaised,
    primarySoft: material.primarySoft,
    edge: material.edge,
    glassMutedForeground: material.glassMutedForeground,
    glass: {
      tint: material.glass.tint,
      thin: material.glass.thin,
      regular: material.glass.regular,
      thick: material.glass.thick,
    },
    elevation: [
      material.elevation[0],
      material.elevation[1],
      material.elevation[2],
      material.elevation[3],
    ],
  };
}

/**
 * Copies a structurally valid definition into the public shape, dropping unknown keys
 * so a round-trip cannot carry arbitrary data through the backup.
 */
export function normalizeThemeDefinitionShape(input: ThemeDefinition): ThemeDefinition {
  const appearance = (value: ThemeAppearanceDefinition): ThemeAppearanceDefinition => ({
    seeds: Object.fromEntries(
      THEME_SEED_TOKEN_NAMES.map((name) => [name, value.seeds[name]]),
    ) as unknown as ThemeSeeds,
    ...(value.overrides !== undefined
      ? {
          overrides: Object.fromEntries(
            Object.entries(value.overrides).map(([token, color]) => [token, color]),
          ),
        }
      : {}),
    ...(value.material !== undefined ? { material: normalizeThemeMaterial(value.material) } : {}),
  });

  return {
    schemaVersion: THEME_DEFINITION_SCHEMA_VERSION,
    id: input.id,
    name: input.name,
    ...(input.basedOn !== undefined ? { basedOn: input.basedOn } : {}),
    ...(input.geometry !== undefined ? { geometry: normalizeThemeGeometry(input.geometry) } : {}),
    light: appearance(input.light),
    dark: appearance(input.dark),
  };
}

export function isThemeDefinition(value: unknown): value is ThemeDefinition {
  return validateThemeDefinitionShape(value).ok;
}

/** Validates a stored/boundary value and returns its normalized copy. */
export function parseThemeDefinitionShape(input: unknown): AppResult<ThemeDefinition> {
  const result = validateThemeDefinitionShape(input);
  if (!result.ok) {
    return err(result.error);
  }
  return ok(normalizeThemeDefinitionShape(result.value));
}
