import { describe, expect, it } from 'vitest';

import { toggleSaveState } from './toggle-save-state.js';

describe('toggleSaveState', () => {
  it('Given an instant write is pending, When the state is derived, Then it is idle (never a Saving flash)', () => {
    expect(toggleSaveState({ isError: false, isSuccess: false, field: undefined })).toBe('idle');
  });

  it('Given an instant write failed, Then the state is error so the row offers Retry', () => {
    expect(toggleSaveState({ isError: true, isSuccess: false, field: undefined })).toBe('error');
  });

  it('Given an instant write succeeded, Then the state is saved', () => {
    expect(toggleSaveState({ isError: false, isSuccess: true, field: undefined })).toBe('saved');
  });

  it('Given the cache or DNS field owns its row status, Then toggle rows stay idle in every outcome', () => {
    for (const field of ['cache', 'dns'] as const) {
      expect(toggleSaveState({ isError: true, isSuccess: false, field })).toBe('idle');
      expect(toggleSaveState({ isError: false, isSuccess: true, field })).toBe('idle');
      expect(toggleSaveState({ isError: false, isSuccess: false, field })).toBe('idle');
    }
  });
});
