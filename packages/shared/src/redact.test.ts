import { describe, expect, it } from 'vitest';

import { sanitizeLogDetails, sanitizeLogMessage } from './redact.js';

describe('sanitizeLogMessage', () => {
  it('redacts an unquoted value to the end of its line, so a multiword credential cannot leak', () => {
    expect(
      sanitizeLogMessage(
        'GET https://x.test/a?token=s3cret&page=2 with Bearer abc.def password=hunter2',
      ),
    ).toBe('GET https://x.test/a');
  });

  it.each([
    ['a bearer token', 'Bearer abc.def failed', 'Bearer [redacted] failed'],
    ['a bare password', 'password=hunter2', 'password=[redacted]'],
    ['a URL query', 'GET https://x.test/a?token=s3cret&page=2', 'GET https://x.test/a'],
  ])('redacts %s', (_name, input, expected) => {
    expect(sanitizeLogMessage(input)).toBe(expected);
  });

  it.each([
    ['a multiword password', 'password=SECRET FIRST', 'password=[redacted]'],
    ['a multiword token', 'token=abc.def extra', 'token=[redacted]'],
    ['a punctuation-heavy password', 'password=abc,def tail', 'password=[redacted]'],
    ['a form body', 'user=x&password=SECRET FIRST&c=d', 'user=x&password=[redacted]'],
    ['a line boundary', 'password=SECRET\nnext line', 'password=[redacted]\nnext line'],
    ['an empty value', 'password=', 'password='],
    ['an empty value before a newline', 'password=\nnext line', 'password=\nnext line'],
  ])('redacts a bare value to the end of its line for %s', (_name, input, expected) => {
    expect(sanitizeLogMessage(input)).toBe(expected);
  });

  it.each([
    ['password', 'password=[redacted] FIRST', 'password=[redacted]'],
    ['token', 'token=[redacted] extra', 'token=[redacted]'],
  ])('heals a stored %s placeholder on re-redaction', (_name, input, expected) => {
    expect(sanitizeLogMessage(input)).toBe(expected);
  });

  it('fails closed on prose after a sensitive bare key', () => {
    expect(sanitizeLogMessage('invalid token: expired, please sign in')).toBe(
      'invalid token: [redacted]',
    );
    expect(sanitizeLogMessage('session: restored from backup')).toBe('session: [redacted]');
  });

  it('redacts an unquoted JSON field value up to its comma', () => {
    expect(sanitizeLogMessage('{"token":abc def,"page":2}')).toBe(
      '{"token":"[redacted]","page":2}',
    );
  });

  it('replaces an unparseable URL', () => {
    expect(sanitizeLogMessage('see https://[bad')).toBe('see [url]');
  });

  it('is stable when applied twice', () => {
    const once = sanitizeLogMessage('token=s3cret Bearer abc https://x.test/a?b=c');
    expect(sanitizeLogMessage(once)).toBe(once);
  });

  it.each([
    ['spaces', '{"password":"SECRET FIRST SECOND"}', '{"password":"[redacted]"}'],
    ['escaped quotes', '{"password":"SECRET \\"FIRST\\" SECOND"}', '{"password":"[redacted]"}'],
    ['a trailing backslash', '{"token":"SECRET\\\\","page":2}', '{"token":"[redacted]","page":2}'],
    ['single quotes', "{'secret':'SECRET FIRST'}", "{'secret':'[redacted]'"],
    ['an unquoted key', 'password="SECRET FIRST" retried', 'password="[redacted]" retried'],
    ['a prefixed key', '{"client_secret":"SECRET FIRST"}', '{"client_secret":"[redacted]"}'],
    [
      'a JSON-encoded message',
      '{\\"password\\":\\"SECRET \\\\\\"FIRST\\\\\\" SECOND\\",\\"page\\":2}',
      '{\\"password\\":\\"[redacted]\\",\\"page\\":2}',
    ],
  ])('redacts a whole quoted value with %s', (_name, input, expected) => {
    expect(sanitizeLogMessage(input)).toBe(expected);
  });

  it('fails closed on an apostrophe inside a single-quoted value', () => {
    expect(sanitizeLogMessage("password='it's a secret'")).toBe("password='[redacted]'");
    expect(sanitizeLogMessage("password='it's a secret'\nnext line")).toBe("password='[redacted]'");
  });

  it('heals a stored quoted value whose tail leaked past its apostrophe', () => {
    const healed = sanitizeLogMessage("password='[redacted]'s a secret'");
    expect(healed).toBe("password='[redacted]'");
    expect(healed).not.toContain('a secret');
  });

  it('fails closed after a single-quoted value with any trailing text', () => {
    expect(sanitizeLogMessage("secret='abc' next")).toBe("secret='[redacted]'");
  });

  it('fails closed when the single-quoted tail starts at a separator or a space', () => {
    expect(sanitizeLogMessage("password='it',s a secret tail'")).toBe("password='[redacted]'");
    expect(sanitizeLogMessage("password='james' secret tail'")).toBe("password='[redacted]'");
    expect(sanitizeLogMessage("password='it',\"page\":SECRET_TAIL'")).toBe("password='[redacted]'");
    expect(sanitizeLogMessage("password='it'},SECRET_TAIL'")).toBe("password='[redacted]'");
    expect(sanitizeLogMessage("password='it', page: 2}")).toBe("password='[redacted]'");
    expect(sanitizeLogMessage("password='it's\nSECRET_TAIL'")).toBe("password='[redacted]'");
    expect(sanitizeLogMessage("password='it's\r\nSECRET_TAIL'")).toBe("password='[redacted]'");
  });

  it('fails closed on a single-quoted JSON object rather than trust its shape', () => {
    const redacted = sanitizeLogMessage("{'secret':'abc','page':2}");
    expect(redacted).toBe("{'secret':'[redacted]'");
    expect(redacted).not.toContain('abc');
    expect(redacted).not.toContain('page');
  });

  it('redacts a double-quoted value containing an apostrophe without failing closed', () => {
    expect(sanitizeLogMessage('password="it\'s a secret" next')).toBe('password="[redacted]" next');
  });

  it.each([
    [
      'a nested object',
      '{"Set-Cookie":{"nested":{"session":"SECRETNEST"},"other":"SECRETTAIL"},"page":2}',
      '{"Set-Cookie":"[redacted]","page":2}',
    ],
    [
      'braces inside strings',
      '{"cookie":{"a":"}","b":"SECRETTAIL"},"page":2}',
      '{"cookie":"[redacted]","page":2}',
    ],
    [
      'a nested array',
      '{"token":["SECRET",["]","SECRETTAIL"]],"page":2}',
      '{"token":"[redacted]","page":2}',
    ],
    [
      'an escaped object',
      '{\\"cookie\\":{\\"a\\":\\"}\\",\\"b\\":\\"SECRETTAIL\\"},\\"page\\":2}',
      '{\\"cookie\\":\\"[redacted]\\",\\"page\\":2}',
    ],
  ])('redacts a whole balanced value with %s', (_name, input, expected) => {
    expect(sanitizeLogMessage(input)).toBe(expected);
  });

  it.each([
    ['an unterminated string', '{"password":"SECRET FIRST'],
    ['an unterminated object', '{"cookie":{"a":"SECRET","b":"SECRETTAIL"'],
    ['mismatched brackets', '{"cookie":{"a":["SECRET"},"b":"SECRETTAIL"}'],
  ])('redacts to the end of the text after %s', (_name, input) => {
    const text = sanitizeLogMessage(input);
    expect(text).not.toContain('SECRET');
    expect(text).toContain('[redacted]');
  });

  it('keeps the fields around a redacted value', () => {
    expect(sanitizeLogMessage('{"page":2,"password":"a b","count":3}')).toBe(
      '{"page":2,"password":"[redacted]","count":3}',
    );
  });

  it.each([
    '{"password":"SECRET FIRST"}',
    '{"Set-Cookie":{"a":"SECRET"}}',
    '{\\"token\\":\\"SECRET FIRST\\"}',
    'password="SECRET FIRST"',
    'password=SECRET FIRST',
    'password=[redacted] FIRST',
    'Cookie: a=1; b=2',
    '{"token":123}',
  ])('is stable when applied twice to %s', (input) => {
    const once = sanitizeLogMessage(input);
    expect(sanitizeLogMessage(once)).toBe(once);
  });

  it('redacts a bare JWT that carries no key or Bearer prefix (#500)', () => {
    const jwt =
      'eyJhbGciOiJFUzI1NiIsImtpZCI6IngifQ.eyJzdWIiOiIxMjMiLCJleHAiOjF9.c2lnbmF0dXJlLXNpZ25hdHVyZQ';
    expect(sanitizeLogMessage(`refresh failed for ${jwt} (401)`)).toBe(
      'refresh failed for [redacted-jwt] (401)',
    );
  });

  // Valid JSON may carry whitespace before or after `{`, which base64url-encodes to a
  // prefix other than `eyJ`; the token is still a token.
  const segment = (json: string) =>
    btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const SIGNATURE = 'c2lnbmF0dXJlLXNpZ25hdHVyZS1zaWduYXR1cmU';

  it.each([
    [
      'whitespace inside both segments',
      '{ "alg": "ES256", "typ": "JWT" }',
      '{ "sub": "123", "exp": 1 }',
    ],
    ['a newline before each object', '\n{"alg":"HS256"}', '\n\t{"sub":"123"}'],
    ['padded segments', '{"alg":"ES256","kid":"k1"}', '{"sub":"12"}'],
  ])('redacts a JWT whose JSON has %s', (name, header, payload) => {
    const pad = name === 'padded segments';
    const encode = (json: string) => (pad ? btoa(json) : segment(json));
    const jwt = `${encode(header)}.${encode(payload)}.${SIGNATURE}`;
    expect(sanitizeLogMessage(`refresh failed for ${jwt} (401)`)).toBe(
      'refresh failed for [redacted-jwt] (401)',
    );
  });

  it('redacts a token-shaped value even if the decoded header is malformed JSON', () => {
    const jwt = `${segment(' { "alg": }')}.${segment('{"sub":"123"}')}.${SIGNATURE}`;
    expect(sanitizeLogMessage(`refresh failed for ${jwt} (401)`)).toBe(
      'refresh failed for [redacted-jwt] (401)',
    );
  });

  it.each([
    ['a version string', 'upgraded 1.2.3 to 10.20.30-beta.4'],
    [
      'a dotted hostname with long labels',
      'resolved cdn-edge-node.mangadexcdn.network-edge-cache-01',
    ],
    [
      'dotted hex hashes',
      'blob e1b2c3d4e5f6a7b8.deadbeefcafebabe.0123456789abcdef0123456789abcdef',
    ],
    ['a dotted file name', 'saved chapter_0001.page-000123.thumbnail-large-webp'],
  ])('keeps %s that only looks like three dotted segments', (_name, text) => {
    expect(sanitizeLogMessage(text)).toBe(text);
  });

  it('keeps dotted text that is not a JWT', () => {
    expect(sanitizeLogMessage('chapter 1.2.3 of eyJ-like.name')).toBe(
      'chapter 1.2.3 of eyJ-like.name',
    );
  });

  it.each([
    ['a plain code', 'Sign-in failed for code 482913', 'Sign-in failed for code [redacted-otp]'],
    [
      'a verification code with a colon',
      'verification code: 12345678',
      'verification code: [redacted-otp]',
    ],
    ['an OTP label', 'OTP 987654 expired', 'OTP [redacted-otp] expired'],
    ['a passcode', 'passcode is 123456', 'passcode is [redacted-otp]'],
    ['a PIN', 'PIN: 654321', 'PIN: [redacted-otp]'],
  ])('redacts a bare one-time code (%s, SEC-DATA-2)', (_name, input, expected) => {
    expect(sanitizeLogMessage(input)).toBe(expected);
  });

  it.each([
    [
      'an ordinary address',
      'user alice@example.com requested a code',
      'user [redacted-email] requested a code',
    ],
    [
      'a plus-tagged address',
      'contact bob+tag@mail.example.co.uk now',
      'contact [redacted-email] now',
    ],
    ['a dotted local part', 'first.last@example.org failed', '[redacted-email] failed'],
  ])('redacts an email address (%s, SEC-DATA-2)', (_name, input, expected) => {
    expect(sanitizeLogMessage(input)).toBe(expected);
  });

  it.each([
    [
      'a Supabase secret key',
      `sb_secret_${'ABCdef1234567890'} in message`,
      '[redacted-secret] in message',
    ],
    [
      'a Supabase personal token',
      `token sbp_${'0123456789abcdef0123456789abcdef01234567'} leaked`,
      'token [redacted-secret] leaked',
    ],
    [
      'an OpenAI project key',
      `sk-proj-${'AbCdEf0123456789abcdef'} was rejected`,
      '[redacted-secret] was rejected',
    ],
    ['a Stripe live key', `sk_live_${'51Habcdefghijklmnop'} found`, '[redacted-secret] found'],
    [
      'a GitHub token',
      `ghp_${'abcdefghijklmnopqrstuvwxyz0123456789'} pushed`,
      '[redacted-secret] pushed',
    ],
    ['a Slack token', `xoxb-${'123456789012-abcdefghij'} sent`, '[redacted-secret] sent'],
  ])('redacts a secret-prefixed token (%s, SEC-DATA-2)', (_name, input, expected) => {
    expect(sanitizeLogMessage(input)).toBe(expected);
  });

  it.each([
    ['a bare OTP', 'Sign-in failed for code 482913'],
    ['an email', 'user alice@example.com requested a code'],
    ['a secret-prefixed token', `sb_secret_${'ABCdef1234567890'} in message`],
    ['an invite code', `invite ${'9f'.repeat(32)}`],
  ])('is stable when applied twice to free-text secret %s', (_name, input) => {
    const once = sanitizeLogMessage(input);
    expect(sanitizeLogMessage(once)).toBe(once);
  });

  it('redacts a 64-hex invite code only in invite context (SEC-DATA-2)', () => {
    const code = '9f'.repeat(32);
    expect(sanitizeLogMessage(`invite ${code}`)).toBe('invite [redacted-invite]');
    expect(sanitizeLogMessage(`invitation: ${code}`)).toBe('invitation: [redacted-invite]');
  });

  it.each([
    ['an ordinary number', 'Downloaded 482913 bytes'],
    ['a longer ordinary number', 'processed 1234567 records'],
    ['a version string', 'upgraded 1.2.3 to 10.20.30-beta.4'],
    ['a chapter number', 'chapter 482913 of 500000'],
    ['a date and time', 'released 2026-12-09 at 10:20:30'],
    ['an order id', 'order 482913 and order id 12345678'],
    [
      'a dotted content hash',
      'blob e1b2c3d4e5f6a7b8.deadbeefcafebabe.0123456789abcdef0123456789abcdef',
    ],
    ['a generic 64-hex content hash', `content hash ${'a1'.repeat(32)}`],
    ['hyphenated words that contain sk-', 'the risk-free task-management disk-usage report'],
    ['a Python library that starts with sk-', 'sk-learn tutorial'],
    ['prose without an address', 'user @home near example.com'],
  ])('keeps %s intact (SEC-DATA-2 false positive)', (_name, text) => {
    expect(sanitizeLogMessage(text)).toBe(text);
  });

  it('does not treat ordinary words as credentials', () => {
    const text = 'author: Mina, monkey=banana, invalid token: ';
    expect(sanitizeLogMessage(text)).toBe(text);
  });

  it('truncates long text', () => {
    expect(sanitizeLogMessage('a'.repeat(500))).toHaveLength(300);
  });
});

describe('sanitizeLogDetails', () => {
  it('keeps only allowlisted primitives', () => {
    expect(
      sanitizeLogDetails({
        operation: 'search',
        count: 2,
        token: 's3cret',
        nested: { a: 1 },
        endpoint: 'https://x.test/a?key=abc',
      }),
    ).toEqual({ operation: 'search', count: 2, endpoint: 'https://x.test/a' });
    expect(sanitizeLogDetails(undefined)).toBeUndefined();
    expect(sanitizeLogDetails({ token: 's3cret' })).toBeUndefined();
  });

  it('keeps typed transport diagnostics and drops credentials', () => {
    expect(
      sanitizeLogDetails({
        errno: 'CERT_HAS_EXPIRED',
        address: '93.184.216.34',
        retryAfterMs: 25_000,
        authorization: 'Bearer secret',
      }),
    ).toEqual({
      errno: 'CERT_HAS_EXPIRED',
      address: '93.184.216.34',
      retryAfterMs: 25_000,
    });
  });
});
