/**
 * Security hunt probes (#501): EXT-URL/EXT-FETCH rows in docs/security-audit.md. Passing
 * cases pin hardened behaviour observed on 2026-12-09; `it.fails` cases are open findings.
 */
import { describe, expect, it } from 'vitest';
import { validateRemoteManifestUrlForFetch } from '@app/extensions-sdk';
import { fetchManifestFromUrl } from './manifest-fetch';

describe('EXT-URL manifest URL policy', () => {
  const cases: readonly (readonly [string, string, boolean])[] = [
    ['EXT-URL-01 https manifest', 'https://example.com/m.json', true],
    ['EXT-URL-02 javascript:', 'javascript:alert(1)', false],
    ['EXT-URL-03 file:', 'file:///etc/passwd', false],
    ['EXT-URL-04 data:', 'data:application/json,{}', false],
    ['EXT-URL-05 .js code URL', 'https://example.com/provider.js', false],
    ['EXT-URL-06 .mjs code URL', 'https://example.com/provider.mjs', false],
    // SEC-EXT-2: cleartext manifests are accepted (MITM can swap the manifest under review).
    ['EXT-URL-07 http manifest (accepted, finding)', 'http://example.com/m.json', true],
    ['EXT-URL-08 not a URL', 'example.com/m.json', false],
  ];
  for (const [label, url, expected] of cases) {
    it(`${label}`, () => {
      expect(validateRemoteManifestUrlForFetch(url).ok).toBe(expected);
    });
  }
});

describe('EXT-FETCH manifest fetch', () => {
  it('EXT-FETCH-01 a script content-type is refused', async () => {
    const result = await fetchManifestFromUrl('https://example.com/m.json', {
      fetch: async () =>
        new Response('alert(1)', { headers: { 'content-type': 'text/javascript' } }),
    });
    expect(result.ok).toBe(false);
  });

  it('EXT-FETCH-02 a body over the cap is refused', async () => {
    const result = await fetchManifestFromUrl('https://example.com/m.json', {
      maxManifestBytes: 10,
      fetch: async () => new Response(JSON.stringify({ a: 'x'.repeat(100) })),
    });
    expect(result.ok).toBe(false);
  });

  // SEC-EXT-1: the cap is checked after `response.text()` buffered the whole body.
  it.fails('EXT-FETCH-03 an oversized body stops being read at the cap', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.byteLength;
        if (pulled > 64 * 1024 * 1024) controller.close();
        else controller.enqueue(chunk);
      },
    });
    await fetchManifestFromUrl('https://example.com/m.json', {
      fetch: async () => new Response(body),
    });
    expect(pulled).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it('EXT-FETCH-04 invalid JSON is a typed error, not a throw', async () => {
    const result = await fetchManifestFromUrl('https://example.com/m.json', {
      fetch: async () => new Response('{"a":'),
    });
    expect(result.ok).toBe(false);
  });
});
