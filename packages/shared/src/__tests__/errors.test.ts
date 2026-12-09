import { describe, expect, it } from 'vitest';
import { classifyAppError, errorMessage, failureLogText } from '../errors.js';

describe('failureLogText', () => {
  it('logs a rewrapped HTTP status once, not once per wrapper', () => {
    const typed = { code: 'extensions.sdk.request.http_error', message: 'HTTP 403.' };
    const wrapped = Object.assign(new Error('HTTP 403.', { cause: typed }), {
      providerId: 'mangadex',
    });
    expect(failureLogText(classifyAppError(wrapped))).toBe('HTTP 403.');
  });

  it('keeps genuinely different cause messages', () => {
    const typed = { code: 'extensions.sdk.request.http_error', message: 'HTTP 403.' };
    const wrapped = Object.assign(new Error('Provider request failed.', { cause: typed }), {
      providerId: 'mangadex',
    });
    expect(failureLogText(classifyAppError(wrapped))).toBe('Provider request failed. HTTP 403.');
  });
});

describe('errorMessage', () => {
  it('uses an Error message', () => {
    expect(errorMessage(new Error('Provider timed out.'), 'Fallback copy.')).toBe(
      'Provider timed out.',
    );
  });

  it('prefers a serialized object message only when the caller opts in', () => {
    // IPC and provider adapters rethrow plain objects; the provider log trusts
    // them, the queue and UI sites keep their own copy.
    const serialized = { message: 'from the provider' };
    expect(errorMessage(serialized, 'Fallback copy.')).toBe('Fallback copy.');
    expect(errorMessage(serialized, 'Fallback copy.', { acceptSerializedMessage: true })).toBe(
      'from the provider',
    );
  });

  it('falls back for a missing, empty or whitespace-only message', () => {
    expect(errorMessage(undefined, 'Fallback copy.')).toBe('Fallback copy.');
    expect(errorMessage('boom', 'Fallback copy.')).toBe('Fallback copy.');
    expect(errorMessage({}, 'Fallback copy.')).toBe('Fallback copy.');
    expect(errorMessage(new Error(''), 'Fallback copy.')).toBe('Fallback copy.');
    expect(errorMessage(new Error('   '), 'Fallback copy.')).toBe('Fallback copy.');
  });
});
