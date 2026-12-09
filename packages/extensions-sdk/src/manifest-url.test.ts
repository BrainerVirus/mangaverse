import { describe, expect, it } from 'vitest';

import { validateRemoteManifestUrlForFetch } from './manifest-url';

describe('validateRemoteManifestUrlForFetch', () => {
  it('accepts https', () => {
    const r = validateRemoteManifestUrlForFetch('https://cdn.example/manifest.json');
    expect(r.ok && r.value).toContain('https://');
  });

  it('rejects cleartext http', () => {
    expect(validateRemoteManifestUrlForFetch('http://cdn.example/manifest.json').ok).toBe(false);
  });

  it('rejects cleartext http on loopback too (no local-dev fetch seam)', () => {
    expect(validateRemoteManifestUrlForFetch('http://127.0.0.1:8080/manifest.json').ok).toBe(false);
    expect(validateRemoteManifestUrlForFetch('http://localhost:8080/manifest.json').ok).toBe(false);
    expect(validateRemoteManifestUrlForFetch('http://[::1]:8080/manifest.json').ok).toBe(false);
  });

  it('rejects file scheme', () => {
    expect(validateRemoteManifestUrlForFetch('file:///tmp/x.json').ok).toBe(false);
  });

  it('rejects direct js path', () => {
    expect(validateRemoteManifestUrlForFetch('https://x/provider.js').ok).toBe(false);
  });
});
