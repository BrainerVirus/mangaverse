import type { AppResult, ThemeDefinition, ThemeDefinitionIssue, ThemeSeeds } from '@app/shared';
import {
  createAppError,
  err,
  isThemeShadow,
  normalizeThemeGeometry,
  ok,
  THEME_DEFINITION_SCHEMA_VERSION,
  THEME_EDGE_WIDTH_PATTERN,
  THEME_OVERRIDE_TOKENS,
  THEME_RADIUS_PATTERN,
  THEME_RADIUS_ROLES,
  THEME_SEED_TOKEN_NAMES,
  THEME_TEXTURES,
  type ThemeMaterial,
} from '@app/shared';
import { z } from 'zod';

import { isCssColor, normalizeCssColor } from './color.js';

/**
 * Stable ids for the issues the editor words itself, so display copy and hints
 * never branch on validator text. `schema` is any other structural issue; it
 * keeps the validator's own message.
 */
type ThemeIssueCode =
  | 'unknown-key'
  | 'css-color'
  | 'shadow'
  | 'radius'
  | 'edge-width'
  | 'built-in-id'
  | 'custom-id'
  | 'schema';

/** A validation issue with its stable code; `message` stays the English source text. */
export interface ThemeValidationIssue extends ThemeDefinitionIssue {
  readonly code?: ThemeIssueCode | undefined;
  /** The unknown key, or the rejected built-in id. */
  readonly subject?: string | undefined;
}

const TAGGED_CODES: readonly ThemeIssueCode[] = ['css-color', 'shadow', 'radius', 'edge-width'];

function isTaggedCode(value: unknown): value is ThemeIssueCode {
  return TAGGED_CODES.some((code) => code === value);
}

function refineIssue(code: ThemeIssueCode, message: string) {
  return { message, params: { themeIssue: code } };
}

const cssColorSchema = z
  .string()
  .refine((value) => isCssColor(value), refineIssue('css-color', 'Must be a CSS Color 4 value.'));

const seedSchema = z.object(
  Object.fromEntries(THEME_SEED_TOKEN_NAMES.map((name) => [name, cssColorSchema])) as Record<
    (typeof THEME_SEED_TOKEN_NAMES)[number],
    typeof cssColorSchema
  >,
);

const overrideKeySchema = z.enum(THEME_OVERRIDE_TOKENS);

const alphaSchema = z.number().min(0).max(1);
const shadowSchema = z
  .string()
  .refine(
    (value) => isThemeShadow(value),
    refineIssue('shadow', 'Must be a box-shadow of lengths and colors.'),
  );

const materialSchema = z.object({
  surface: cssColorSchema,
  surfaceRaised: cssColorSchema,
  primarySoft: cssColorSchema,
  edge: cssColorSchema,
  glassMutedForeground: cssColorSchema,
  glass: z.object({
    tint: cssColorSchema,
    thin: alphaSchema,
    regular: alphaSchema,
    thick: alphaSchema,
  }),
  elevation: z.tuple([shadowSchema, shadowSchema, shadowSchema, shadowSchema]),
});

const radiusSchema = z
  .string()
  .refine(
    (value) => THEME_RADIUS_PATTERN.test(value),
    refineIssue('radius', 'Must be a px or rem length.'),
  );

const geometrySchema = z.object({
  radius: z.object(
    Object.fromEntries(THEME_RADIUS_ROLES.map((role) => [role, radiusSchema])) as Record<
      (typeof THEME_RADIUS_ROLES)[number],
      typeof radiusSchema
    >,
  ),
  edgeWidth: z
    .string()
    .refine(
      (value) => THEME_EDGE_WIDTH_PATTERN.test(value),
      refineIssue('edge-width', 'Must be 0.5px to 4px.'),
    ),
  texture: z.enum(THEME_TEXTURES),
});

const appearanceSchema = z.object({
  seeds: seedSchema,
  overrides: z.partialRecord(overrideKeySchema, cssColorSchema).exactOptional(),
  material: materialSchema.exactOptional(),
});

