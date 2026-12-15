// @vitest-environment node
import { createAppError } from '@app/shared';
import { describe, expect, it } from 'vitest';
import { THEME_OVERRIDE_TOKENS, type ThemeDefinition } from '@app/shared';

import { presetToThemeDefinition } from '../../built-in-themes.js';
import { buildThemeCssVariablesForDefinition } from '../../derive.js';
import { getThemePreset } from '../../presets.js';
import { validateThemeDefinition } from '../../theme-definition.js';
import {
  exportThemeCss,
  exportThemeJson,
  FIXED_THEME_TOKENS,
  findOutOfGamutThemeColors,
  getThemeTokenValue,
  importThemeJson,
  setThemeOverride,
  THEME_TOKEN_GROUPS,
  toHexColor,
  themeExportErrorMessage,
  validateThemeJsonText,
} from '../theme-advanced.js';

function customDefinition(): ThemeDefinition {
  return {
    ...presetToThemeDefinition(getThemePreset('default')),
    id: 'custom:demo',
    name: 'Custom Demo',
    basedOn: 'default',
  };
}

function diagnosticsFor(text: string) {
  const result = validateThemeJsonText(text);
  expect(result.ok).toBe(false);
  return result.diagnostics;
}

describe('themeExportErrorMessage', () => {
  it('Given a thrown internal error, Then the fallback copy shows without its detail', () => {
    expect(
      themeExportErrorMessage(new Error('Cannot export an invalid theme: secret detail')),
    ).toBe('Cannot export an invalid theme');
  });

  it('Given a user-facing error, Then its own message shows', () => {
    const error = createAppError({
      code: 'theme.invalid',
      message: 'Fix the accent color before exporting.',
    });
    expect(themeExportErrorMessage(error)).toBe('Fix the accent color before exporting.');
  });
});

describe('advanced token groups', () => {
  it('Given the allow-list, Then every token appears once across the five groups', () => {
    expect(THEME_TOKEN_GROUPS.map((group) => group.label)).toEqual([
      'Surfaces',
      'Text',
      'Borders',
      'Status',
      'Reader',
    ]);
    const tokens = THEME_TOKEN_GROUPS.flatMap((group) => group.tokens);
    expect(tokens).toHaveLength(THEME_OVERRIDE_TOKENS.length);
    expect(new Set(tokens)).toEqual(new Set(THEME_OVERRIDE_TOKENS));
  });

  it('Given glass and radius tokens, Then none is in the override allow-list', () => {
    expect(FIXED_THEME_TOKENS.length).toBeGreaterThan(0);
    for (const token of FIXED_THEME_TOKENS) {
      expect(token).toMatch(/^--(glass|radius)-/);
      expect(THEME_OVERRIDE_TOKENS).not.toContain(token);
    }
  });

  it('Given an allow-listed token, When overridden, Then the draft updates without mutation', () => {
    const definition = customDefinition();
    const next = setThemeOverride(definition, 'light', '--ring', 'oklch(0.62 0.18 70)');

    expect(next.light.overrides?.['--ring']).toBe('oklch(0.62 0.18 70)');
    expect(definition.light.overrides?.['--ring']).not.toBe('oklch(0.62 0.18 70)');
    expect(getThemeTokenValue(next, 'light', '--ring')).toBe('oklch(0.62 0.18 70)');
    expect(getThemeTokenValue(next, 'dark', '--ring')).not.toBe('oklch(0.62 0.18 70)');
  });

  it('Given an override, When cleared, Then the derived color returns', () => {
    const definition = customDefinition();
    const otherOverrides = { ...definition.dark.overrides };
    delete otherOverrides['--ring'];
    const next = setThemeOverride(
      setThemeOverride(definition, 'dark', '--ring', '#123456'),
      'dark',
      '--ring',
      '   ',
    );

    expect(next.dark.overrides).toEqual(otherOverrides);
    expect(getThemeTokenValue(next, 'dark', '--ring')).toBe(
      buildThemeCssVariablesForDefinition(
        { ...definition, dark: { seeds: definition.dark.seeds } },
        'dark',
      )['--ring'],
    );
  });

  it('Given a token outside the allow-list, Then the update is rejected with its name', () => {
    expect(() => setThemeOverride(customDefinition(), 'light', '--glass-stage', '#fff')).toThrow(
      'Unknown theme override token "--glass-stage".',
    );
  });
});

