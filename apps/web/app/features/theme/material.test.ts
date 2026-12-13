// @vitest-environment node
import {
  BACKUP_SCHEMA_VERSION,
  getDefaultReaderSettings,
  parseThemeDefinitionShape,
  validateBackupDocument,
  validateThemeDefinitionShape,
  type ThemeDefinition,
} from '@app/shared';
import { describe, expect, it } from 'vitest';

import { converter } from 'culori';

import { getBuiltInThemeDefinition } from './built-in-themes.js';
import { contrastRatio } from './color.js';
import { buildThemeCssVariablesForDefinition } from './derive.js';
import { THEME_PRESET_IDS } from './presets.js';
import { LEGACY_THEME_GEOMETRY, LEGACY_THEME_MATERIAL } from './geometry.js';
import {
  buildThemeMaterialVariables,
  formatGlassFill,
  resolveThemeGeometry,
  THEME_MATERIAL_VARIABLES,
} from './material.js';
import { normalizeThemeDefinition, validateThemeDefinition } from './theme-definition.js';

/** A custom theme exactly as it was stored before per-theme geometry existed. */
function storedBeforeGeometry(basedOn?: string): ThemeDefinition {
  const source = getBuiltInThemeDefinition('sakura');
  return {
    schemaVersion: 1,
    id: 'custom:old',
    name: 'Old custom',
    ...(basedOn === undefined ? {} : { basedOn }),
    light: { seeds: source.light.seeds },
    dark: { seeds: source.dark.seeds },
  };
}

/** The values the stylesheet painted for every theme before this slice (globals.css @ 9f77870a). */
const PREVIOUS_LOOK = {
  light: {
    '--radius-box': '1.125rem',
    '--radius-control': '0.75rem',
    '--radius-btn': '9999px',
    '--radius-badge': '9999px',
    '--radius-glass': '1.5rem',
    '--surface': '#ffffff',
    '--surface-raised': '#ffffff',
    '--primary-soft': 'rgb(255 90 60 / 0.14)',
    '--glass-thin': 'rgb(255 255 255 / 0.55)',
    '--glass-regular': 'rgb(255 255 255 / 0.68)',
    '--glass-thick': 'rgb(255 255 255 / 0.82)',
    '--glass-muted-foreground': '#57534e',
    '--elevation-1': '0 1px 2px rgb(0 0 0 / 0.04)',
    '--elevation-4': '0 24px 64px rgb(0 0 0 / 0.22)',
  },
  dark: {
    '--surface': '#141210',
    '--surface-raised': '#1c1917',
    '--primary-soft': 'rgb(255 122 92 / 0.18)',
    '--glass-thin': 'rgb(20 18 16 / 0.55)',
    '--glass-regular': 'rgb(20 18 16 / 0.66)',
    '--glass-thick': 'rgb(20 18 16 / 0.78)',
    '--glass-muted-foreground': '#d6d1ca',
    '--elevation-4': '0 24px 64px rgb(0 0 0 / 0.6)',
  },
} as const;

