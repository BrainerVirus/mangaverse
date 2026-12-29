import { describe, expect, it } from 'vitest';
import {
  UserFacingError,
  classifyAppError,
  errorMessage,
  failureLogText,
  isCancellationError,
  networkCausePhrase,
  rateLimitFailureOf,
  redactedFailureSummary,
  type NetworkCause,
} from '../errors.js';
import { createAppError } from '../result.js';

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

describe('classifyAppError kinds', () => {
  it.each([
    // [thrown, online, code, retryable]
    [{ code: 'data-host.crashed', message: 'host died' }, undefined, 'outcome-unknown', false],
    [{ code: 'DATA-HOST.CRASHED', message: 'host died' }, undefined, 'outcome-unknown', false],
    [
      Object.assign(new Error('no space'), { name: 'QuotaExceededError' }),
      undefined,
      'storage-full',
      true,
    ],
    [new Error('SQLITE_FULL: database or disk is full'), undefined, 'storage-full', true],
    [new Error('ENOSPC: no space left on device'), undefined, 'storage-full', true],
    [{ status: 429, message: 'slow down' }, undefined, 'rate-limited', true],
    [new Error('Too Many Requests'), undefined, 'rate-limited', true],
    [new Error('rate-limit exceeded'), undefined, 'rate-limited', true],
    [{ status: 404, message: 'missing' }, undefined, 'not-found', false],
    [{ code: 'extensions.manga.not_found', message: 'gone' }, undefined, 'not-found', false],
    [{ code: 'network.dns-failed', message: 'nxdomain' }, undefined, 'provider-unavailable', true],
    [{ code: 'network.dns-failed', message: 'nxdomain' }, false, 'offline', true],
    [new Error('Failed to fetch'), undefined, 'provider-unavailable', true],
    [new Error('Network request failed'), false, 'offline', true],
    [new Error('Load failed'), undefined, 'provider-unavailable', true],
    [{ status: 500, message: 'boom' }, undefined, 'provider-unavailable', true],
    [{ status: 418, message: 'teapot' }, undefined, 'provider-unavailable', true],
    [
      Object.assign(new Error('took forever'), { name: 'TimeoutError' }),
      undefined,
      'provider-unavailable',
      true,
    ],
    [
      { code: 'extensions.sdk.request.failed', message: 'upstream' },
      undefined,
      'provider-unavailable',
      true,
    ],
    [new Error('provider blew up'), undefined, 'provider-unavailable', true],
    [new Error('the request timed out'), undefined, 'provider-unavailable', true],
    [new Error('HTTP 503 from upstream'), undefined, 'provider-unavailable', true],
    [{ code: 'db.query.failed', message: 'query' }, undefined, 'database', true],
    [new Error('no such table: manga'), undefined, 'database', true],
    [new Error('constraint failed: unique'), undefined, 'database', true],
    [new Error('something entirely different'), undefined, 'unexpected', true],
    ['a thrown string', undefined, 'unexpected', true],
    [42, undefined, 'unexpected', true],
    [null, undefined, 'unexpected', true],
    [undefined, undefined, 'unexpected', true],
  ] as const)('classifies %j (online=%s) as %s retryable=%s', (thrown, online, code, retryable) => {
    const result = classifyAppError(thrown, online === undefined ? {} : { online });
    expect(result.code).toBe(code);
    expect(result.retryable).toBe(retryable);
    expect(result.cause).toBe(thrown);
  });

  it('reads a thrown string through the network-text rule', () => {
    expect(classifyAppError('failed to fetch').code).toBe('provider-unavailable');
    expect(classifyAppError('failed to fetch', { online: false })).toMatchObject({
      code: 'offline',
      networkCause: 'offline',
    });
  });

  it('gives earlier kinds precedence over later ones', () => {
    // A crashed data host outranks even a quota-looking message.
    expect(classifyAppError({ code: 'data-host.crashed', message: 'quota sqlite_full' }).code).toBe(
      'outcome-unknown',
    );
    // A 404 stays not-found even when it arrives as a network http-status.
    expect(classifyAppError({ code: 'network.http-status', status: 404 }).code).toBe('not-found');
    // A rate-limit status outranks the generic network-code rule.
    expect(classifyAppError({ code: 'network.timeout', status: 429 }).code).toBe('rate-limited');
    // Provider text outranks database text.
    expect(classifyAppError(new Error('provider said the database is down')).code).toBe(
      'provider-unavailable',
    );
  });

  it('walks the cause chain and stops at the depth cap', () => {
    const typed = { code: 'network.dns-failed', message: 'nxdomain' };
    const inside = new Error('outer', { cause: new Error('middle', { cause: typed }) });
    expect(classifyAppError(inside)).toMatchObject({
      code: 'provider-unavailable',
      networkCause: 'dns',
    });

    // Five plain wrappers push the typed code past MAX_CAUSE_DEPTH (=5 reads).
    let deep: unknown = typed;
    for (let index = 0; index < 5; index += 1) deep = new Error(`wrap ${index}`, { cause: deep });
    expect(classifyAppError(deep).code).toBe('unexpected');

    // A self-referential cause terminates instead of looping.
    const cyclic = new Error('loop') as Error & { cause?: unknown };
    cyclic.cause = cyclic;
    expect(classifyAppError(cyclic).code).toBe('unexpected');
  });

  it('finds a string cause at the end of the chain', () => {
    const wrapped = new Error('save failed', { cause: 'sqlite: no such column' });
    expect(classifyAppError(wrapped).code).toBe('database');
  });

  it('reads status from details and ignores a string status', () => {
    expect(classifyAppError({ message: 'upstream', details: { status: 503 } })).toMatchObject({
      code: 'provider-unavailable',
      networkCause: 'server',
    });
    expect(classifyAppError({ status: '503', message: 'weird' }).code).toBe('unexpected');
    expect(classifyAppError({ message: 'weird', details: 'not-an-object' }).code).toBe(
      'unexpected',
    );
  });

  it('propagates the first providerId found in the chain', () => {
    const cause = Object.assign(new Error('HTTP 500'), { providerId: 'cause-provider' });
    const wrapped = Object.assign(new Error('HTTP 500', { cause }), {
      providerId: 'outer-provider',
    });
    expect(classifyAppError(wrapped).providerId).toBe('outer-provider');
    expect(classifyAppError(cause).providerId).toBe('cause-provider');
    expect(classifyAppError(new Error('plain')).providerId).toBeUndefined();
  });
});

