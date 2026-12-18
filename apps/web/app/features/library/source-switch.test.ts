import { describe, expect, it } from 'vitest';
import { chooseAnotherSourceSearch, providerHasAlternateSource } from './source-switch.js';

describe('chooseAnotherSourceSearch', () => {
  it('hands one manga id and its source provider to the migration route', () => {
    expect(chooseAnotherSourceSearch({ mangaId: 'manga-1', providerId: 'prov-a' })).toEqual({
      ids: ['manga-1'],
      source: 'prov-a',
    });
  });
});

describe('providerHasAlternateSource', () => {
  const providers = [
    { id: 'prov-a', enabled: true },
    { id: 'prov-b', enabled: false },
    { id: 'prov-c', enabled: true },
  ];

  it('requires another installed and enabled provider besides the failing one', () => {
    expect(providerHasAlternateSource(providers, 'prov-a')).toBe(true);
    expect(providerHasAlternateSource([providers[0]!], 'prov-a')).toBe(false);
    expect(providerHasAlternateSource([providers[0]!, providers[1]!], 'prov-a')).toBe(false);
    expect(providerHasAlternateSource(providers, 'prov-b')).toBe(true);
    expect(providerHasAlternateSource(providers, undefined)).toBe(false);
  });
});
