import { describe, expect, it, vi, onTestFinished } from 'vitest';

import { setWebAppVersion } from './host-version.js';
import { prepareManualExtensionInstall, prepareRegistryExtensionInstall } from './prepare-install';
import type { ExtensionInstallPolicy } from './install-policy.js';

const validJson = {
  id: 'demo',
  name: 'Demo Provider',
  version: '1.0.0',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['web', 'desktop'], maxAppVersion: '3.0.0' },
  capabilities: { 'discovery.search': true, 'metadata.details': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

describe('prepareManualExtensionInstall', () => {
  it('reaches awaiting confirmation on success', async () => {
    const fetch = vi.fn<(input: unknown, init?: unknown) => Promise<Response>>(
      async () => new Response(JSON.stringify(validJson), { status: 200 }),
    );
    const r = await prepareManualExtensionInstall('https://example.com/m.json', { fetch });
    expect(r.ok).toBe(true);
    if (!r.ok) {
      throw new Error('expected r.ok to be true');
    }
    expect(r.value.step).toBe('awaitingConfirmation');
  });

  it('lands manifestInvalid on bad manifest', async () => {
    const fetch = vi.fn<(input: unknown, init?: unknown) => Promise<Response>>(
      async () => new Response(JSON.stringify({}), { status: 200 }),
    );
    const r = await prepareManualExtensionInstall('https://example.com/m.json', { fetch });
    expect(r.ok).toBe(true);
    if (!r.ok) {
      throw new Error('expected r.ok to be true');
    }
    expect(r.value.step).toBe('manifestInvalid');
  });
});

describe('prepareRegistryExtensionInstall', () => {
  it('rejects file registry URL before fetch', async () => {
    const fetch = vi.fn<(input: unknown, init?: unknown) => Promise<Response>>();
    const r = await prepareRegistryExtensionInstall(
      'file:///tmp/index.json',
      { name: 'E', manifestUrl: 'https://example.com/m.json' },
      { fetch },
    );
    expect(r.ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('normalizes manifest URL with path traversal', async () => {
    const fetch = vi.fn<(input: unknown, init?: unknown) => Promise<Response>>(
      async () => new Response(JSON.stringify(validJson), { status: 200 }),
    );
    const r = await prepareRegistryExtensionInstall(
      'https://registry.example.com',
      { name: 'E', manifestUrl: 'https://example.com/../manifest.json' },
      { fetch },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) {
      throw new Error('expected r.ok to be true');
    }
    expect(r.value.step).toBe('awaitingConfirmation');
    expect(r.value.source?.manifestUrl).toBe('https://example.com/manifest.json');
  });
});

describe('policy enforcement', () => {
  it('refuses an unsafe manifest origin before invoking transport', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const result = await prepareManualExtensionInstall('https://example.com:bad/manifest.json', {
      fetch,
    });
    expect(result.ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a requested permission the current runtime does not support', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(JSON.stringify({ ...validJson, permissions: ['network.websocket'] })),
    );
    const result = await prepareManualExtensionInstall('https://example.com/manifest.json', {
      fetch,
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        step: 'manifestInvalid',
        lastError: { code: 'extensions.core.policy.unsupported_permission' },
      },
    });
  });

  it('rejects when policy.runtime is not in manifest platforms', async () => {
    const fetch = vi.fn<(input: unknown, init?: unknown) => Promise<Response>>(
      async () => new Response(JSON.stringify(validJson), { status: 200 }),
    );
    const policy: ExtensionInstallPolicy = { runtime: 'mobile' };
    const r = await prepareManualExtensionInstall('https://example.com/m.json', { fetch }, policy);
    expect(r.ok).toBe(true);
    if (!r.ok) {
      throw new Error('expected r.ok to be true');
    }
    expect(r.value.step).toBe('manifestInvalid');
  });

  it('rejects when app version is below minAppVersion', async () => {
    const fetch = vi.fn<(input: unknown, init?: unknown) => Promise<Response>>(
      async () =>
        new Response(
          JSON.stringify({
            ...validJson,
            compatibility: { ...validJson.compatibility, minAppVersion: '1.0.0' },
          }),
          { status: 200 },
        ),
    );
    const policy: ExtensionInstallPolicy = { runtime: 'web', appVersion: '0.5.0' };
    const r = await prepareManualExtensionInstall('https://example.com/m.json', { fetch }, policy);
    expect(r.ok).toBe(true);
    if (!r.ok) {
      throw new Error('expected r.ok to be true');
    }
    expect(r.value.step).toBe('manifestInvalid');
  });

  it('rejects when app version is above maxAppVersion', async () => {
    const fetch = vi.fn<(input: unknown, init?: unknown) => Promise<Response>>(
      async () => new Response(JSON.stringify(validJson), { status: 200 }),
    );
    const policy: ExtensionInstallPolicy = { runtime: 'web', appVersion: '4.0.0' };
    const r = await prepareManualExtensionInstall('https://example.com/m.json', { fetch }, policy);
    expect(r.ok).toBe(true);
    if (!r.ok) {
      throw new Error('expected r.ok to be true');
    }
    expect(r.value.step).toBe('manifestInvalid');
  });

  it('passes when policy matches manifest compatibility', async () => {
    const fetch = vi.fn<(input: unknown, init?: unknown) => Promise<Response>>(
      async () => new Response(JSON.stringify(validJson), { status: 200 }),
    );
    const policy: ExtensionInstallPolicy = { runtime: 'web', appVersion: '2.0.0' };
    const r = await prepareManualExtensionInstall('https://example.com/m.json', { fetch }, policy);
    expect(r.ok).toBe(true);
    if (!r.ok) {
      throw new Error('expected r.ok to be true');
    }
    expect(r.value.step).toBe('awaitingConfirmation');
  });

  it('enforces the current app version when no policy override is passed', async () => {
    setWebAppVersion('0.2.1');
    onTestFinished(() => setWebAppVersion(undefined));
    const fetch = vi.fn<(input: unknown, init?: unknown) => Promise<Response>>(
      async () =>
        new Response(
          JSON.stringify({
            ...validJson,
            compatibility: { ...validJson.compatibility, minAppVersion: '1.0.0' },
          }),
          { status: 200 },
        ),
    );
    const r = await prepareManualExtensionInstall('https://example.com/m.json', { fetch });
    expect(r.ok).toBe(true);
    if (!r.ok) {
      throw new Error('expected r.ok to be true');
    }
    expect(r.value.lastError?.code).toBe('extensions.core.policy.app_version_too_low');
  });
});