export const themeDefinitionSchema = z.object({
  schemaVersion: z.literal(THEME_DEFINITION_SCHEMA_VERSION),
  id: z.string().min(1),
  name: z.string().min(1),
  basedOn: z.string().min(1).exactOptional(),
  geometry: geometrySchema.exactOptional(),
  light: appearanceSchema,
  dark: appearanceSchema,
});

// Normal parser on purpose: the renderer CSP has no unsafe-eval, so `z.compile`
// would silently fall back and only add the compiler to the bundle. Compiled
// schemas are Node/CI-only (see docs/theme-builder-spec.md).

export type ThemeDefinitionValidation =
  | { readonly ok: true; readonly value: ThemeDefinition }
  | {
      readonly ok: false;
      readonly issues: readonly ThemeValidationIssue[];
      readonly error: ReturnType<typeof createAppError>;
    };

function toIssuePath(path: readonly PropertyKey[]): string {
  return path.map((segment) => String(segment)).join('.');
}

export function validateThemeDefinition(input: unknown): ThemeDefinitionValidation {
  const result = themeDefinitionSchema.safeParse(input);
  if (result.success) {
    return { ok: true, value: result.data as ThemeDefinition };
  }

  const issues = result.error.issues.flatMap((issue): ThemeValidationIssue[] => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({
        path: toIssuePath([...issue.path, key]),
        message: `Unrecognized key: ${key}`,
        code: 'unknown-key',
        subject: key,
      }));
    }
    const tagged: unknown = issue.code === 'custom' ? issue.params?.['themeIssue'] : undefined;
    const code = isTaggedCode(tagged) ? tagged : 'schema';
    return [{ path: toIssuePath(issue.path), message: issue.message, code }];
  });
  const first = issues[0];
  return {
    ok: false,
    issues,
    error: createAppError({
      code: 'theme.invalid',
      message: `${first?.path === undefined || first.path === '' ? '' : `${first.path}: `}${first?.message ?? 'Invalid theme definition.'}`,
      details: { path: first?.path ?? '' },
    }),
  };
}

export function parseThemeDefinition(input: unknown): AppResult<ThemeDefinition> {
  const result = validateThemeDefinition(input);
  return result.ok ? ok(result.value) : err(result.error);
}

function normalizeSeeds(seeds: ThemeSeeds): ThemeSeeds {
  return Object.fromEntries(
    THEME_SEED_TOKEN_NAMES.map((name) => [name, normalizeCssColor(seeds[name]) ?? seeds[name]]),
  ) as unknown as ThemeSeeds;
}

function normalizeMaterial(material: ThemeMaterial): ThemeMaterial {
  const color = (value: string) => normalizeCssColor(value) ?? value;
  return {
    surface: color(material.surface),
    surfaceRaised: color(material.surfaceRaised),
    primarySoft: material.primarySoft,
    edge: color(material.edge),
    glassMutedForeground: color(material.glassMutedForeground),
    glass: { ...material.glass, tint: color(material.glass.tint) },
    elevation: [
      material.elevation[0],
      material.elevation[1],
      material.elevation[2],
      material.elevation[3],
    ],
  };
}

/**
 * Stores every color in its normalized OKLCH form. Built-in definitions are pinned
 * literals instead, so their historical notation stays byte-identical.
 */
export function normalizeThemeDefinition(definition: ThemeDefinition): ThemeDefinition {
  const appearance = (value: ThemeDefinition['light']): ThemeDefinition['light'] => ({
    seeds: normalizeSeeds(value.seeds),
    ...(value.overrides !== undefined
      ? {
          overrides: Object.fromEntries(
            Object.entries(value.overrides).map(([token, color]) => [
              token,
              normalizeCssColor(color) ?? color,
            ]),
          ),
        }
      : {}),
    ...(value.material !== undefined ? { material: normalizeMaterial(value.material) } : {}),
  });

  return {
    schemaVersion: definition.schemaVersion,
    id: definition.id,
    name: definition.name,
    ...(definition.basedOn !== undefined ? { basedOn: definition.basedOn } : {}),
    ...(definition.geometry !== undefined
      ? { geometry: normalizeThemeGeometry(definition.geometry) }
      : {}),
    light: appearance(definition.light),
    dark: appearance(definition.dark),
  };
}