describe('classifyAppError copy and network causes', () => {
  it.each([
    [
      'network.dns-failed',
      'dns',
      "Can't reach the source. Your network or DNS may be blocking it.",
    ],
    ['network.timeout', 'timeout', 'The source took too long to respond.'],
    ['network.connect-refused', 'refused', 'The connection was refused or dropped.'],
    ['network.reset', 'reset', 'The connection was refused or dropped.'],
    ['network.tls', 'tls', 'The secure connection failed.'],
    ['network.blocked-address', 'blocked', 'This network is blocking the source.'],
    ['network.blocked-url', 'blocked', 'This network is blocking the source.'],
    ['network.http-status', 'unknown', "The source isn't responding. Try again in a moment."],
  ] as const)('maps %s to cause %s with its own copy', (code, cause, message) => {
    const result = classifyAppError({
      code,
      message: 'raw provider text with https://secret.example/token',
    });
    expect(result).toMatchObject({ code: 'provider-unavailable', networkCause: cause, message });
    expect(result.message).not.toContain('secret');
  });

  it.each([
    [403, 'blocked', 'This network is blocking the source.'],
    [429, 'rate-limited', 'The source is limiting requests. Wait a moment and try again.'],
    [500, 'server', 'The source had a problem.'],
    [503, 'server', 'The source had a problem.'],
    [400, 'unknown', "The source isn't responding. Try again in a moment."],
  ] as const)('maps status %s to cause %s', (status, cause, message) => {
    expect(classifyAppError({ status, message: 'upstream failed' })).toMatchObject({
      networkCause: cause,
      message,
    });
  });

  it('gives a typed transport code precedence over an attached status', () => {
    expect(
      classifyAppError({ code: 'network.dns-failed', status: 503, message: 'nxdomain' }),
    ).toMatchObject({ networkCause: 'dns' });
  });

  it('does not invent a cause for a generic provider failure without a typed signal', () => {
    const result = classifyAppError(new Error('provider timeout'));
    expect(result.code).toBe('provider-unavailable');
    expect(result.networkCause).toBeUndefined();
    expect(result.message).toBe("The source isn't responding. Try again in a moment.");
  });

  it('lets offline win the cause even for a 429, without changing its kind', () => {
    const result = classifyAppError({ status: 429, message: 'slow down' }, { online: false });
    expect(result).toMatchObject({
      code: 'rate-limited',
      networkCause: 'offline',
      message: "You're offline. Reconnect and try again.",
    });
  });

  it.each([
    [
      { code: 'data-host.crashed' },
      'The local library restarted, so this change may or may not have been saved. Check before doing it again.',
    ],
    [new Error('disk is full'), 'This device is out of storage. Free some space and try again.'],
    [{ status: 404 }, "We couldn't find that."],
    [new Error('no such table: x'), "The local library couldn't be read or saved. Try again."],
    [new Error('mystery'), 'Something went wrong. Try again.'],
  ] as const)('uses the generic copy for %j', (thrown, message) => {
    expect(classifyAppError(thrown).message).toBe(message);
  });

  it('applies fallbackMessage only to an unexpected failure', () => {
    expect(
      classifyAppError(new Error('mystery'), { fallbackMessage: 'Could not save.' }),
    ).toMatchObject({
      code: 'unexpected',
      message: 'Could not save.',
    });
    expect(
      classifyAppError(new Error('disk is full'), { fallbackMessage: 'Could not save.' }).message,
    ).toBe('This device is out of storage. Free some space and try again.');
  });

  it('marks only its own generic copy as the default message', () => {
    expect(classifyAppError(new Error('disk is full')).defaultMessage).toBe(true);
    expect(
      classifyAppError(new Error('disk is full'), { fallbackMessage: 'Could not save.' })
        .defaultMessage,
    ).toBe(true);
    expect(
      classifyAppError({ code: 'network.tls', status: 503 }, { online: true }).defaultMessage,
    ).toBe(true);
    expect(
      classifyAppError(new Error('mystery'), { fallbackMessage: 'Could not save.' }).defaultMessage,
    ).toBe(false);
    expect(classifyAppError(new UserFacingError('Friendly copy.')).defaultMessage).toBe(false);
  });

  it('returns an already-classified failure untouched, whatever the new context', () => {
    const first = classifyAppError(new Error('mystery'));
    expect(classifyAppError(first, { fallbackMessage: 'Other copy.', online: false })).toBe(first);
  });

  it('extracts timeout and reset causes from recipe transport details and rpc timeouts', () => {
    expect(
      classifyAppError(
        createAppError({
          code: 'extensions.recipe.transport.failed',
          message: 'Recipe request failed: extensions.sdk.request.timeout.',
          details: { transport: 'extensions.sdk.request.timeout' },
        }),
      ),
    ).toMatchObject({ code: 'provider-unavailable', networkCause: 'timeout' });
    expect(
      classifyAppError(
        createAppError({
          code: 'extensions.recipe.transport.failed',
          message: 'Recipe request failed: network.reset.',
          details: { transport: 'network.reset' },
        }),
      ),
    ).toMatchObject({ code: 'provider-unavailable', networkCause: 'reset' });
    expect(
      classifyAppError(
        createAppError({
          code: 'extensions.recipe.rpc.timeout',
          message: 'The recipe runtime did not finish in time.',
        }),
      ),
    ).toMatchObject({ code: 'provider-unavailable', networkCause: 'timeout' });
    expect(
      classifyAppError(Object.assign(new Error('timeout'), { name: 'TimeoutError' })),
    ).toMatchObject({ code: 'provider-unavailable', networkCause: 'timeout' });
  });
});