describe('gamut warnings', () => {
  it('Given a Display P3 seed, Then the warning keeps the authored draft valid', () => {
    const definition = customDefinition();
    const p3: ThemeDefinition = {
      ...definition,
      light: {
        ...definition.light,
        seeds: { ...definition.light.seeds, background: 'color(display-p3 1 0 0)' },
      },
    };

    const entries = findOutOfGamutThemeColors(p3);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.path).toBe('light.seeds.background');
    expect(entries[0]?.value).toBe('color(display-p3 1 0 0)');
    expect(entries[0]?.srgbFallback).toMatch(/^oklch\(/);
    // The warning never blocks the draft: the authored value is still a valid theme.
    expect(validateThemeDefinition(p3).ok).toBe(true);
  });

  it('Given an out-of-sRGB override, Then the entry names the exact override path', () => {
    const next = setThemeOverride(
      customDefinition(),
      'dark',
      '--success',
      'color(display-p3 0 1 0)',
    );
    expect(findOutOfGamutThemeColors(next).map((entry) => entry.path)).toEqual([
      'dark.overrides.--success',
    ]);
  });

  it('Given in-sRGB colors, Then no warning is reported', () => {
    expect(findOutOfGamutThemeColors(customDefinition())).toEqual([]);
  });

  it('Given a color and its sRGB fallback, Then each maps to a hex preview', () => {
    expect(toHexColor('color(display-p3 1 0 0)')).toBe('#ff0000');
    expect(toHexColor('not-a-color')).toBeUndefined();
  });
});

describe('theme JSON diagnostics', () => {
  it('Given broken JSON, Then the syntax error is reported at line and column', () => {
    const diagnostics = diagnosticsFor('{\n  "schemaVersion": 1,\n  "name": "x",\n  "id":\n}');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.line).toBe(5);
    expect(diagnostics[0]?.column).toBe(1);
    expect(diagnostics[0]?.message).toContain('JSON syntax error at line 5, column 1');
    expect(diagnostics[0]?.message).toContain('Accepted: a JSON object');
  });

  it('Given an invalid override color, Then the diagnostic marks the exact value', () => {
    const definition = customDefinition();
    const text = exportThemeJson({
      ...definition,
      light: { ...definition.light, overrides: { '--ring': 'nope' } },
    });

    const [diagnostic] = diagnosticsFor(text);
    expect(diagnostic?.path).toBe('light.overrides.--ring');
    expect(text.slice(diagnostic?.from, diagnostic?.to)).toBe('"nope"');
    expect(diagnostic?.message).toContain('light.overrides.--ring: Must be a CSS Color 4 value');
    expect(diagnostic?.message).toContain('Accepted: any CSS Color 4 value');
  });

  it('Given an unknown override token, Then the diagnostic marks the key and explains the allow-list', () => {
    const text = exportThemeJson(customDefinition()).replace(
      '"overrides": {',
      '"overrides": {\n      "--glass-stage": "#fff",',
    );

    const [diagnostic] = diagnosticsFor(text);
    expect(diagnostic?.path).toBe('light.overrides.--glass-stage');
    expect(text.slice(diagnostic?.from, diagnostic?.to)).toBe('"--glass-stage"');
    expect(diagnostic?.message).toContain('Unrecognized key: --glass-stage');
    expect(diagnostic?.message).toContain(
      'glass tier, sheen, inner shadow and radius tokens are read-only',
    );
  });

  it('Given an unknown top-level or seed key, Then its exact path is reported', () => {
    const withTopLevel = diagnosticsFor(
      exportThemeJson(customDefinition()).replace('{\n', '{\n  "extra": true,\n'),
    );
    expect(withTopLevel.map((diagnostic) => diagnostic.path)).toContain('extra');

    const withSeed = diagnosticsFor(
      exportThemeJson(customDefinition()).replace(
        '"seeds": {',
        '"seeds": {\n      "extraSeed": "#fff",',
      ),
    );
    expect(withSeed.map((diagnostic) => diagnostic.path)).toContain('light.seeds.extraSeed');
    expect(withSeed[0]?.message).toContain('Accepted: the ten seed names');
  });

  it('Given an own __proto__ override key, Then import rejects it instead of dropping it', () => {
    const text = exportThemeJson(customDefinition()).replace(
      '"overrides": {',
      '"overrides": {\n      "__proto__": "#fff",',
    );

    const [diagnostic] = diagnosticsFor(text);
    expect(diagnostic?.path).toBe('light.overrides.__proto__');
    expect(text.slice(diagnostic?.from, diagnostic?.to)).toBe('"__proto__"');
    expect(diagnostic?.message).toContain('Unrecognized key: __proto__');
    expect(importThemeJson(text).ok).toBe(false);
  });

  it('Given constructor or an unknown override key, Then the exact path is rejected', () => {
    const base = exportThemeJson(customDefinition());
    for (const key of ['constructor', '--not-a-token']) {
      const text = base.replace('"overrides": {', `"overrides": {\n      "${key}": "#fff",`);
      const paths = diagnosticsFor(text).map((diagnostic) => diagnostic.path);
      expect(paths).toContain(`light.overrides.${key}`);
    }
  });
});