describe('derived geometry and material for themes stored before them', () => {
  it.each(['light', 'dark'] as const)(
    'Given a custom theme without geometry, When it is applied in %s, Then the previous look is painted',
    (appearance) => {
      const variables = buildThemeMaterialVariables(storedBeforeGeometry('default'), appearance);
      expect(variables).toMatchObject(PREVIOUS_LOOK[appearance]);
      expect(resolveThemeGeometry(storedBeforeGeometry())).toEqual(LEGACY_THEME_GEOMETRY);
    },
  );

  it('Given a custom theme started from a manga theme, Then it inherits that shape', () => {
    const variables = buildThemeMaterialVariables(storedBeforeGeometry('hanko-pop'), 'light');
    expect(variables['--radius-btn']).toBe('0.875rem');
    expect(variables['--edge-width']).toBe('3px');
    expect(variables['--elevation-3']).toBe('4px 4px 0 #121010');
  });

  it('Given a theme with its own geometry, Then its values win over the origin', () => {
    const definition: ThemeDefinition = {
      ...storedBeforeGeometry('hanko-pop'),
      geometry: { ...LEGACY_THEME_GEOMETRY, edgeWidth: '2px', texture: 'grid' },
      light: { ...storedBeforeGeometry().light, material: LEGACY_THEME_MATERIAL.dark },
    };
    const variables = buildThemeMaterialVariables(definition, 'light');
    expect(variables['--edge-width']).toBe('2px');
    expect(variables['--radius-btn']).toBe('9999px');
    expect(variables['--surface']).toBe('#141210');
  });

  it('paints every material variable and never a reader-stage token', () => {
    const variables = buildThemeMaterialVariables(getBuiltInThemeDefinition('neon-yatai'), 'dark');
    expect(Object.keys(variables).sort()).toEqual([...THEME_MATERIAL_VARIABLES].sort());
    expect(THEME_MATERIAL_VARIABLES.filter((key) => key.includes('stage'))).toEqual([]);
  });

  /** The circular OKLCH hue distance in degrees. */
  const hueDelta = (a: string, b: string) => {
    const hue = (value: string) => converter('oklch')(value)?.h ?? 0;
    const delta = Math.abs(hue(a) - hue(b)) % 360;
    return Math.min(delta, 360 - delta);
  };

  it.each(THEME_PRESET_IDS)(
    '%s derives a progress fill that clears its muted track, keeping a passing primary byte for byte and a walked one on its hue',
    (themeId) => {
      const failures = (['light', 'dark'] as const).flatMap((appearance) => {
        const definition = getBuiltInThemeDefinition(themeId);
        const colors = buildThemeCssVariablesForDefinition(definition, appearance);
        const primary = colors['--primary'];
        const fill = buildThemeMaterialVariables(definition, appearance)['--progress-fill'];
        const passing = (contrastRatio(primary, colors['--muted']) ?? 0) >= 3.1;
        const ratio = contrastRatio(fill, colors['--muted']) ?? 0;
        // A passing primary is kept byte for byte; a walked one clears 3.1:1 on its own hue
        // (constant-hue search: chroma gives way at the gamut edge, the hue never does).
        const ok = passing ? fill === primary : ratio >= 3.1 && hueDelta(fill, primary) <= 1;
        return ok ? [] : [`${appearance}: ${primary} -> ${fill} (${ratio.toFixed(2)}:1)`];
      });
      expect(failures).toEqual([]);
    },
  );

  it('walks a gamut-edge yellow at its own hue instead of clipping it toward orange', () => {
    // Mecha Draft light: #ffb21a (hue 76.5) on its pale track. Per-channel clipping gave #ac6400
    // (hue 63.5); the constant-hue search reduces chroma instead.
    const definition = getBuiltInThemeDefinition('mecha-draft');
    const colors = buildThemeCssVariablesForDefinition(definition, 'light');
    const fill = buildThemeMaterialVariables(definition, 'light')['--progress-fill'];
    expect(fill).not.toBe('#ac6400');
    expect(hueDelta(fill, colors['--primary'])).toBeLessThanOrEqual(1);
    expect(contrastRatio(fill, colors['--muted'])).toBeGreaterThanOrEqual(3.1);
  });

  it('keeps a passing primary as the progress fill and walks a pale one, hue kept, for a custom theme', () => {
    const hanko = getBuiltInThemeDefinition('hanko-pop');
    expect(buildThemeMaterialVariables(hanko, 'light')['--progress-fill']).toBe(
      buildThemeCssVariablesForDefinition(hanko, 'light')['--primary'],
    );

    // A custom theme with a pale primary on a pale track: the theme layer still paints a
    // passing fill, so no consumer has to special-case it.
    const pale: ThemeDefinition = {
      ...storedBeforeGeometry(),
      light: {
        ...storedBeforeGeometry().light,
        seeds: { ...storedBeforeGeometry().light.seeds, primary: '#ffd1dc', accent: '#f4f4f5' },
      },
    };
    const fill = buildThemeMaterialVariables(pale, 'light')['--progress-fill'];
    expect(contrastRatio(fill, '#f4f4f5')).toBeGreaterThanOrEqual(3.1);
    expect(fill).not.toBe('#ffd1dc');
    expect(hueDelta(fill, '#ffd1dc')).toBeLessThanOrEqual(1);
  });

  it('formats glass tints as rgb with alpha, whatever the tint notation', () => {
    expect(formatGlassFill('#141210', 0.66)).toBe('rgb(20 18 16 / 0.66)');
    expect(formatGlassFill('oklch(1 0 0)', 0.86)).toBe('rgb(255 255 255 / 0.86)');
  });
});

