import { describe, expect, it } from 'vitest';
import { validateBackupDocument } from './backup.js';
import {
  DEFAULT_STATUS_ANIMATION,
  DEFAULT_STATUS_STYLE,
  STATUS_ANIMATIONS,
  STATUS_STYLES,
  normalizeStatusAnimation,
  normalizeStatusStyle,
  resolveStatusAnimation,
  resolveStatusStyle,
} from './status-style.js';
import { getDefaultReaderSettings } from './reader-settings.js';
import {
  isThemePetId,
  normalizeThemePetPreference,
  resolveThemePet,
  THEME_PET_IDS,
} from './theme-pet.js';

const BASE = {
  schemaVersion: 5,
  metadata: { createdAt: '2026-12-18T00:00:00.000Z', appVersion: '1.0.0' },
  library: [],
  mangaIdentities: [],
  sourceReferences: [],
  readerSettings: getDefaultReaderSettings(),
  providerSettings: { providerSnapshots: [] },
  themes: [],
  themeSettings: { themeId: 'hanko-pop', dark: false },
};

describe('ThemeSettings model extensions', () => {
  it('keeps old backups without appearance/pet valid', () => {
    const result = validateBackupDocument(BASE);
    if (!result.ok) throw new Error('expected a valid backup');
    expect(result.value.themeSettings).toEqual({ themeId: 'hanko-pop', dark: false });
  });

  it('round-trips appearance and pet through a backup', () => {
    const result = validateBackupDocument({
      ...BASE,
      themeSettings: { themeId: 'neon-yatai', dark: true, appearance: 'system', pet: 'kon' },
    });
    if (!result.ok) throw new Error('expected a valid backup');
    expect(result.value.themeSettings).toEqual({
      themeId: 'neon-yatai',
      dark: true,
      appearance: 'system',
      pet: 'kon',
    });
  });

  it('normalizes an unknown pet to auto and ignores an invalid appearance', () => {
    const result = validateBackupDocument({
      ...BASE,
      themeSettings: { themeId: 'gekiga', dark: false, appearance: 'sepia', pet: 'unknown-pet' },
    });
    if (!result.ok) throw new Error('expected a valid backup');
    expect(result.value.themeSettings).toEqual({ themeId: 'gekiga', dark: false, pet: 'auto' });
  });

  it('keeps a valid pet when only the appearance is invalid', () => {
    const result = validateBackupDocument({
      ...BASE,
      themeSettings: { themeId: 'gekiga', dark: false, appearance: 'sepia', pet: 'momo' },
    });
    if (!result.ok) throw new Error('expected a valid backup');
    expect(result.value.themeSettings).toEqual({ themeId: 'gekiga', dark: false, pet: 'momo' });
  });

  it('exposes the 7 pet ids, mapping and validates them', () => {
    expect(resolveThemePet('neon-yatai')).toBe('kon');
    expect(resolveThemePet('custom:abc')).toBe('sumi');
    expect(resolveThemePet('hanko-pop', 'kiri')).toBe('kiri');
    expect(THEME_PET_IDS).toEqual(['pon', 'sumi', 'kiri', 'onimaru', 'momo', 'kon', 'kiko']);
    expect(isThemePetId('momo')).toBe(true);
    expect(isThemePetId('auto')).toBe(false);
    expect(normalizeThemePetPreference('auto')).toBe('auto');
    expect(normalizeThemePetPreference(undefined)).toBeUndefined();
    expect(normalizeThemePetPreference('nope')).toBe('auto');
  });
});

describe('Status page style and animation settings', () => {
  it('lists the three styles and three concepts, defaulting to the theme pets and Peek & Blink', () => {
    expect(STATUS_STYLES).toEqual(['theme-pets', 'broken-koma', 'hanko-kun']);
    expect(STATUS_ANIMATIONS).toEqual(['peek-blink', 'panel-slide', 'stamp-impact']);
    expect(DEFAULT_STATUS_STYLE).toBe('theme-pets');
    expect(DEFAULT_STATUS_ANIMATION).toBe('peek-blink');
    expect(resolveStatusStyle(undefined)).toBe('theme-pets');
    expect(resolveStatusAnimation(undefined)).toBe('peek-blink');
    expect(resolveStatusStyle('hanko-kun')).toBe('hanko-kun');
    expect(resolveStatusAnimation('stamp-impact')).toBe('stamp-impact');
  });

  it('reads absent, null and unknown values as unset', () => {
    for (const value of [undefined, null, '', 'retro', 3, {}]) {
      expect(normalizeStatusStyle(value)).toBeUndefined();
      expect(normalizeStatusAnimation(value)).toBeUndefined();
    }
    expect(normalizeStatusStyle('broken-koma')).toBe('broken-koma');
    expect(normalizeStatusAnimation('panel-slide')).toBe('panel-slide');
  });

  it('round-trips both choices through a backup and keeps old backups valid', () => {
    const result = validateBackupDocument({
      ...BASE,
      themeSettings: {
        themeId: 'gekiga',
        dark: false,
        statusStyle: 'broken-koma',
        statusAnimation: 'stamp-impact',
      },
    });
    if (!result.ok) throw new Error('expected a valid backup');
    expect(result.value.themeSettings).toEqual({
      themeId: 'gekiga',
      dark: false,
      statusStyle: 'broken-koma',
      statusAnimation: 'stamp-impact',
    });

    const old = validateBackupDocument(BASE);
    if (!old.ok) throw new Error('expected a valid backup');
    expect(old.value.themeSettings).toEqual({ themeId: 'hanko-pop', dark: false });
  });

  it('drops unknown values independently without discarding a valid sibling', () => {
    const result = validateBackupDocument({
      ...BASE,
      themeSettings: {
        themeId: 'gekiga',
        dark: false,
        statusStyle: 'neon',
        statusAnimation: 'panel-slide',
        pet: 'momo',
      },
    });
    if (!result.ok) throw new Error('expected a valid backup');
    expect(result.value.themeSettings).toEqual({
      themeId: 'gekiga',
      dark: false,
      pet: 'momo',
      statusAnimation: 'panel-slide',
    });
  });
});
