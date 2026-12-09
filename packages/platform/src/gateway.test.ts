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
