import { describe, expect, it } from 'vitest';
import {
  CUSTOM_THEME_ID_PREFIX,
  THEME_EDGE_WIDTH_PATTERN,
  THEME_RADIUS_PATTERN,
  THEME_SEED_TOKEN_NAMES,
  isCustomThemeId,
  isThemeDefinition,
  isThemeShadow,
  normalizeThemeDefinitionShape,
  normalizeThemeGeometry,
  normalizeThemeMaterial,
  parseThemeDefinitionShape,
  validateThemeDefinitionShape,
  type ThemeDefinition,
  type ThemeMaterial,
} from './theme-definition.js';

function seeds(color = '#112233'): Record<string, string> {
  return Object.fromEntries(THEME_SEED_TOKEN_NAMES.map((name) => [name, color]));
}

function validMaterial(): ThemeMaterial {
  return {
    surface: '#ffffff',
    surfaceRaised: '#f4f4f5',
    primarySoft: 'rgba(24, 24, 27, 0.08)',
    edge: '#71717a',
    glassMutedForeground: '#52525b',
    glass: { tint: '#ffffff', thin: 0.4, regular: 0.6, thick: 0.85 },
    elevation: [
      '0 1px 2px rgba(0, 0, 0, 0.1)',
      '0 4px 12px rgba(0, 0, 0, 0.15)',
      'inset 0 1px 0 #ffffff',
      '0 12px 32px rgba(0, 0, 0, 0.25)',
    ],
  };
}

function validDefinition(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: 'custom:ocean',
    name: 'Ocean',
    basedOn: 'default',
    geometry: {
      radius: { box: '12px', control: '8px', btn: '6px', badge: '9999px', glass: '16px' },
      edgeWidth: '1px',
      texture: 'grid',
    },
    light: {
      seeds: seeds('#fafafa'),
      overrides: { '--accent': '#0ea5e9', '--ring': '#0284c7' },
      material: validMaterial(),
    },
    dark: { seeds: seeds('#09090b') },
  };
}

function issuePaths(input: unknown): readonly string[] {
  const result = validateThemeDefinitionShape(input);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected validation to fail');
  return result.issues.map((issue) => issue.path);
}

describe('isCustomThemeId', () => {
  it.each([
    ['custom:ocean', true],
    ['custom:x', true],
    [`${CUSTOM_THEME_ID_PREFIX}a`, true],
    ['custom:', false],
    ['custom', false],
    ['sakura', false],
    ['xcustom:ocean', false],
    ['Custom:ocean', false],
    ['', false],
  ])('%j -> %s', (value, expected) => {
    expect(isCustomThemeId(value)).toBe(expected);
  });
});

