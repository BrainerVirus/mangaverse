import { describe, expect, it } from 'vitest';
import { toProviderId, type ProviderManifest } from '@app/shared';

import {
  buildInstallPreview,
  createExtensionInstallSession,
  transitionExtensionInstall,
} from './install-session.js';
import type { ExtensionInstallPreview } from './install-types.js';

const manifest: ProviderManifest = {
  id: toProviderId('p'),
  name: 'P',
  version: '1.0.0',
  source: { url: 'https://src.example', publisher: 'Publisher' },
  compatibility: { platforms: ['web'] },
  capabilities: { 'discovery.search': true },
  capabilityDetails: [
    { key: 'discovery.search', supported: false, knownRestrictions: ['slow', 'limited'] },
    { key: 'metadata.details', supported: true, knownRestrictions: ['beta'] },
  ],
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  checksum: 'abc',
  signature: 'sig',
};

function preview(manifestUrl: string): ExtensionInstallPreview {
  return {
    providerName: 'P',
    providerId: 'p',
    version: '1.0.0',
    sourceUrl: 'https://src.example',
    manifestUrl,
    domains: [],
    platforms: ['web'],
    capabilities: { 'discovery.search': true },
    capabilityLimitations: [],
    permissions: ['network.http'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    checksumStatus: 'absent',
    signatureStatus: 'absent',
    warnings: [],
  };
}

describe('install session transition guard branches', () => {
  it('ignores invalid state transitions without discarding the current session', () => {
    const idle = createExtensionInstallSession();
    expect(transitionExtensionInstall(idle, { type: 'confirm' })).toBe(idle);
    expect(transitionExtensionInstall(idle, { type: 'installSucceeded' })).toBe(idle);
    expect(
      transitionExtensionInstall(idle, {
        type: 'installFailed',
        error: { code: 'x', message: 'x' },
      }),
    ).toBe(idle);
    const cancelled = transitionExtensionInstall(idle, { type: 'cancel' });
    expect(cancelled.step).toBe('cancelled');
    expect(transitionExtensionInstall(cancelled, { type: 'cancel' })).toBe(cancelled);
    let installed = transitionExtensionInstall(idle, {
      type: 'startFromManualUrl',
      url: 'https://x/m.json',
    });
    installed = transitionExtensionInstall(installed, {
      type: 'manifestFetched',
      manifest,
      preview: preview('https://x/m.json'),
      source: { kind: 'manual', manifestUrl: 'https://x/m.json' },
    });
    installed = transitionExtensionInstall(installed, { type: 'confirm' });
    installed = transitionExtensionInstall(installed, { type: 'installSucceeded' });
    expect(installed.step).toBe('installed');
    expect(transitionExtensionInstall(installed, { type: 'cancel' })).toBe(installed);
    expect(transitionExtensionInstall(installed, { type: 'confirm' })).toBe(installed);

    let installing = transitionExtensionInstall(idle, {
      type: 'startFromManualUrl',
      url: 'https://x/m.json',
    });
    installing = transitionExtensionInstall(installing, {
      type: 'manifestFetched',
      manifest,
      preview: preview('https://x/m.json'),
      source: { kind: 'manual', manifestUrl: 'https://x/m.json' },
    });
    installing = transitionExtensionInstall(installing, { type: 'confirm' });
    const failed = transitionExtensionInstall(installing, {
      type: 'installFailed',
      error: { code: 'install.failed', message: 'failed' },
    });
    expect(failed).toMatchObject({ step: 'failed', lastError: { code: 'install.failed' } });
  });

  it('builds preview limitations, publisher, checksum and signature statuses', () => {
    const result = buildInstallPreview(manifest, {
      kind: 'manual',
      manifestUrl: 'https://x/m.json',
    });
    expect(result).toMatchObject({
      publisher: 'Publisher',
      checksumStatus: 'present_unverified',
      signatureStatus: 'present_unverified',
      capabilityDetails: manifest.capabilityDetails,
      capabilityLimitations: [
        'discovery.search: not supported',
        'discovery.search: slow',
        'discovery.search: limited',
        'metadata.details: beta',
      ],
    });
    const { publisher: _publisher, ...sourceWithoutPublisher } = manifest.source;
    const blank = buildInstallPreview(
      {
        ...manifest,
        source: sourceWithoutPublisher,
        checksum: '   ',
        signature: '',
      },
      { kind: 'manual', manifestUrl: 'https://x/m.json' },
    );
    expect(blank.checksumStatus).toBe('absent');
    expect(blank.signatureStatus).toBe('absent');
    expect(blank).not.toHaveProperty('publisher');
  });
});