describe('rate-limit attribution', () => {
  it('classifies a gateway quota 429 and keeps its scope and horizon', () => {
    const error = createAppError({
      code: 'platform.gateway-refused',
      message: 'Your shared gateway allowance is used up. Try again in 15s.',
      details: {
        status: 429,
        gatewayError: 'rate_limited',
        source: 'gateway_quota',
        scope: 'user_rate',
        host: 'api.mangadex.org',
        endpoint: 'api.mangadex.org/manga',
        retryAfterMs: 15_000,
        retryAfterSeconds: 15,
      },
    });
    const classified = classifyAppError(error);
    expect(classified.code).toBe('rate-limited');
    expect(classified.networkCause).toBe('rate-limited');
    expect(classified.rateLimit).toEqual({
      source: 'gateway_quota',
      scope: 'user_rate',
      retryAfterMs: 15_000,
      retryAfterSeconds: 15,
    });
    expect(rateLimitFailureOf(new Error('wrapped', { cause: error }))).toEqual(
      classified.rateLimit,
    );
  });

  it('classifies an upstream MangaDex park as upstream, not gateway quota', () => {
    const wrapped = new Error('Provider request failed.', {
      cause: createAppError({
        code: 'platform.gateway-refused',
        message: 'MangaDex is limiting requests.',
        details: {
          status: 429,
          gatewayError: 'rate_limited',
          source: 'upstream_mangadex',
          scope: 'endpoint_parked',
          retryAfterSeconds: 30,
        },
      }),
    });
    expect(classifyAppError(wrapped)).toMatchObject({
      code: 'rate-limited',
      rateLimit: {
        source: 'upstream_mangadex',
        scope: 'endpoint_parked',
        retryAfterSeconds: 30,
        retryAfterMs: 30_000,
      },
    });
  });

  it('treats the 503 budget refusal as rate-limited gateway quota', () => {
    const classified = classifyAppError(
      createAppError({
        code: 'platform.gateway-refused',
        message: 'The shared gateway is at its limit right now. Try again in 45s.',
        details: {
          status: 503,
          gatewayError: 'budget_reached',
          source: 'gateway_quota',
          scope: 'budget',
          retryAfterSeconds: 45,
        },
      }),
    );
    expect(classified).toMatchObject({
      code: 'rate-limited',
      networkCause: 'rate-limited',
      rateLimit: {
        source: 'gateway_quota',
        scope: 'budget',
        retryAfterSeconds: 45,
        retryAfterMs: 45_000,
      },
    });
  });

  it('leaves ordinary failures without rate-limit attribution', () => {
    expect(classifyAppError(new Error('database is down')).rateLimit).toBeUndefined();
    expect(rateLimitFailureOf({ status: 503, message: 'unavailable' })).toBeUndefined();
  });
});

