import { describe, expect, it } from 'vitest';
import { toProviderId, type ProviderManifest } from '@app/shared';

import {
  currentExtensionInstallPolicy,
  validateManifestInstallPolicy,
  validateRecipeRuntime,
  type ExtensionInstallPolicy,
} from './install-policy.js';

function makeManifest(overrides: Partial<ProviderManifest> = {}): ProviderManifest {
  return {
    id: toProviderId('test'),
    name: 'Test Provider',
    version: '1.0.0',
    source: { url: 'https://example.com' },
    compatibility: { platforms: ['web', 'desktop'] },
    capabilities: { 'discovery.search': true },
    permissions: ['network.http'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    ...overrides,
  };
}

describe('install policy branch validation', () => {
  it('rejects recipe ids that collide with bundled providers and refuses recipes on web', () => {
    const mangadex = makeManifest({
      id: toProviderId('mangadex'),
      recipe: { schemaVersion: 1 },
    });
    const conflict = validateManifestInstallPolicy(mangadex, { runtime: 'desktop' });
    expect(conflict).toMatchObject({
      ok: false,
      error: { code: 'extensions.recipe.install.id_conflict' },
    });
    const web = validateManifestInstallPolicy(makeManifest({ recipe: { schemaVersion: 1 } }), {
      runtime: 'web',
    });
    expect(web).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.recipe_desktop_only' },
    });
    expect(validateRecipeRuntime({ runtime: 'desktop' }).ok).toBe(true);
  });

  it('rejects invalid manifest URLs and malformed compatibility ranges', () => {
    const badUrl = validateManifestInstallPolicy(
      makeManifest(),
      { runtime: 'web' },
      'https://user:pass@example.com/m.json',
    );
    expect(badUrl).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.unsafe_origin' },
    });

    const badMax = validateManifestInstallPolicy(
      makeManifest({
        compatibility: { platforms: ['web'], maxAppVersion: 'not-a-version' },
      }),
      { runtime: 'web', appVersion: '1.0.0' },
    );
    expect(badMax).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.invalid_version' },
    });

    const badRangeWithoutPolicyVersion = validateManifestInstallPolicy(
      makeManifest({
        compatibility: { platforms: ['web'], minAppVersion: 'bad' },
      }),
      { runtime: 'web' },
    );
    expect(badRangeWithoutPolicyVersion).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.invalid_version' },
    });

    const badRangeWithPolicyVersion = validateManifestInstallPolicy(
      makeManifest({
        compatibility: { platforms: ['web'], minAppVersion: 'bad' },
      }),
      { runtime: 'web', appVersion: '1.0.0' },
    );
    expect(badRangeWithPolicyVersion).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.invalid_version' },
    });

    const malformedPolicy = validateManifestInstallPolicy(
      makeManifest({ compatibility: { platforms: ['web'] } }),
      { runtime: 'web', appVersion: 'one.two' },
    );
    expect(malformedPolicy).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.invalid_version' },
    });
  });

  it('derives the current platform policy and assigns version gaps as zero', () => {
    const policy = currentExtensionInstallPolicy();
    expect(['web', 'desktop']).toContain(policy.runtime);
    expect(policy.appVersion).toBeDefined();

    const equal = validateManifestInstallPolicy(
      makeManifest({
        compatibility: { platforms: ['web'], minAppVersion: '1.0', maxAppVersion: '1.0.0' },
      }),
      { runtime: 'web', appVersion: '1.0.0' } satisfies ExtensionInstallPolicy,
    );
    expect(equal.ok).toBe(true);

    const higher = validateManifestInstallPolicy(
      makeManifest({ compatibility: { platforms: ['web'], minAppVersion: '1.0.1' } }),
      { runtime: 'web', appVersion: '1.0' },
    );
    expect(higher).toMatchObject({
      ok: false,
      error: { code: 'extensions.core.policy.app_version_too_low' },
    });
  });
});
