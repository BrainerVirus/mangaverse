import { describe, expect, it } from 'vitest';
import { resetDecision, type ResetComparisonInput } from './reset.js';

function input(overrides: Partial<ResetComparisonInput>): ResetComparisonInput {
  return {
    localExists: true,
    everReachedServer: true,
    editedSinceLastSync: false,
    presentOnServer: false,
    ...overrides,
  };
}

describe('reset comparison', () => {
  it('keeps a deleted, unedited row deleted', () => {
    expect(resetDecision(input({ localExists: true, editedSinceLastSync: false }))).toBe(
      'keep-deleted',
    );
  });

  it('restores a deleted row that was edited locally', () => {
    expect(resetDecision(input({ localExists: true, editedSinceLastSync: true }))).toBe('restore');
  });

  it('uploads a row that never reached the server', () => {
    expect(
      resetDecision(
        input({ localExists: true, everReachedServer: false, editedSinceLastSync: false }),
      ),
    ).toBe('upload-new');
  });

  it('does nothing when the server still has the row', () => {
    expect(resetDecision(input({ presentOnServer: true }))).toBe('in-sync');
  });

  it('does nothing for a key with neither a local nor a synced row', () => {
    expect(
      resetDecision(
        input({ localExists: false, everReachedServer: false, presentOnServer: false }),
      ),
    ).toBe('in-sync');
  });

  it('does not resurrect a locally absent, previously synced row', () => {
    expect(resetDecision(input({ localExists: false, presentOnServer: false }))).toBe('in-sync');
  });
});
