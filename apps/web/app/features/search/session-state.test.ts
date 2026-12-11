import { describe, expect, it } from 'vitest';
import { classifySessionFailure, resolveSessionPrompt } from './session-state.js';

function withCause(code: string): Error {
  return new Error('Provider request failed.', { cause: { code, message: 'gone' } });
}

describe('classifySessionFailure', () => {
  it('reads the typed session-expired code through a rewrapped cause chain', () => {
    expect(classifySessionFailure(withCause('gateway.session-expired'))).toBe('expired');
    expect(classifySessionFailure(withCause('session-expired'))).toBe('expired');
  });

  it('reads a signed-out code as signed out, not expired', () => {
    expect(classifySessionFailure(withCause('gateway.signed-out'))).toBe('signed-out');
  });

  it('accepts the typed kind and details reason carriers', () => {
    expect(classifySessionFailure({ kind: 'session-expired' })).toBe('expired');
    expect(classifySessionFailure({ details: { reason: 'signed-out' } })).toBe('signed-out');
    expect(classifySessionFailure({ details: { sessionExpired: true } })).toBe('expired');
  });

  it('leaves an ordinary provider failure alone', () => {
    expect(classifySessionFailure(withCause('platform.io-failed'))).toBeUndefined();
    expect(classifySessionFailure(new Error('HTTP 503.'))).toBeUndefined();
    expect(classifySessionFailure(undefined)).toBeUndefined();
  });
});

describe('resolveSessionPrompt', () => {
  it('lets a typed outcome win over the stored account state', () => {
    expect(resolveSessionPrompt({ signedIn: true, failure: 'expired' })).toBe('expired');
    expect(resolveSessionPrompt({ signedIn: false, failure: 'expired' })).toBe('expired');
  });

  it('shows the signed-out prompt as soon as the web account is known signed out', () => {
    // The pages gate every provider read on this answer, so a refusal is never
    // the first signal; the stored state alone is enough (discover-pending-gate).
    expect(resolveSessionPrompt({ signedIn: false, failure: undefined })).toBe('signed-out');
    expect(resolveSessionPrompt({ signedIn: true, failure: undefined })).toBeUndefined();
    expect(resolveSessionPrompt({ signedIn: undefined, failure: undefined })).toBeUndefined();
  });
});
