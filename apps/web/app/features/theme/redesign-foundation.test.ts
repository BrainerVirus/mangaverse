/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateThemeSettings } from './validate-theme-settings.js';
import { resolveEffectiveDark, resolveThemePet } from './resolve-theme.js';
import { applyThemeToRoot, clearAppliedTheme } from './apply-theme.js';
import {
  MANGA_THEME_IDS,
  resolveThemeCoverGlow,
  resolveThemeDisplayFont,
  resolveThemePresetPet,
} from './presets.js';
import { loadDisplayFont } from '@app/design-system';

afterEach(() => {
  clearAppliedTheme(document.documentElement);
});

describe('theme settings model extensions', () => {
  it('accepts optional appearance and pet while keeping old settings unchanged', () => {
    expect(validateThemeSettings({ themeId: 'hanko-pop', dark: false })).toEqual({
      ok: true,
      value: { themeId: 'hanko-pop', dark: false },
    });
    expect(
      validateThemeSettings({
        themeId: 'neon-yatai',
        dark: true,
        appearance: 'system',
        pet: 'kon',
      }),
    ).toEqual({
      ok: true,
      value: { themeId: 'neon-yatai', dark: true, appearance: 'system', pet: 'kon' },
    });
  });

  it('normalizes invalid optional fields independently without dropping the valid one', () => {
    const badPet = validateThemeSettings({ themeId: 'gekiga', dark: false, pet: 'mystery' });
    expect(badPet.ok && badPet.value.pet).toBe('auto');
    // An invalid appearance is dropped, but a valid pet survives (and vice versa).
    expect(
      validateThemeSettings({
        themeId: 'gekiga',
        dark: false,
        appearance: 'sepia',
        pet: 'momo',
      }),
    ).toEqual({ ok: true, value: { themeId: 'gekiga', dark: false, pet: 'momo' } });
    expect(
      validateThemeSettings({
        themeId: 'gekiga',
        dark: false,
        appearance: 'system',
        pet: 'mystery',
      }),
    ).toEqual({
      ok: true,
      value: { themeId: 'gekiga', dark: false, appearance: 'system', pet: 'auto' },
    });
  });

  it('accepts the status style and animation, drops unknown values and keeps old settings unchanged', () => {
    expect(
      validateThemeSettings({
        themeId: 'gekiga',
        dark: false,
        statusStyle: 'hanko-kun',
        statusAnimation: 'panel-slide',
      }),
    ).toEqual({
      ok: true,
      value: {
        themeId: 'gekiga',
        dark: false,
        statusStyle: 'hanko-kun',
        statusAnimation: 'panel-slide',
      },
    });
    expect(
      validateThemeSettings({
        themeId: 'gekiga',
        dark: false,
        statusStyle: 'retro',
        statusAnimation: 'panel-slide',
      }),
    ).toEqual({
      ok: true,
      value: { themeId: 'gekiga', dark: false, statusAnimation: 'panel-slide' },
    });
    expect(validateThemeSettings({ themeId: 'gekiga', dark: false })).toEqual({
      ok: true,
      value: { themeId: 'gekiga', dark: false },
    });
  });

  it('applyThemeToRoot writes the status style and animation (defaults when unset) and clear removes them', () => {
    const root = document.documentElement;
    applyThemeToRoot(root, { themeId: 'hanko-pop', dark: false });
    expect(root.dataset.statusStyle).toBe('theme-pets');
    expect(root.dataset.statusAnimation).toBe('peek-blink');

    applyThemeToRoot(root, {
      themeId: 'hanko-pop',
      dark: false,
      statusStyle: 'broken-koma',
      statusAnimation: 'stamp-impact',
    });
    expect(root.dataset.statusStyle).toBe('broken-koma');
    expect(root.dataset.statusAnimation).toBe('stamp-impact');

    clearAppliedTheme(root);
    expect(root.dataset.statusStyle).toBeUndefined();
    expect(root.dataset.statusAnimation).toBeUndefined();
  });

  it('resolveEffectiveDark honours appearance system and resolves the pet override', () => {
    const matchMedia = vi.fn<(query: string) => { matches: boolean }>().mockReturnValue({
      matches: true,
    });
    vi.stubGlobal('matchMedia', matchMedia);
    expect(resolveEffectiveDark({ themeId: 'hanko-pop', dark: false, appearance: 'system' })).toBe(
      true,
    );
    expect(resolveEffectiveDark({ themeId: 'neon-yatai', dark: true, appearance: 'light' })).toBe(
      false,
    );
    vi.unstubAllGlobals();

    expect(resolveThemePet({ themeId: 'neon-yatai', dark: false })).toBe('kon');
    expect(resolveThemePet({ themeId: 'custom:abc', dark: false })).toBe('sumi');
    expect(resolveThemePet({ themeId: 'hanko-pop', dark: false, pet: 'momo' })).toBe('momo');
    expect(resolveThemePet({ themeId: 'hanko-pop', dark: false, pet: 'auto' })).toBe('pon');
  });
});

