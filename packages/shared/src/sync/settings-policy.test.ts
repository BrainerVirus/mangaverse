import { describe, expect, it } from 'vitest';
import {
  appSettingSyncPolicy,
  checkPulledAppSettingField,
  checkPulledProviderSettingField,
  providerSettingSyncPolicy,
} from './settings-policy.js';

describe('settings sync policy', () => {
  it('shares presentation preferences and keeps machine settings device-only', () => {
    expect(appSettingSyncPolicy('explicitContent')).toBe('share');
    expect(appSettingSyncPolicy('contentLanguages')).toBe('share');
    expect(appSettingSyncPolicy('imageCacheLimitBytes')).toBe('device');
    expect(appSettingSyncPolicy('lowMemoryMode')).toBe('device');
    expect(appSettingSyncPolicy('dnsResolver')).toBe('device');
  });

  it('keeps the legacy language array device-only so it cannot compete', () => {
    expect(appSettingSyncPolicy('preferredLanguages')).toBe('device');
  });

  it('keeps an unmarked key on the device', () => {
    expect(appSettingSyncPolicy('someFutureSetting')).toBe('device');
  });

  it('shares only the host-owned provider content selection', () => {
    for (const providerId of ['mangadex', 'some-other-provider']) {
      expect(providerSettingSyncPolicy(providerId, 'contentSelection')).toBe('share');
      expect(providerSettingSyncPolicy(providerId, 'anything')).toBe('device');
      // A manifest-declared key is never shareable; only this list decides.
      expect(providerSettingSyncPolicy(providerId, 'preferredLanguages')).toBe('device');
    }
  });
});

describe('pulled setting field validation', () => {
  it('normalizes a valid atomic content selection', () => {
    expect(
      checkPulledAppSettingField('contentLanguages', { kind: 'only', tags: ['EN', 'ja'] }),
    ).toEqual({ ok: true, value: { kind: 'only', tags: ['en', 'ja'] } });
    expect(checkPulledAppSettingField('contentLanguages', { kind: 'all' })).toEqual({
      ok: true,
      value: { kind: 'all' },
    });
  });

  it('denies a device-only or unmarked app field on apply', () => {
    expect(checkPulledAppSettingField('lowMemoryMode', true)).toEqual({ ok: false });
    expect(checkPulledAppSettingField('someFutureSetting', 'x')).toEqual({ ok: false });
  });

  it('holds an unreadable selection but acknowledges the retired legacy array', () => {
    expect(checkPulledAppSettingField('contentLanguages', { kind: 'only', tags: [] })).toEqual({
      ok: false,
    });
    expect(checkPulledAppSettingField('preferredLanguages', ['en'])).toEqual({ ok: false });
  });

  it('accepts only the host-owned provider key and validates its value', () => {
    expect(
      checkPulledProviderSettingField('mangadex', 'contentSelection', { kind: 'inherit' }),
    ).toEqual({ ok: true, value: { kind: 'inherit' } });
    expect(
      checkPulledProviderSettingField('mangadex', 'contentSelection', { kind: 'only', tags: [] }),
    ).toEqual({ ok: false });
    expect(checkPulledProviderSettingField('mangadex', 'preferredLanguages', ['en'])).toEqual({
      ok: false,
    });
  });
});