describe('UserFacingError', () => {
  it('keeps its own copy and kind through classification', () => {
    const error = new UserFacingError('Saved just now.', { kind: 'database' });
    expect(error.name).toBe('UserFacingError');
    expect(classifyAppError(error)).toMatchObject({
      code: 'database',
      message: 'Saved just now.',
      retryable: true,
    });
  });

  it('defaults to unexpected and carries the underlying cause', () => {
    const cause = new Error('raw sqlite detail');
    const error = new UserFacingError('Could not save.', { cause });
    expect(error.kind).toBe('unexpected');
    expect(error.cause).toBe(cause);
    expect(new UserFacingError('plain').cause).toBeUndefined();
  });

  it('still gets a network cause from a typed cause chain', () => {
    const error = new UserFacingError('Source unreachable.', {
      kind: 'provider-unavailable',
      cause: { code: 'network.tls', message: 'handshake failed' },
    });
    expect(classifyAppError(error)).toMatchObject({
      code: 'provider-unavailable',
      networkCause: 'tls',
      message: 'Source unreachable.',
    });
  });
});

describe('networkCausePhrase', () => {
  it.each([
    ['offline', "you're offline"],
    ['dns', 'network or DNS'],
    ['timeout', 'the source timed out'],
    ['refused', 'the connection was refused'],
    ['reset', 'the connection was refused'],
    ['tls', 'the secure connection failed'],
    ['rate-limited', 'the source is rate limiting requests'],
    ['server', 'the source returned an error'],
    ['blocked', 'the network is blocking it'],
    ['unknown', 'the source did not respond'],
  ] as const)('phrases %s as %j', (cause: NetworkCause, phrase) => {
    expect(networkCausePhrase(cause)).toBe(phrase);
  });
});