describe('JSON import and export', () => {
  it('Given an exported theme, Then importing it round-trips', () => {
    const definition = customDefinition();
    const result = validateThemeJsonText(exportThemeJson(definition));
    expect(result).toMatchObject({ ok: true, value: definition });
  });

  it('Given a built-in id, Then the import is rejected with the id path', () => {
    const text = exportThemeJson(customDefinition()).replace(
      '"id": "custom:demo"',
      '"id": "default"',
    );
    const [diagnostic] = diagnosticsFor(text);
    expect(diagnostic?.path).toBe('id');
    expect(diagnostic?.message).toContain('Built-in theme id "default" cannot be imported');
  });

  it('Given a non-custom id, Then the import is rejected with the id path', () => {
    const text = exportThemeJson(customDefinition()).replace(
      '"id": "custom:demo"',
      '"id": "my-theme"',
    );
    const [diagnostic] = diagnosticsFor(text);
    expect(diagnostic?.path).toBe('id');
    expect(diagnostic?.message).toContain('must use a custom:<id> id');
  });

  it('Given a valid theme, Then CSS export emits only resolved variables', () => {
    const definition = customDefinition();
    const css = exportThemeCss(definition);
    const declarations = css.split('\n').filter((line) => line.startsWith('  --'));

    expect(css).toContain(':root {');
    expect(css).toContain('.dark {');
    expect(declarations).toHaveLength(THEME_OVERRIDE_TOKENS.length * 2);
    for (const declaration of declarations) {
      expect(declaration).toMatch(/^ {2}--[\w-]+: .+;$/);
    }
    expect(css).not.toContain('schemaVersion');
    expect(css).not.toContain('seeds');
    expect(css).toContain(
      `  --background: ${buildThemeCssVariablesForDefinition(definition, 'light')['--background']};`,
    );
  });

  it('Given a JSON array at the root, Then the diagnostic falls back to the start of the text', () => {
    const diagnostics = diagnosticsFor('[1, 2]');

    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics[0]).toMatchObject({ path: '', line: 1, column: 1, from: 0, to: 0 });
  });

  it('Given unknown geometry and material keys, Then each path names its accepted key list', () => {
    const parsed = JSON.parse(exportThemeJson(customDefinition())) as Record<string, unknown>;
    parsed['geometry'] = { bogus: 1 };
    const light = parsed['light'] as Record<string, unknown>;
    light['material'] = { bogus: '#ffffff' };
    light['bogusAppearanceKey'] = true;
    const dark = parsed['dark'] as Record<string, unknown>;
    dark['bogusAppearanceKey'] = true;
    const text = JSON.stringify(parsed, null, 2);

    const diagnostics = diagnosticsFor(text);
    const byPath = new Map(diagnostics.map((diagnostic) => [diagnostic.path, diagnostic]));

    expect(byPath.get('geometry.bogus')?.message).toContain(
      'Accepted keys: radius, edgeWidth, texture.',
    );
    expect(byPath.get('light.material.bogus')?.message).toContain(
      'Accepted keys: surface, surfaceRaised, primarySoft, edge, glassMutedForeground, glass, elevation.',
    );
    expect(byPath.get('light.bogusAppearanceKey')?.message).toContain(
      'Accepted keys: seeds, overrides, material.',
    );
    expect(byPath.get('dark.bogusAppearanceKey')?.message).toContain(
      'Accepted keys: seeds, overrides, material.',
    );
    // Unknown-key diagnostics underline the offending key token itself.
    const geometry = byPath.get('geometry.bogus')!;
    expect(text.slice(geometry.from, geometry.to)).toBe('"bogus"');
  });

  it('Given a deleted seed, Then the diagnostic climbs to the seeds object span', () => {
    const parsed = JSON.parse(exportThemeJson(customDefinition())) as {
      light: { seeds: Record<string, string> };
    };
    const [missingSeed] = Object.keys(parsed.light.seeds);
    delete parsed.light.seeds[missingSeed!];
    const text = JSON.stringify(parsed, null, 2);

    const diagnostics = diagnosticsFor(text);
    const diagnostic = diagnostics.find((entry) => entry.path === `light.seeds.${missingSeed}`);

    expect(diagnostic).toBeDefined();
    // The missing key has no span of its own: the parent object is marked instead.
    expect(text.slice(diagnostic!.from, diagnostic!.to)).toMatch(/^\{/);
  });

  it('Given non-object seeds and appearance, Then the hint asks for an object of color values', () => {
    const parsed = JSON.parse(exportThemeJson(customDefinition())) as Record<string, unknown>;
    parsed['light'] = { ...(parsed['light'] as Record<string, unknown>), seeds: '#ffffff' };
    parsed['dark'] = 'nope';
    const text = JSON.stringify(parsed, null, 2);

    const diagnostics = diagnosticsFor(text);
    const byPath = new Map(diagnostics.map((diagnostic) => [diagnostic.path, diagnostic]));

    expect(byPath.get('light.seeds')?.message).toContain('Accepted: an object of color values.');
    expect(byPath.get('dark')?.message).toContain('Accepted: an object of color values.');
  });

  it('Given an invalid seed color, Then the CSS Color 4 hint is attached', () => {
    const parsed = JSON.parse(exportThemeJson(customDefinition())) as {
      light: { seeds: Record<string, string> };
    };
    const [seed] = Object.keys(parsed.light.seeds);
    parsed.light.seeds[seed!] = 'nope';
    const text = JSON.stringify(parsed, null, 2);

    const diagnostics = diagnosticsFor(text);
    const diagnostic = diagnostics.find((entry) => entry.path === `light.seeds.${seed}`);

    expect(diagnostic?.message).toContain('CSS Color 4');
    expect(diagnostic?.message).toContain('Accepted: any CSS Color 4 value');
    expect(text.slice(diagnostic!.from, diagnostic!.to)).toBe('"nope"');
  });

  it('Given a wrong schemaVersion and an empty name, Then each hint names what is accepted', () => {
    const parsed = JSON.parse(exportThemeJson(customDefinition())) as Record<string, unknown>;
    parsed['schemaVersion'] = 2;
    parsed['name'] = '';
    const text = JSON.stringify(parsed, null, 2);

    const diagnostics = diagnosticsFor(text);
    const byPath = new Map(diagnostics.map((diagnostic) => [diagnostic.path, diagnostic]));

    expect(byPath.get('schemaVersion')?.message).toContain('Accepted: 1.');
    expect(byPath.get('name')?.message).toContain('Accepted: a non-empty theme name.');
  });

  it('Given a numeric id, Then only the schema diagnostic appears (no custom-id import rule)', () => {
    const parsed = JSON.parse(exportThemeJson(customDefinition())) as Record<string, unknown>;
    parsed['id'] = 42;
    const text = JSON.stringify(parsed, null, 2);

    const diagnostics = diagnosticsFor(text);

    expect(diagnostics.map((diagnostic) => diagnostic.path)).toContain('id');
    expect(
      diagnostics.some((diagnostic) => diagnostic.message.includes('cannot be imported')),
    ).toBe(false);
    expect(diagnostics.some((diagnostic) => diagnostic.message.includes('custom:<id>'))).toBe(true);
  });

  it('Given a wrongly typed basedOn, Then no accepted-keys hint is invented', () => {
    const parsed = JSON.parse(exportThemeJson(customDefinition())) as Record<string, unknown>;
    parsed['basedOn'] = 42;
    const text = JSON.stringify(parsed, null, 2);

    const diagnostics = diagnosticsFor(text);
    const diagnostic = diagnostics.find((entry) => entry.path === 'basedOn');

    expect(diagnostic).toBeDefined();
    expect(diagnostic?.message).toContain('basedOn: ');
    expect(diagnostic?.message).not.toContain('Accepted:');
  });

  it('Given an invalid definition, Then CSS export refuses instead of injecting CSS', () => {
    const definition = customDefinition();
    const invalid = {
      ...definition,
      light: { ...definition.light, overrides: { '--ring': 'red; } body { display: none' } },
    } as ThemeDefinition;
    expect(() => exportThemeCss(invalid)).toThrow('Cannot export an invalid theme');
  });
});

