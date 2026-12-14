import { describe, expect, it } from 'vitest';
import { gatewayFetchUrl } from './gateway.js';

describe('gatewayFetchUrl', () => {
  it('builds an encoded /fetch URL on the gateway origin', () => {
    const endpoint = gatewayFetchUrl(
      'https://gateway.example/base',
      'https://api.comick.dev/v1.0/search?q=a b&page=1',
    );
    expect(endpoint).toBeDefined();
    expect(endpoint?.origin).toBe('https://gateway.example');
    expect(endpoint?.pathname).toBe('/fetch');
    expect(endpoint?.searchParams.get('url')).toBe(
      'https://api.comick.dev/v1.0/search?q=a b&page=1',
    );
  });

  it('rejects a base that is not http(s)', () => {
    expect(gatewayFetchUrl('ftp://gateway.example', 'https://api.comick.dev/')).toBeUndefined();
    expect(gatewayFetchUrl('not a url', 'https://api.comick.dev/')).toBeUndefined();
  });
});

describe('gatewayFetchUrl plan identity (S14)', () => {
  it('carries provider, version, digest, operation and the bounded url', () => {
    const endpoint = gatewayFetchUrl('https://gateway.example', {
      providerId: 'mangadex',
      version: '0.1.1',
      digest: 'b'.repeat(64),
      operation: 'search',
      targetUrl: 'https://api.mangadex.org/manga?limit=24',
    });
    expect(endpoint).toBeDefined();
    expect(endpoint?.pathname).toBe('/fetch');
    expect(endpoint?.searchParams.get('provider')).toBe('mangadex');
    expect(endpoint?.searchParams.get('version')).toBe('0.1.1');
    expect(endpoint?.searchParams.get('digest')).toBe('b'.repeat(64));
    expect(endpoint?.searchParams.get('operation')).toBe('search');
    expect(endpoint?.searchParams.get('url')).toBe('https://api.mangadex.org/manga?limit=24');
  });
});