describe('redactedFailureSummary', () => {
  it('summarizes cause and code without any raw provider text', () => {
    const failure = classifyAppError({
      code: 'network.dns-failed',
      message: 'GET https://user:token@secret.example/path failed with ENOTFOUND',
    });
    const summary = redactedFailureSummary(failure);
    expect(summary).toBe('Cause: dns · Code: provider-unavailable');
    expect(summary).not.toContain('secret');
    expect(summary).not.toContain('token');
  });

  it('appends a status read from the cause chain', () => {
    const failure = classifyAppError({
      status: 403,
      message: 'forbidden at https://secret.example',
    });
    expect(redactedFailureSummary(failure)).toBe(
      'Cause: blocked · Code: provider-unavailable · Status: 403',
    );

    const fromDetails = classifyAppError({ message: 'upstream', details: { status: 502 } });
    expect(redactedFailureSummary(fromDetails)).toBe(
      'Cause: server error · Code: provider-unavailable · Status: 502',
    );
  });

  it.each([
    [{ code: 'network.reset' }, 'Cause: connection reset · Code: provider-unavailable'],
    [{ code: 'network.timeout' }, 'Cause: timeout · Code: provider-unavailable'],
    [{ code: 'network.tls' }, 'Cause: tls · Code: provider-unavailable'],
    [{ status: 429 }, 'Cause: rate limited · Code: rate-limited · Status: 429'],
    [new Error('mystery'), 'Cause: unknown · Code: unexpected'],
  ] as const)('labels %j as %j', (thrown, expected) => {
    expect(redactedFailureSummary(classifyAppError(thrown))).toBe(expected);
  });
});

describe('isCancellationError', () => {
  it.each([
    [Object.assign(new Error('stop'), { name: 'AbortError' }), true],
    [Object.assign(new Error('stop'), { name: 'CancelledError' }), true],
    [{ name: 'AbortError' }, true],
    [
      { code: 'extensions.recipe.rpc.cancelled', message: 'The recipe request was cancelled.' },
      true,
    ],
    [{ code: 'extensions.sdk.request.aborted', message: 'Request was aborted.' }, true],
    [{ code: 'network.cancelled', message: 'The request was cancelled.' }, true],
    [{ code: 'platform.cancelled', message: 'The provider request was cancelled.' }, true],
    [
      {
        code: 'extensions.sdk.ratelimit.blocked',
        message: 'Aborted while waiting.',
        details: { aborted: true },
      },
      true,
    ],
    [
      {
        code: 'extensions.sdk.ratelimit.blocked',
        message: 'Rate limited.',
        details: { retryAfterMs: 5_000 },
      },
      false,
    ],
    [
      new Error('The recipe request was cancelled.', {
        cause: {
          code: 'extensions.recipe.rpc.cancelled',
          message: 'The recipe request was cancelled.',
        },
      }),
      true,
    ],
    [
      {
        code: 'extensions.recipe.transport.failed',
        message: 'Recipe request failed.',
        details: { transport: 'extensions.sdk.request.aborted' },
      },
      true,
    ],
    [new Error('stop'), false],
    [{ name: 'TimeoutError' }, false],
    [{}, false],
    [null, false],
    [undefined, false],
    ['AbortError', false],
    [42, false],
  ] as const)('%j -> %s', (thrown, expected) => {
    expect(isCancellationError(thrown)).toBe(expected);
  });
});

describe('failureLogText fallbacks', () => {
  it('falls back to the classified copy when the cause carried no text', () => {
    expect(failureLogText(classifyAppError(42))).toBe('Something went wrong. Try again.');
    expect(failureLogText(classifyAppError(new UserFacingError('Friendly copy.')))).toBe(
      'Friendly copy.',
    );
  });

  it('joins a string cause into the log text', () => {
    const failure = classifyAppError(new Error('save failed', { cause: 'disk gone' }));
    expect(failureLogText(failure)).toBe('save failed disk gone');
  });
});