describe('geometry and material through validation and backup', () => {
  const withGeometry = (): ThemeDefinition => ({
    ...storedBeforeGeometry('sumi-glass'),
    geometry: getBuiltInThemeDefinition('sumi-glass').geometry!,
    light: {
      ...storedBeforeGeometry().light,
      material: getBuiltInThemeDefinition('sumi-glass').light.material!,
    },
  });

  it('Given an old backup theme without geometry, When restored, Then it validates and stays geometry-free', () => {
    const parsed = parseThemeDefinitionShape(storedBeforeGeometry('default'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).not.toHaveProperty('geometry');
    expect(parsed.value.light).not.toHaveProperty('material');
    expect(validateThemeDefinition(parsed.value).ok).toBe(true);
  });

  it('round-trips geometry and material through the shared shape and the app schema', () => {
    const shape = parseThemeDefinitionShape(JSON.parse(JSON.stringify(withGeometry())));
    expect(shape.ok).toBe(true);
    if (!shape.ok) return;
    expect(shape.value.geometry).toEqual(withGeometry().geometry);
    expect(shape.value.light.material).toEqual(withGeometry().light.material);

    const app = validateThemeDefinition(shape.value);
    expect(app.ok).toBe(true);
    if (!app.ok) return;
    const normalized = normalizeThemeDefinition(app.value);
    expect(normalized.geometry).toEqual(withGeometry().geometry);
    // Colours are stored in OKLCH (the established normalization); shape and tiers are kept.
    const stored = buildThemeMaterialVariables(normalized, 'light');
    const original = buildThemeMaterialVariables(withGeometry(), 'light');
    for (const key of [
      '--radius-box',
      '--edge-width',
      '--glass-regular',
      '--elevation-3',
    ] as const) {
      expect(stored[key]).toBe(original[key]);
    }
    expect(stored['--edge']).toMatch(/^oklch\(/);
  });

  it('Given backups with and without geometry, When restored, Then both validate and geometry survives', () => {
    const result = validateBackupDocument({
      schemaVersion: BACKUP_SCHEMA_VERSION,
      metadata: { createdAt: '2026-12-11T00:00:00.000Z', appVersion: '0.0.1' },
      library: [],
      mangaIdentities: [],
      installedExtensions: [],
      readerSettings: getDefaultReaderSettings(),
      providerSettings: { providerSnapshots: [] },
      themeSettings: { themeId: 'custom:old', dark: false },
      themes: [storedBeforeGeometry('default'), { ...withGeometry(), id: 'custom:new' }],
    });
    expect(result.issues).toEqual([]);
    if (!result.ok) return;
    const [old, next] = result.value.themes;
    expect(old).not.toHaveProperty('geometry');
    expect(buildThemeMaterialVariables(old!, 'light')).toMatchObject(PREVIOUS_LOOK.light);
    expect(next?.geometry).toEqual(withGeometry().geometry);
    expect(next?.light.material).toEqual(withGeometry().light.material);
  });

  it.each([
    [
      'a radius function',
      {
        geometry: {
          ...LEGACY_THEME_GEOMETRY,
          radius: { ...LEGACY_THEME_GEOMETRY.radius, box: 'calc(1px)' },
        },
      },
      'geometry.radius.box',
    ],
    [
      'an edge wider than 4px',
      { geometry: { ...LEGACY_THEME_GEOMETRY, edgeWidth: '9px' } },
      'geometry.edgeWidth',
    ],
    [
      'an unknown texture',
      { geometry: { ...LEGACY_THEME_GEOMETRY, texture: 'url' } },
      'geometry.texture',
    ],
  ])('rejects %s', (_label, patch, path) => {
    const result = validateThemeDefinitionShape({ ...storedBeforeGeometry(), ...patch });
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.path)).toContain(path);
    expect(validateThemeDefinition({ ...storedBeforeGeometry(), ...patch }).ok).toBe(false);
  });

  it.each([
    'url(https://example.test/x.png)',
    '0 0 0 var(--x)',
    '0 0 red; color: red',
    '0 0 0 #000 }',
  ])('rejects the shadow %s', (shadow) => {
    const material = {
      ...LEGACY_THEME_MATERIAL.light,
      elevation: [shadow, shadow, shadow, shadow],
    };
    const definition = {
      ...storedBeforeGeometry(),
      light: { ...storedBeforeGeometry().light, material },
    };
    expect(validateThemeDefinitionShape(definition).ok).toBe(false);
    expect(validateThemeDefinition(definition).ok).toBe(false);
  });

  it('rejects glass alpha outside 0 to 1', () => {
    const material = {
      ...LEGACY_THEME_MATERIAL.dark,
      glass: { ...LEGACY_THEME_MATERIAL.dark.glass, regular: 1.4 },
    };
    const definition = {
      ...storedBeforeGeometry(),
      dark: { ...storedBeforeGeometry().dark, material },
    };
    const result = validateThemeDefinitionShape(definition);
    expect(result.issues.map((issue) => issue.path)).toContain('dark.material.glass.regular');
  });
});
