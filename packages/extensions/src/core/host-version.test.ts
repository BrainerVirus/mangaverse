import { afterEach, describe, expect, it, vi } from 'vitest';
import { toProviderId, type ProviderManifest } from '@app/shared';
import { hostVersionAtLeast, setWebAppVersion } from './host-version.js';
import { currentExtensionInstallPolicy, validateManifestInstallPolicy } from './install-policy.js';

const NIGHTLY = '0.2.2-nightly.20261222.41';

afterEach(() => {
  setWebAppVersion(undefined);
  vi.unstubAllGlobals();
});

describe('hostVersionAtLeast', () => {
  it.each([
    [NIGHTLY, '0.2.2', true],
    [NIGHTLY, '0.2.1', true],
    [NIGHTLY, '0.2.3', false],
    ['1.0.0-rc.1', '1.0.0', true],
    ['0.10.0', '0.9.0', true],
    ['0.2.1', '0.2.2', false],
    ['1', '1.0.0', true],
    ['bad', '0.0.1', undefined],
    ['0.2.2-', '0.0.1', undefined],
    ['0.2.2', '0.2.2-nightly.1', undefined],
    ['99999999999999999999', '0.0.1', undefined],
  ])('host %s against minimum %s is %s', (host, minimum, expected) => {
    expect(hostVersionAtLeast(host, minimum)).toBe(expected);
  });
});

describe('the running app version', () => {
  it('comes from the web build, and is unknown until the app names it', () => {
    expect(currentExtensionInstallPolicy().appVersion).toBeUndefined();
    setWebAppVersion('0.2.1');
    expect(currentExtensionInstallPolicy()).toEqual({ runtime: 'web', appVersion: '0.2.1' });
  });

  it('comes from the preload bridge on desktop, over the web build', () => {
    setWebAppVersion('0.2.1');
    vi.stubGlobal('mangaversePlatform', { getCapabilities: () => ({}), appVersion: NIGHTLY });
    expect(currentExtensionInstallPolicy()).toEqual({ runtime: 'desktop', appVersion: NIGHTLY });
  });

  it('accepts a nightly for the release it leads to and refuses it past that', () => {
    const manifest = (compatibility: Partial<ProviderManifest['compatibility']>) =>
      ({
        id: toProviderId('test'),
        name: 'Test',
        version: '1.0.0',
        source: { url: 'https://example.com' },
        compatibility: { platforms: ['web'], ...compatibility },
        capabilities: {},
        permissions: ['network.http'],
        languages: ['en'],
        contentFlags: { nsfw: false, suggestive: false, violence: false },
      }) satisfies ProviderManifest;
    const policy = { runtime: 'web', appVersion: NIGHTLY } as const;

    expect(validateManifestInstallPolicy(manifest({}), policy).ok).toBe(true);
    expect(validateManifestInstallPolicy(manifest({ minAppVersion: '0.2.2' }), policy).ok).toBe(
      true,
    );
    expect(
      validateManifestInstallPolicy(manifest({ minAppVersion: '0.2.3' }), policy),
    ).toMatchObject({ error: { code: 'extensions.core.policy.app_version_too_low' } });
    expect(
      validateManifestInstallPolicy(manifest({ maxAppVersion: '0.2.1' }), policy),
    ).toMatchObject({ error: { code: 'extensions.core.policy.app_version_too_high' } });
  });
});
