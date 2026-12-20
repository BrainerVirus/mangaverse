import { describe, expect, it } from 'vitest';

import {
  getDefaultAppSettings,
  MAX_IMAGE_CACHE_LIMIT_BYTES,
  MIN_IMAGE_CACHE_LIMIT_BYTES,
  refusedBackupAppSettingKeys,
  shareableAppSettings,
  storedAppSettingsValue,
  validateAppSettings,
  validateBackupAppSettings,
} from './app-settings.js';

describe('app settings', () => {
  it('returns stable defaults', () => {
    expect(getDefaultAppSettings()).toEqual({
      explicitContent: false,
      showProviderErrors: true,
      contentLanguages: { kind: 'all' },
      lowMemoryMode: false,
      reduceMotion: false,
      reduceTransparency: false,
      suspendCharacterShortcuts: false,
      readingRecapEnabled: false,
      locale: 'system',
      imageCacheLimitBytes: 524_288_000,
      dnsResolver: 'system',
      dnsCustomUrl: '',
      clearanceHelperUrl: '',
    });
  });

  it('validates a complete settings object', () => {
    const result = validateAppSettings({
      explicitContent: true,
      showProviderErrors: false,
      contentLanguages: { kind: 'only', tags: ['en', 'JA', 'en'] },
      lowMemoryMode: true,
      reduceMotion: true,
      reduceTransparency: true,
      suspendCharacterShortcuts: true,
      locale: 'pt-BR',
      imageCacheLimitBytes: 524_288_000,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error('expected result.ok to be true');
    }
    expect(result.value.contentLanguages).toEqual({ kind: 'only', tags: ['en', 'ja'] });
  });

  it('defaults appearance, DNS and helper URL when loading settings saved before they existed', () => {
    const legacySettings = {
      explicitContent: false,
      showProviderErrors: true,
      preferredLanguages: ['en'],
      lowMemoryMode: false,
      locale: 'system',
      imageCacheLimitBytes: 524_288_000,
    };

    const result = validateAppSettings(legacySettings);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error('expected legacy settings to remain valid');
    }
    expect(result.value.reduceMotion).toBe(false);
    expect(result.value.reduceTransparency).toBe(false);
    expect(result.value.suspendCharacterShortcuts).toBe(false);
    expect(result.value.readingRecapEnabled).toBe(false);
    expect(result.value.dnsResolver).toBe('system');
    expect(result.value.dnsCustomUrl).toBe('');
    expect(result.value.clearanceHelperUrl).toBe('');
    // The legacy array reads as the `only` selection it really meant.
    expect(result.value.contentLanguages).toEqual({ kind: 'only', tags: ['en'] });
  });

  it('reads a legacy list losslessly, canonicalized and ordered', () => {
    const result = validateAppSettings({
      ...getDefaultAppSettings(),
      preferredLanguages: ['pt-br', 'ja', 'pt-BR'],
      contentLanguages: undefined,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected legacy settings to remain valid');
    expect(result.value.contentLanguages).toEqual({ kind: 'only', tags: ['pt-BR', 'ja'] });
  });

  it('lets the atomic field win over a stale legacy array', () => {
    const result = validateAppSettings({
      ...getDefaultAppSettings(),
      contentLanguages: { kind: 'all' },
      preferredLanguages: ['ja'],
    });

    expect(result.ok ? result.value.contentLanguages : undefined).toEqual({ kind: 'all' });
  });

  it('writes the new field and a legacy projection only when lossless', () => {
    expect(
      storedAppSettingsValue({
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en', 'pt-BR'] },
      }),
    ).toMatchObject({
      contentLanguages: { kind: 'only', tags: ['en', 'pt-BR'] },
      preferredLanguages: ['en', 'pt-BR'],
    });

    for (const contentLanguages of [
      { kind: 'all' } as const,
      { kind: 'only', tags: ['en', 'es-419'] } as const,
    ]) {
      expect(
        storedAppSettingsValue({ ...getDefaultAppSettings(), contentLanguages }),
      ).not.toHaveProperty('preferredLanguages');
    }
  });

  it.each(['system', 'cloudflare', 'google', 'quad9'])(
    'accepts %s without a URL',
    (dnsResolver) => {
      expect(validateAppSettings({ ...getDefaultAppSettings(), dnsResolver }).ok).toBe(true);
    },
  );

  it('accepts a custom HTTPS DNS endpoint', () => {
    const dnsCustomUrl = 'https://resolver.example/dns-query';
    expect(
      validateAppSettings({ ...getDefaultAppSettings(), dnsResolver: 'custom', dnsCustomUrl }),
    ).toMatchObject({ ok: true, value: { dnsResolver: 'custom', dnsCustomUrl } });
  });

  it.each([
    '',
    'http://resolver.example/dns-query',
    'resolver.example',
    'https://name:secret@resolver.example/dns-query',
  ])('rejects an unsafe or missing custom DNS endpoint (%s)', (dnsCustomUrl) => {
    expect(
      validateAppSettings({ ...getDefaultAppSettings(), dnsResolver: 'custom', dnsCustomUrl }),
    ).toMatchObject({ ok: false, error: { message: expect.stringContaining('HTTPS') } });
  });

  it('rejects unknown DNS resolvers', () => {
    expect(validateAppSettings({ ...getDefaultAppSettings(), dnsResolver: 'other' }).ok).toBe(
      false,
    );
  });

  it.each([
    ['', ''],
    ['https://helper.example/base/', 'https://helper.example/base'],
    ['http://127.0.0.1:8191/', 'http://127.0.0.1:8191'],
    ['http://localhost:8191/helper/', 'http://localhost:8191/helper'],
    ['http://[::1]:8191', 'http://[::1]:8191'],
  ])('accepts and normalizes helper URL %s', (input, expected) => {
    expect(
      validateAppSettings({ ...getDefaultAppSettings(), clearanceHelperUrl: input }),
    ).toMatchObject({ ok: true, value: { clearanceHelperUrl: expected } });
  });

  it.each([
    'http://helper.example:8191',
    'http://192.168.1.10:8191',
    'http://localhost.evil.example:8191',
    'https://user:secret@helper.example',
    'https://helper.example/v1?token=secret',
    'https://helper.example/#frag',
    'ftp://helper.example',
    'helper.example',
    `https://helper.example/${'a'.repeat(2048)}`,
  ])('rejects unsafe or malformed helper URL %s', (clearanceHelperUrl) => {
    expect(validateAppSettings({ ...getDefaultAppSettings(), clearanceHelperUrl }).ok).toBe(false);
  });

  it('keeps the clearance helper URL device-only and out of backups', () => {
    const enabled = {
      ...getDefaultAppSettings(),
      clearanceHelperUrl: 'http://127.0.0.1:8191',
    };
    expect(shareableAppSettings(enabled)).not.toHaveProperty('clearanceHelperUrl');
    expect(refusedBackupAppSettingKeys(enabled)).toEqual(
      expect.arrayContaining(['clearanceHelperUrl']),
    );
    const restored = validateBackupAppSettings(enabled);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error('expected backup settings to remain valid');
    expect(restored.value).not.toHaveProperty('clearanceHelperUrl');
  });

  it.each([
    'reduceMotion',
    'reduceTransparency',
    'suspendCharacterShortcuts',
    'readingRecapEnabled',
  ] as const)('rejects a non-boolean %s value', (field) => {
    const result = validateAppSettings({ ...getDefaultAppSettings(), [field]: 'yes' });

    expect(result.ok).toBe(false);
  });

  it('keeps the reading recap opt-in device-only and out of backups', () => {
    const enabled = { ...getDefaultAppSettings(), readingRecapEnabled: true };

    expect(shareableAppSettings(enabled)).not.toHaveProperty('readingRecapEnabled');
    expect(refusedBackupAppSettingKeys(enabled)).toEqual(
      expect.arrayContaining(['readingRecapEnabled']),
    );

    const restored = validateBackupAppSettings(enabled);
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error('expected backup settings to remain valid');
    expect(restored.value).not.toHaveProperty('readingRecapEnabled');
    expect(restored.value.locale).toBe('system');

    // An older file without the field still validates and restores other settings.
    const legacy = { ...getDefaultAppSettings() } as Record<string, unknown>;
    delete legacy['readingRecapEnabled'];
    const legacyResult = validateBackupAppSettings(legacy);
    expect(legacyResult.ok).toBe(true);
    if (!legacyResult.ok) throw new Error('expected legacy backup settings to remain valid');
    expect(legacyResult.value).not.toHaveProperty('readingRecapEnabled');
  });

  it('ignores a legacy array when the atomic field is present', () => {
    const result = validateAppSettings({
      ...getDefaultAppSettings(),
      preferredLanguages: ['english'],
    });

    // The new field wins; an old writer's stray value does not break the read.
    expect(result.ok ? result.value.contentLanguages : undefined).toEqual({ kind: 'all' });
  });

  it('rejects a malformed legacy language list', () => {
    const { contentLanguages: _contentLanguages, ...withoutSelection } = getDefaultAppSettings();
    const result = validateAppSettings({ ...withoutSelection, preferredLanguages: ['english'] });

    expect(result.ok).toBe(false);
  });

  it('rejects a malformed atomic selection', () => {
    for (const contentLanguages of [
      { kind: 'only', tags: [] },
      { kind: 'only', tags: ['english'] },
      { kind: 'maybe' },
      'en',
    ]) {
      expect(validateAppSettings({ ...getDefaultAppSettings(), contentLanguages }).ok).toBe(false);
    }
  });

  it('rejects non-object settings', () => {
    expect(validateAppSettings(null).ok).toBe(false);
    expect(validateAppSettings([]).ok).toBe(false);
  });

  it('rejects an empty legacy list', () => {
    const { contentLanguages: _contentLanguages, ...withoutSelection } = getDefaultAppSettings();
    const result = validateAppSettings({ ...withoutSelection, preferredLanguages: [] });

    expect(result.ok).toBe(false);
  });

  it('accepts system and regional locales but rejects malformed ones', () => {
    const base = getDefaultAppSettings();

    for (const locale of ['system', 'en', 'pt-BR', 'zh-Hans', 'es-419', 'sr-Latn-RS']) {
      expect(validateAppSettings({ ...base, locale }).ok).toBe(true);
    }
    for (const locale of ['english', 'pt-br', 'EN']) {
      expect(validateAppSettings({ ...base, locale }).ok).toBe(false);
    }
  });

  it('enforces the image cache bounds', () => {
    const base = getDefaultAppSettings();

    expect(
      validateAppSettings({ ...base, imageCacheLimitBytes: MIN_IMAGE_CACHE_LIMIT_BYTES }).ok,
    ).toBe(true);
    expect(
      validateAppSettings({ ...base, imageCacheLimitBytes: MAX_IMAGE_CACHE_LIMIT_BYTES }).ok,
    ).toBe(true);

    for (const imageCacheLimitBytes of [
      MIN_IMAGE_CACHE_LIMIT_BYTES - 1,
      MAX_IMAGE_CACHE_LIMIT_BYTES + 1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(validateAppSettings({ ...base, imageCacheLimitBytes }).ok).toBe(false);
    }
  });
});