describe('validateThemeDefinitionShape', () => {
  it('accepts a complete definition, geometry, overrides and material included', () => {
    const result = validateThemeDefinitionShape(validDefinition());
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    if (!result.ok) return;
    expect(result.value.id).toBe('custom:ocean');
  });

  it.each([null, undefined, 'theme', 42, true, []])(
    'rejects a non-object document (%j) with one root issue',
    (input) => {
      const result = validateThemeDefinitionShape(input);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toMatchObject({
        code: 'theme.invalid',
        message: 'Theme definition must be an object.',
      });
      expect(result.issues).toEqual([{ path: '', message: 'Theme definition must be an object.' }]);
    },
  );

  it('reports the first issue in the error message and details', () => {
    const result = validateThemeDefinitionShape({ ...validDefinition(), schemaVersion: 2 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toBe('schemaVersion: Expected schemaVersion 1.');
    expect(result.error.details).toEqual({ path: 'schemaVersion' });
  });

  it.each([
    ['missing', (d: Record<string, unknown>) => delete d['schemaVersion'], 'schemaVersion'],
    ['future version', (d: Record<string, unknown>) => (d['schemaVersion'] = 99), 'schemaVersion'],
    ['string version', (d: Record<string, unknown>) => (d['schemaVersion'] = '1'), 'schemaVersion'],
    ['empty id', (d: Record<string, unknown>) => (d['id'] = ''), 'id'],
    ['blank name', (d: Record<string, unknown>) => (d['name'] = '  '), 'name'],
    ['numeric name', (d: Record<string, unknown>) => (d['name'] = 7), 'name'],
    ['empty basedOn', (d: Record<string, unknown>) => (d['basedOn'] = ''), 'basedOn'],
    ['null basedOn', (d: Record<string, unknown>) => (d['basedOn'] = null), 'basedOn'],
    ['numeric basedOn', (d: Record<string, unknown>) => (d['basedOn'] = 3), 'basedOn'],
  ])('rejects %s at its own path', (_label, mutate, path) => {
    const definition = validDefinition();
    mutate(definition);
    expect(issuePaths(definition)).toContain(path);
  });

  it.each(['sakura', 'custom:', 'default', 'CUSTOM:ocean'])(
    'rejects the non-custom id %j only at id',
    (id) => {
      const definition = validDefinition();
      definition['id'] = id;
      expect(issuePaths(definition)).toEqual(['id']);
    },
  );

  it('accumulates independent issues instead of stopping at the first', () => {
    const definition = validDefinition();
    definition['schemaVersion'] = 2;
    definition['id'] = 'sakura';
    definition['name'] = '';
    delete definition['dark'];
    expect(issuePaths(definition)).toEqual(
      expect.arrayContaining(['schemaVersion', 'id', 'name', 'dark']),
    );
  });
});

describe('validateThemeDefinitionShape appearances and seeds', () => {
  it.each(['light', 'dark'] as const)('requires the %s appearance object', (appearance) => {
    for (const bad of [undefined, null, 'dark', 12]) {
      const definition = validDefinition();
      if (bad === undefined) delete definition[appearance];
      else definition[appearance] = bad;
      expect(issuePaths(definition)).toContain(appearance);
    }
  });

  it.each(['light', 'dark'] as const)(
    'requires a seeds object for %s and reports each blank seed',
    (appearance) => {
      const noSeeds = validDefinition();
      (noSeeds[appearance] as Record<string, unknown>)['seeds'] = 'x';
      expect(issuePaths(noSeeds)).toContain(`${appearance}.seeds`);

      for (const name of THEME_SEED_TOKEN_NAMES) {
        const definition = validDefinition();
        (definition[appearance] as { seeds: Record<string, unknown> }).seeds[name] = '   ';
        expect(issuePaths(definition)).toContain(`${appearance}.seeds.${name}`);
      }
    },
  );

  it('rejects a non-string seed value at that seed path', () => {
    const definition = validDefinition();
    const light = definition['light'] as { seeds: Record<string, unknown> };
    light.seeds['accent'] = 123;
    expect(issuePaths(definition)).toContain('light.seeds.accent');
  });
});

describe('validateThemeDefinitionShape overrides', () => {
  it('rejects a non-object overrides value', () => {
    const definition = validDefinition();
    (definition['light'] as Record<string, unknown>)['overrides'] = ['--accent'];
    expect(issuePaths(definition)).toContain('light.overrides');
  });

  it.each([
    [{ '--glass-stage': '#000000' }, 'light.overrides.--glass-stage'],
    [{ accent: '#000000' }, 'light.overrides.accent'],
    [{ '--accent': '' }, 'light.overrides.--accent'],
    [{ '--accent': 42 }, 'light.overrides.--accent'],
  ])('rejects %j at %s', (overrides, path) => {
    const definition = validDefinition();
    (definition['light'] as Record<string, unknown>)['overrides'] = overrides;
    expect(issuePaths(definition)).toContain(path);
  });

  it('keeps collecting after an unknown token', () => {
    const definition = validDefinition();
    (definition['dark'] as Record<string, unknown>)['overrides'] = {
      '--made-up': '#000000',
      '--ring': '',
    };
    expect(issuePaths(definition)).toEqual(
      expect.arrayContaining(['dark.overrides.--made-up', 'dark.overrides.--ring']),
    );
  });
});

describe('validateThemeDefinitionShape geometry', () => {
  function withGeometry(geometry: unknown): Record<string, unknown> {
    const definition = validDefinition();
    definition['geometry'] = geometry;
    return definition;
  }

  it.each(['round', null, 12, []])('rejects a non-object geometry (%j)', (geometry) => {
    expect(issuePaths(withGeometry(geometry))).toContain('geometry');
  });

  it('rejects a non-object radius and then still checks edge and texture', () => {
    const paths = issuePaths(withGeometry({ radius: 'round', edgeWidth: '9px', texture: 'dots' }));
    expect(paths).toEqual(
      expect.arrayContaining(['geometry.radius', 'geometry.edgeWidth', 'geometry.texture']),
    );
  });

  it.each(['', '1em', 'calc(1px)', 'var(--r)', '-1px', '1.5vh', 'px', 12, null])(
    'rejects the radius length %j for every role',
    (length) => {
      const paths = issuePaths(
        withGeometry({
          radius: { box: length, control: length, btn: length, badge: length, glass: length },
          edgeWidth: '1px',
          texture: 'tone',
        }),
      );
      expect(paths).toEqual(
        expect.arrayContaining([
          'geometry.radius.box',
          'geometry.radius.control',
          'geometry.radius.btn',
          'geometry.radius.badge',
          'geometry.radius.glass',
        ]),
      );
    },
  );

  it.each(['0', '0px', '0.5rem', '12px', '1.5rem', '9999px', '1000.25px'])(
    'accepts the radius length %s',
    (length) => {
      const result = validateThemeDefinitionShape(
        withGeometry({
          radius: { box: length, control: '1px', btn: '1px', badge: length, glass: '1px' },
          edgeWidth: '4px',
          texture: 'none',
        }),
      );
      expect(result.ok).toBe(true);
    },
  );

  it.each(['0px', '0.4px', '4.5px', '5px', '1rem', '', 1, null])(
    'rejects the edge width %j',
    (edgeWidth) => {
      const paths = issuePaths(
        withGeometry({
          radius: { box: '1px', control: '1px', btn: '1px', badge: '1px', glass: '1px' },
          edgeWidth,
          texture: 'burst',
        }),
      );
      expect(paths).toContain('geometry.edgeWidth');
    },
  );

  it.each(['0.5px', '0.9px', '0.99px', '1px', '2.5px', '3px', '4px'])(
    'accepts the edge width %s',
    (edgeWidth) => {
      const result = validateThemeDefinitionShape(
        withGeometry({
          radius: { box: '1px', control: '1px', btn: '1px', badge: '1px', glass: '1px' },
          edgeWidth,
          texture: 'scanline',
        }),
      );
      expect(result.ok).toBe(true);
    },
  );

  it.each(['dots', '', 'NONE', 0, null])('rejects the texture %j', (texture) => {
    expect(
      issuePaths(
        withGeometry({
          radius: { box: '1px', control: '1px', btn: '1px', badge: '1px', glass: '1px' },
          edgeWidth: '1px',
          texture,
        }),
      ),
    ).toContain('geometry.texture');
  });

  it.each(['none', 'tone', 'burst', 'hatch', 'sparkle', 'scanline', 'grid'])(
    'accepts the texture %s',
    (texture) => {
      expect(
        validateThemeDefinitionShape(
          withGeometry({
            radius: { box: '1px', control: '1px', btn: '1px', badge: '1px', glass: '1px' },
            edgeWidth: '1px',
            texture,
          }),
        ).ok,
      ).toBe(true);
    },
  );
});

describe('validateThemeDefinitionShape material', () => {
  function withMaterial(material: unknown, appearance: 'light' | 'dark' = 'light') {
    const definition = validDefinition();
    (definition[appearance] as Record<string, unknown>)['material'] = material;
    return definition;
  }

  it('rejects a non-object material at the appearance path', () => {
    expect(issuePaths(withMaterial('flat'))).toContain('light.material');
    expect(issuePaths(withMaterial(null, 'dark'))).toContain('dark.material');
  });

  it.each(['surface', 'surfaceRaised', 'primarySoft', 'edge', 'glassMutedForeground'] as const)(
    'rejects a blank %s colour',
    (key) => {
      const material = validMaterial() as unknown as Record<string, unknown>;
      material[key] = ' ';
      expect(issuePaths(withMaterial(material))).toContain(`light.material.${key}`);
    },
  );

  it('rejects a non-object glass block without inventing tier issues', () => {
    const material = validMaterial() as unknown as Record<string, unknown>;
    material['glass'] = 'tinted';
    const paths = issuePaths(withMaterial(material));
    expect(paths).toContain('light.material.glass');
    expect(paths.some((path) => path.startsWith('light.material.glass.'))).toBe(false);
  });

  it('rejects a blank glass tint', () => {
    const material = validMaterial();
    const broken = { ...material, glass: { ...material.glass, tint: '' } };
    expect(issuePaths(withMaterial(broken))).toContain('light.material.glass.tint');
  });

  it.each([-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY, '0.5', null])(
    'rejects the glass alpha %j for every tier',
    (alpha) => {
      const material = validMaterial();
      const broken = {
        ...material,
        glass: { tint: '#fff', thin: alpha, regular: alpha, thick: alpha },
      };
      expect(issuePaths(withMaterial(broken))).toEqual(
        expect.arrayContaining([
          'light.material.glass.thin',
          'light.material.glass.regular',
          'light.material.glass.thick',
        ]),
      );
    },
  );

  it.each([0, 1, 0.5, 1])('accepts the glass alpha %s', (alpha) => {
    const material = validMaterial();
    const okMaterial = {
      ...material,
      glass: { tint: '#fff', thin: alpha, regular: alpha, thick: alpha },
    };
    expect(validateThemeDefinitionShape(withMaterial(okMaterial)).ok).toBe(true);
  });

  it.each(['none', [], ['0 1px 2px #000'], ['a', 'b', 'c', 'd', 'e'], 4])(
    'rejects the elevation scale %j',
    (elevation) => {
      const material = validMaterial() as unknown as Record<string, unknown>;
      material['elevation'] = elevation;
      expect(issuePaths(withMaterial(material))).toContain('light.material.elevation');
    },
  );

  it('reports each invalid elevation entry by index', () => {
    const material = validMaterial();
    const broken = {
      ...material,
      elevation: ['0 1px 2px #000', 'url(evil)', 'var(--shadow)', ''] as unknown as [
        string,
        string,
        string,
        string,
      ],
    };
    expect(issuePaths(withMaterial(broken))).toEqual(
      expect.arrayContaining([
        'light.material.elevation.1',
        'light.material.elevation.2',
        'light.material.elevation.3',
      ]),
    );
  });
});

describe('isThemeShadow', () => {
  it.each([
    '0 1px 2px rgba(0, 0, 0, 0.1)',
    'inset 0 1px 0 #ffffff',
    '0 0 0 2px hsl(220 90% 56%)',
    '-4px -2px 8px #000',
    '0 1px 2px 3px 4px',
  ])('accepts %j', (value) => {
    expect(isThemeShadow(value)).toBe(true);
  });

  it.each([
    '',
    '   ',
    '0 1px 2px #000; background: red',
    '0 1px 2px {color:red}',
    'url(https://evil.example/x)',
    '0 0 var(--shadow)',
    'env(safe-area-inset-top)',
    'attr(data-x)',
    'image(url(x))',
    'expression(alert(1))',
    '0 1px "quoted"',
    'x'.repeat(241),
    0,
    null,
    {},
    ['0 1px 2px #000'],
  ])('rejects %j', (value) => {
    expect(isThemeShadow(value)).toBe(false);
  });

  it('accepts a shadow at exactly the length cap', () => {
    expect(isThemeShadow('0'.repeat(240))).toBe(true);
  });
});

describe('theme length patterns', () => {
  it.each([
    ['0', true],
    ['12px', true],
    ['1.5rem', true],
    ['9999px', true],
    ['10000px', false],
    ['1em', false],
    ['0.5', false],
    ['-1px', false],
    ['calc(1px)', false],
  ])('radius pattern: %s -> %s', (value, expected) => {
    expect(THEME_RADIUS_PATTERN.test(value)).toBe(expected);
  });

  it.each([
    ['0.5px', true],
    ['0.55px', true],
    ['3.25px', true],
    ['4px', true],
    ['0.45px', false],
    ['4.0px', false],
    ['10px', false],
    ['1rem', false],
  ])('edge width pattern: %s -> %s', (value, expected) => {
    expect(THEME_EDGE_WIDTH_PATTERN.test(value)).toBe(expected);
  });
});

describe('theme normalization', () => {
  it('drops unknown keys at every level while keeping the known shape', () => {
    const definition = validDefinition();
    definition['injected'] = 'url(evil)';
    definition['geometry'] = {
      ...(definition['geometry'] as Record<string, unknown>),
      radius: {
        box: '12px',
        control: '8px',
        btn: '6px',
        badge: '9999px',
        glass: '16px',
        extra: '1px',
      },
      extra: true,
    };
    const light = definition['light'] as Record<string, unknown>;
    light['extra'] = 1;
    (light['seeds'] as Record<string, unknown>)['extraSeed'] = '#000';
    (light['material'] as Record<string, unknown>)['extra'] = 1;
    (light['material'] as { glass: Record<string, unknown> }).glass['extra'] = 1;

    const result = parseThemeDefinitionShape(definition);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).not.toHaveProperty('injected');
    expect(result.value.geometry).toEqual({
      radius: { box: '12px', control: '8px', btn: '6px', badge: '9999px', glass: '16px' },
      edgeWidth: '1px',
      texture: 'grid',
    });
    expect(result.value.light).not.toHaveProperty('extra');
    expect(result.value.light.seeds).not.toHaveProperty('extraSeed');
    expect(result.value.light.material).not.toHaveProperty('extra');
    expect(result.value.light.material?.glass).not.toHaveProperty('extra');
    expect(Object.keys(result.value.light.seeds).sort()).toEqual(
      [...THEME_SEED_TOKEN_NAMES].sort(),
    );
  });

  it('omits optional sections entirely when they were absent', () => {
    const definition = validDefinition();
    delete definition['basedOn'];
    delete definition['geometry'];
    const light = definition['light'] as Record<string, unknown>;
    delete light['overrides'];
    delete light['material'];

    const normalized = normalizeThemeDefinitionShape(definition as unknown as ThemeDefinition);
    expect(normalized).not.toHaveProperty('basedOn');
    expect(normalized).not.toHaveProperty('geometry');
    expect(normalized.light).not.toHaveProperty('overrides');
    expect(normalized.light).not.toHaveProperty('material');
    expect(normalized.dark).not.toHaveProperty('overrides');
  });

  it('normalizeThemeGeometry keeps only the five radius roles', () => {
    const geometry = {
      radius: { box: '1px', control: '2px', btn: '3px', badge: '4px', glass: '5px', x: '9px' },
      edgeWidth: '2px',
      texture: 'hatch',
      extra: 'drop',
    } as unknown as NonNullable<ThemeDefinition['geometry']>;
    expect(normalizeThemeGeometry(geometry)).toEqual({
      radius: { box: '1px', control: '2px', btn: '3px', badge: '4px', glass: '5px' },
      edgeWidth: '2px',
      texture: 'hatch',
    });
  });

  it('normalizeThemeMaterial copies every tier and elevation step in order', () => {
    const material = {
      ...validMaterial(),
      glass: { tint: '#abc', thin: 0.1, regular: 0.2, thick: 0.3, extra: 9 },
      elevation: ['a', 'b', 'c', 'd', 'e'],
      extra: 1,
    } as unknown as ThemeMaterial;
    const normalized = normalizeThemeMaterial(material);
    expect(normalized.glass).toEqual({ tint: '#abc', thin: 0.1, regular: 0.2, thick: 0.3 });
    expect(normalized.elevation).toEqual(['a', 'b', 'c', 'd']);
    expect(normalized).not.toHaveProperty('extra');
  });

  it('parseThemeDefinitionShape returns the validator error for invalid input', () => {
    const result = parseThemeDefinitionShape({ ...validDefinition(), id: 'sakura' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('theme.invalid');
    expect(result.error.message).toContain('id:');
  });

  it('isThemeDefinition agrees with the validator', () => {
    expect(isThemeDefinition(validDefinition())).toBe(true);
    expect(isThemeDefinition({ ...validDefinition(), name: '' })).toBe(false);
    expect(isThemeDefinition(null)).toBe(false);
  });
});
