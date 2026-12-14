import { describe, expect, it } from 'vitest';
import type { MangaIdentity } from '@app/shared';

import { getDefaultProviderId } from './cover-provider.js';

function manga(
  providerMappings: MangaIdentity['providerMappings'],
  defaultProviderMappingId: string | undefined,
): MangaIdentity {
  return { providerMappings, defaultProviderMappingId } as unknown as MangaIdentity;
}

describe('getDefaultProviderId', () => {
  it('Given a default mapping id, When reading the provider, Then it returns that mapping regardless of order', () => {
    const value = manga(
      [
        { id: 'first', providerId: 'prov-a' },
        { id: 'chosen', providerId: 'prov-b' },
      ] as unknown as MangaIdentity['providerMappings'],
      'chosen',
    );

    expect(getDefaultProviderId(value)).toBe('prov-b');
  });

  it('Given a missing or stale default mapping, When reading the provider, Then it falls back to the first mapping', () => {
    const mappings = [
      { id: 'first', providerId: 'prov-a' },
      { id: 'second', providerId: 'prov-b' },
    ] as unknown as MangaIdentity['providerMappings'];

    expect(getDefaultProviderId(manga(mappings, 'gone'))).toBe('prov-a');
    expect(getDefaultProviderId(manga(mappings, undefined))).toBe('prov-a');
  });

  it('Given no provider mappings, When reading the provider, Then it returns unknown', () => {
    expect(getDefaultProviderId(manga([], undefined))).toBe('unknown');
  });
});
