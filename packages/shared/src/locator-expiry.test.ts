import { describe, expect, it } from 'vitest';

import {
  deriveLocatorExpiresAt,
  isLocatorExpired,
  LOCATOR_EXPIRY_MAX_TTL_MS,
  LOCATOR_EXPIRY_MIN_TTL_MS,
  parseLocatorExpiresAt,
} from './locator-expiry.js';

const NOW = Date.parse('2026-12-15T12:00:00.000Z');

describe('locator expiry derivation matrix', () => {
  it('prefers an explicit ISO-8601 response field over the conservative TTL', () => {
    expect(
      deriveLocatorExpiresAt({
        explicit: '2026-12-15T12:00:30.000Z',
        nowMs: NOW,
        ttlMs: 10 * 60_000,
      }),
    ).toBe('2026-12-15T12:00:30.000Z');
  });

  it('normalizes explicit epoch seconds and milliseconds to ISO UTC', () => {
    const seconds = NOW / 1000 + 45;
    expect(
      deriveLocatorExpiresAt({
        explicit: seconds,
        nowMs: NOW,
        ttlMs: 10 * 60_000,
      }),
    ).toBe('2026-12-15T12:00:45.000Z');
    expect(
      deriveLocatorExpiresAt({
        explicit: NOW + 45_000,
        nowMs: NOW,
        ttlMs: 10 * 60_000,
      }),
    ).toBe('2026-12-15T12:00:45.000Z');
  });

  it.each([
    ['absent', undefined],
    ['null', null],
    ['empty string', ''],
    ['malformed string', 'not-a-date'],
    ['non-finite number', Number.POSITIVE_INFINITY],
    ['negative number', -1],
    ['boolean', true],
  ])('falls back to the bounded TTL when the explicit signal is %s', (_label, explicit) => {
    expect(
      deriveLocatorExpiresAt({
        explicit,
        nowMs: NOW,
        ttlMs: 120_000,
        minTtlMs: 60_000,
        maxTtlMs: 900_000,
      }),
    ).toBe('2026-12-15T12:02:00.000Z');
  });

  it('clamps the TTL assumption to the provider bounds and the default bounds', () => {
    expect(
      deriveLocatorExpiresAt({ nowMs: NOW, ttlMs: 1, minTtlMs: 60_000, maxTtlMs: 600_000 }),
    ).toBe(new Date(NOW + 60_000).toISOString());
    expect(
      deriveLocatorExpiresAt({ nowMs: NOW, ttlMs: 9_000_000, minTtlMs: 60_000, maxTtlMs: 600_000 }),
    ).toBe(new Date(NOW + 600_000).toISOString());
    expect(deriveLocatorExpiresAt({ nowMs: NOW, ttlMs: 300_000 })).toBe(
      new Date(NOW + 300_000).toISOString(),
    );
    expect(deriveLocatorExpiresAt({ nowMs: NOW, ttlMs: Number.NaN })).toBe(
      new Date(NOW + LOCATOR_EXPIRY_MIN_TTL_MS).toISOString(),
    );
    expect(deriveLocatorExpiresAt({ nowMs: NOW, ttlMs: Number.MAX_SAFE_INTEGER })).toBe(
      new Date(NOW + LOCATOR_EXPIRY_MAX_TTL_MS).toISOString(),
    );
  });

  it('parses explicit formats only', () => {
    expect(parseLocatorExpiresAt('2026-12-15T12:00:00Z')).toBe('2026-12-15T12:00:00.000Z');
    expect(parseLocatorExpiresAt(NOW)).toBe('2026-12-15T12:00:00.000Z');
    expect(parseLocatorExpiresAt('x'.repeat(65))).toBeUndefined();
    expect(parseLocatorExpiresAt({})).toBeUndefined();
  });
});

describe('isLocatorExpired', () => {
  it('is false without a typed signal and before the expiry timestamp', () => {
    expect(isLocatorExpired(undefined, NOW)).toBe(false);
    expect(isLocatorExpired(new Date(NOW + 1).toISOString(), NOW)).toBe(false);
  });

  it('is true once the expiry timestamp is reached or when stored metadata is corrupt', () => {
    expect(isLocatorExpired(new Date(NOW).toISOString(), NOW)).toBe(true);
    expect(isLocatorExpired(new Date(NOW - 1).toISOString(), NOW)).toBe(true);
    expect(isLocatorExpired('not-a-timestamp', NOW)).toBe(true);
  });
});