describe('advanced theme fallback branches', () => {
  it('clears the last override without leaving an empty overrides object', async () => {
    const { setThemeOverride } = await import('../theme-advanced.js');
    const preset = (await import('../../built-in-themes.js')).presetToThemeDefinition(
      (await import('../../presets.js')).getThemePreset('default'),
    );
    const base = {
      ...preset,
      id: 'custom-clear',
      name: 'Clear',
      dark: { seeds: preset.dark.seeds },
    };
    const withOverride = setThemeOverride(base, 'dark', '--background', '#123456');
    const cleared = setThemeOverride(withOverride, 'dark', '--background', '  ');
    expect(cleared.dark.overrides).toBeUndefined();
    expect(cleared.dark.seeds).toEqual(base.dark.seeds);
  });

  it('reports out-of-gamut dark overrides and non-object geometry/material/overrides hints', async () => {
    const { findOutOfGamutThemeColors, validateThemeJsonText, themeExportErrorMessage } =
      await import('../theme-advanced.js');
    const { presetToThemeDefinition } = await import('../../built-in-themes.js');
    const { getThemePreset } = await import('../../presets.js');
    const base = {
      ...presetToThemeDefinition(getThemePreset('default')),
      id: 'custom-gamut-dark',
      name: 'Dark gamut',
      dark: {
        ...presetToThemeDefinition(getThemePreset('default')).dark,
        overrides: { '--primary': 'oklch(0.7 0.4 150)' },
      },
    };
    expect(findOutOfGamutThemeColors(base).some((entry) => entry.path.startsWith('dark.'))).toBe(
      true,
    );

    const exported = JSON.parse(
      (await import('../theme-advanced.js')).exportThemeJson(base),
    ) as Record<string, unknown>;
    exported['geometry'] = 'bad';
    exported['material'] = null;
    exported['light'] = { ...(exported['light'] as object), material: 'bad', overrides: null };
    const result = validateThemeJsonText(JSON.stringify(exported));
    expect(result.ok).toBe(false);

    expect(themeExportErrorMessage({ code: 42, message: 'nope' })).toBe(
      'Cannot export an invalid theme',
    );
  });
});
