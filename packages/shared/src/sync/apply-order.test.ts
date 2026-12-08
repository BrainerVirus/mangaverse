import { describe, expect, it } from 'vitest';
import { collectionRank, orderForApply } from './apply-order.js';

describe('pull application order', () => {
  it('applies identities, then mappings, then dependents despite server_seq order', () => {
    const ordered = orderForApply([
      { collection: 'library_entries', record_key: 'i1', server_seq: 1 },
      { collection: 'manga_provider_mappings', record_key: 'm1', server_seq: 2 },
      { collection: 'manga_identities', record_key: 'i1', server_seq: 3 },
    ]);
    expect(ordered.map((record) => record.collection)).toEqual([
      'manga_identities',
      'manga_provider_mappings',
      'library_entries',
    ]);
  });

  it('keeps server_seq order within one rank', () => {
    const ordered = orderForApply([
      { collection: 'library_entries', record_key: 'b', server_seq: 5 },
      { collection: 'library_entries', record_key: 'a', server_seq: 4 },
    ]);
    expect(ordered.map((record) => record.record_key)).toEqual(['a', 'b']);
  });

  it('ranks chapter read state after mappings', () => {
    expect(collectionRank('manga_provider_mappings')).toBeLessThan(
      collectionRank('chapter_read_state'),
    );
  });
});
