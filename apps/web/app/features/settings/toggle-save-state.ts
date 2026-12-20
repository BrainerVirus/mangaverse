import type { SaveState } from '@app/design-system';

/**
 * Save feedback for instant settings writes (switches, selects) that go through the coalesced
 * app-settings writer. A pending write maps to `idle`, never `saving`: an instant control must
 * not flash "Saving…" for a sub-300ms coalesced save (error-surfaces no-flash rule; the DS
 * instant-control contract). Only a failure (`error`, with Retry) or a settled success
 * (`saved`) surfaces. Cache-limit and DNS writes report through their own rows, so for those
 * fields this stays `idle` too.
 */
export function toggleSaveState(input: {
  readonly isError: boolean;
  readonly isSuccess: boolean;
  readonly field: 'cache' | 'dns' | 'clearanceHelper' | undefined;
}): SaveState {
  if (input.field === 'cache' || input.field === 'dns' || input.field === 'clearanceHelper') {
    return 'idle';
  }
  if (input.isError) return 'error';
  return input.isSuccess ? 'saved' : 'idle';
}
