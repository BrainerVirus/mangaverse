import { describe, expect, it } from 'vitest';
import { appSettingSyncPolicy, providerSettingSyncPolicy } from './settings-policy.js';

describe('settings sync policy', () => {
  it('shares presentation preferences and keeps machine settings device-only', () => {
    expect(appSettingSyncPolicy('explicitContent')).toBe('share');
    expect(appSettingSyncPolicy('preferredLanguages')).toBe('share');
    expect(appSettingSyncPolicy('imageCacheLimitBytes')).toBe('device');
    expect(appSettingSyncPolicy('lowMemoryMode')).toBe('device');
    expect(appSettingSyncPolicy('dnsResolver')).toBe('device');
  });

  it('keeps an unmarked key on the device', () => {
    expect(appSettingSyncPolicy('someFutureSetting')).toBe('device');
  });

  it('keeps provider settings device-only until a provider marks them', () => {
    expect(providerSettingSyncPolicy('mangadex', 'anything')).toBe('device');
  });
});
