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
    expect(resolveSessionPrompt({ signedIn: true, refused: true, failure: 'expired' })).toBe(
      'expired',
    );
  });

  it('shows signed-out only when the web account is known signed out and a call refused', () => {
    expect(resolveSessionPrompt({ signedIn: false, refused: true, failure: undefined })).toBe(
      'signed-out',
    );
    expect(resolveSessionPrompt({ signedIn: false, refused: false, failure: undefined })).toBe(
      undefined,
    );
    expect(resolveSessionPrompt({ signedIn: true, refused: true, failure: undefined })).toBe(
      undefined,
    );
    expect(resolveSessionPrompt({ signedIn: undefined, refused: true, failure: undefined })).toBe(
      undefined,
    );
  });
});