describe('theme tokens per theme', () => {
  it('maps each of the 7 themes to its display font, pet and cover glow', () => {
    expect(MANGA_THEME_IDS.map((id) => resolveThemeDisplayFont(id).id)).toEqual([
      'dela-gothic-one',
      'shippori-mincho',
      'cormorant-garamond',
      'anton',
      'zen-maru-gothic',
      'chakra-petch',
      'jetbrains-mono',
    ]);
    expect(MANGA_THEME_IDS.map((id) => resolveThemePresetPet(id))).toEqual([
      'pon',
      'sumi',
      'kiri',
      'onimaru',
      'momo',
      'kon',
      'kiko',
    ]);
    expect(MANGA_THEME_IDS.map((id) => resolveThemeCoverGlow(id))).toEqual([
      false,
      false,
      true,
      false,
      true,
      true,
      true,
    ]);
    expect(resolveThemePresetPet('default')).toBe('sumi');
    expect(resolveThemeDisplayFont('default').id).toBe('inter');
  });

  it('paints display variables, pet, display glow and cover glow on the root', () => {
    applyThemeToRoot(document.documentElement, { themeId: 'neon-yatai', dark: true });
    const root = document.documentElement;
    expect(root.style.getPropertyValue('--font-display')).toContain('Chakra Petch');
    expect(root.style.getPropertyValue('--font-display-weight')).toBe('700');
    expect(root.style.getPropertyValue('--font-display-tracking')).toBe('0.02em');
    expect(root.style.getPropertyValue('--font-wordmark-case')).toBe('uppercase');
    expect(root.style.getPropertyValue('--font-eyebrow')).toBe('var(--font-family-sans)');
    expect(root.dataset.pet).toBe('kon');
    expect(root.dataset.themeCoverGlow).toBe('on');
    expect(root.hasAttribute('data-cover-glow')).toBe(false);
    expect(root.dataset.displayGlow).toBe('on');
    expect(root.dataset.displayFont).toBe('chakra-petch');

    applyThemeToRoot(root, { themeId: 'hanko-pop', dark: false });
    expect(root.dataset.pet).toBe('pon');
    expect(root.dataset.themeCoverGlow).toBe('off');
    expect(root.hasAttribute('data-cover-glow')).toBe(false);
    expect(root.dataset.displayGlow).toBe('off');

    applyThemeToRoot(root, { themeId: 'mecha-draft', dark: false, pet: 'sumi' });
    expect(root.dataset.pet).toBe('sumi');
    expect(root.style.getPropertyValue('--font-eyebrow')).toBe('var(--font-family-mono)');

    clearAppliedTheme(root);
    expect(root.dataset.pet).toBeUndefined();
    expect(root.dataset.themeCoverGlow).toBeUndefined();
    expect(root.hasAttribute('data-cover-glow')).toBe(false);
    expect(root.style.getPropertyValue('--font-display')).toBe('');
  });

  it('lazy-loads a theme display face without throwing in tests', async () => {
    await expect(loadDisplayFont('dela-gothic-one')).resolves.toBeUndefined();
    await expect(loadDisplayFont('shippori-mincho')).resolves.toBeUndefined();
  });
});

describe('display font readiness for every built-in theme', () => {
  it('has a local preload asset for exactly the 7 themes', async () => {
    const { DISPLAY_FONT_PRELOADS } = await import('../../lib/display-font-preloads.js');

    expect(Object.keys(DISPLAY_FONT_PRELOADS).sort()).toEqual([...MANGA_THEME_IDS].sort());
  });

  it.each(MANGA_THEME_IDS)('%s preloads a local woff2 and requests its face', async (themeId) => {
    const { DISPLAY_FONT_PRELOADS } = await import('../../lib/display-font-preloads.js');
    expect(DISPLAY_FONT_PRELOADS[themeId]?.href).toMatch(/^(?!https?:).+\.woff2$/);
    expect(DISPLAY_FONT_PRELOADS[themeId]?.family).toEqual(resolveThemeDisplayFont(themeId).family);

    vi.resetModules();
    const load = vi.fn<(font: string) => Promise<unknown[]>>().mockResolvedValue([]);
    vi.stubGlobal('document', Object.assign(Object.create(document), { fonts: { load } }));
    try {
      const font = resolveThemeDisplayFont(themeId);
      const fonts = await import('@app/design-system/fonts');
      await fonts.loadDisplayFont(font.id as Parameters<typeof fonts.loadDisplayFont>[0]);
      // One request, at the weight the preset paints with, for a family in the theme's own stack.
      expect(load).toHaveBeenCalledTimes(1);
      const request = load.mock.calls[0]?.[0] ?? '';
      const family = request.slice(request.indexOf('"') + 1, -1);
      expect(request.startsWith(`${font.weight} 1em "`)).toBe(true);
      expect(font.family.replaceAll('"', '')).toContain(family);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
