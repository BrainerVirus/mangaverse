import { describe, expect, it } from 'vitest';
import { planIdentityMerge, type MappingRow } from './identity-merge.js';

const mapping = (id: string, identityId: string, providerMangaId = 'remote-1'): MappingRow => ({
  id,
  providerId: 'mangadex',
  providerMangaId,
  identityId,
});

describe('identity merge plan', () => {
  it('keeps the lowest identity UUID and redirects the other', () => {
    const plan = planIdentityMerge(
      [{ id: 'bbbb' }, { id: 'aaaa' }],
      [mapping('m1', 'bbbb'), mapping('m2', 'aaaa')],
    );
    expect(plan.redirects).toEqual([
      { fromId: 'bbbb', toId: 'aaaa', reason: 'duplicate-mapping-key' },
    ]);
    expect(plan.mappingMoves).toEqual([{ mappingId: 'm1', fromId: 'bbbb', toId: 'aaaa' }]);
    expect(plan.resolve('bbbb')).toBe('aaaa');
    expect(plan.isRedirect('bbbb')).toBe(true);
    expect(plan.isRedirect('aaaa')).toBe(false);
  });

  it('collapses a chain of identities to one winner by union-find', () => {
    // a shares key k1 with b; b shares key k2 with c.
    const plan = planIdentityMerge(
      [{ id: 'cccc' }, { id: 'bbbb' }, { id: 'aaaa' }],
      [
        mapping('m1', 'bbbb', 'k1'),
        mapping('m2', 'aaaa', 'k1'),
        mapping('m3', 'cccc', 'k2'),
        mapping('m4', 'bbbb', 'k2'),
      ],
    );
    expect(plan.resolve('cccc')).toBe('aaaa');
    expect(plan.resolve('bbbb')).toBe('aaaa');
    expect(plan.redirects.map((r) => r.fromId).sort()).toEqual(['bbbb', 'cccc']);
  });

  it('leaves distinct mappings untouched', () => {
    const plan = planIdentityMerge(
      [{ id: 'id-a' }, { id: 'id-b' }],
      [mapping('m1', 'id-a', 'remote-a'), mapping('m2', 'id-b', 'remote-b')],
    );
    expect(plan.redirects).toEqual([]);
    expect(plan.mappingMoves).toEqual([]);
    expect(plan.resolve('id-b')).toBe('id-b');
  });

  it('is stable regardless of input order', () => {
    const forward = planIdentityMerge(
      [{ id: 'bbbb' }, { id: 'aaaa' }],
      [mapping('m1', 'bbbb'), mapping('m2', 'aaaa')],
    );
    const reverse = planIdentityMerge(
      [{ id: 'aaaa' }, { id: 'bbbb' }],
      [mapping('m2', 'aaaa'), mapping('m1', 'bbbb')],
    );
    expect(forward.resolve('bbbb')).toBe('aaaa');
    expect(reverse.resolve('bbbb')).toBe('aaaa');
  });
});
