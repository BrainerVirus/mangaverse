// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { activateLocale, i18n } from '@/i18n/runtime';
import { themeCopyName, themePresetDescription, themePresetName } from './theme-preset-copy.js';

afterEach(async () => {
  await activateLocale('en');
});

describe('theme preset copy', () => {
  it('keeps the English defaults for built-in presets and the fallback for unknown ids', () => {
    expect(themePresetName('default', i18n)).toBe('Minimal');
    expect(themePresetName('system', i18n)).toBe('System');
    expect(themePresetDescription('default', i18n)).toBe(
      'Balanced light and dark surfaces for everyday reading.',
    );
    expect(themePresetDescription('system', i18n)).toBe(
      'Follows your device light or dark preference.',
    );
    expect(themeCopyName('Minimal', i18n)).toBe('Minimal copy');
    expect(themePresetName('custom:demo', i18n, 'My Sakura')).toBe('My Sakura');
    expect(themePresetDescription('custom:demo', i18n, 'Custom description.')).toBe(
      'Custom description.',
    );
  });

  it('resolves Spanish preset names, descriptions and the copy suffix from the catalog', async () => {
    await activateLocale('es');
    expect(themePresetName('default', i18n)).toBe('Mínimo');
    expect(themePresetName('minimal-light', i18n)).toBe('Mínimo claro');
    expect(themePresetName('minimal-dark', i18n)).toBe('Mínimo oscuro');
    expect(themePresetName('system', i18n)).toBe('Sistema');
    expect(themePresetName('hanko-pop', i18n)).toBe('Hanko Pop');
    expect(themePresetDescription('default', i18n)).toBe(
      'Superficies claras y oscuras equilibradas para la lectura diaria.',
    );
    expect(themePresetDescription('system', i18n)).toBe(
      'Sigue la preferencia de claro u oscuro de tu dispositivo.',
    );
    expect(themePresetDescription('hanko-pop', i18n)).toBe(
      'Rojo sello y amarillo girasol, bordes de tinta y sombras duras desplazadas.',
    );
    expect(themeCopyName('Mínimo', i18n)).toBe('Mínimo (copia)');
  });
});
