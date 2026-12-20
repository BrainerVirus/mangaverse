import { describe, expect, it } from 'vitest';
import {
  PROVIDER_CLEARANCE_LIMITS,
  detectProviderClearanceChallenge,
  providerClearanceRequirementSchema,
  validateProviderManifest,
  type ProviderClearanceRequirement,
} from './provider';

const challengeRequirement: ProviderClearanceRequirement = {
  kind: 'browser-session',
  challenge: {
    statuses: [403],
    bodyIncludesAny: ['Browser verification', 'Powered by POWBlock'],
  },
};

const validManifest = {
  id: 'demo',
  name: 'Demo Provider',
  version: '1.0.0',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['web', 'desktop'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

describe('detectProviderClearanceChallenge', () => {
  it('Given a declared status, When the response matches it, Then a challenge is detected without a body', () => {
    expect(detectProviderClearanceChallenge(challengeRequirement, { status: 403 })).toBe(true);
  });

  it('Given a phrase-only requirement, When an HTTP 200 body contains the phrase in any case, Then it is a challenge', () => {
    const phraseOnly: ProviderClearanceRequirement = {
      kind: 'browser-session',
      challenge: { bodyIncludesAny: ['Browser Verification', '/edge/challenge'] },
    };
    expect(
      detectProviderClearanceChallenge(phraseOnly, {
        status: 200,
        bodyText: '<html>Please complete the BROWSER VERIFICATION step</html>',
      }),
    ).toBe(true);
    expect(
      detectProviderClearanceChallenge(phraseOnly, {
        status: 403,
        bodyText: 'redirecting to /EDGE/CHALLENGE?next=/',
      }),
    ).toBe(true);
  });

  it('Given a requirement, When neither status nor body matches, Then it is not a challenge', () => {
    expect(
      detectProviderClearanceChallenge(challengeRequirement, {
        status: 500,
        bodyText: 'upstream exploded',
      }),
    ).toBe(false);
    expect(
      detectProviderClearanceChallenge(
        {
          kind: 'browser-session',
          challenge: { statuses: [503], bodyIncludesAny: ['Browser verification'] },
        },
        { status: 403, bodyText: 'ordinary forbidden page' },
      ),
    ).toBe(false);
    expect(detectProviderClearanceChallenge(challengeRequirement, { status: 200 })).toBe(false);
  });

  it('Given a status-only or phrase-only declaration, When only the other signal matches, Then no false positive fires', () => {
    const statusOnly: ProviderClearanceRequirement = {
      kind: 'browser-session',
      challenge: { statuses: [403] },
    };
    expect(
      detectProviderClearanceChallenge(statusOnly, {
        status: 200,
        bodyText: 'Powered by POWBlock',
      }),
    ).toBe(false);
    const phraseOnly: ProviderClearanceRequirement = {
      kind: 'browser-session',
      challenge: { bodyIncludesAny: ['Powered by POWBlock'] },
    };
    expect(detectProviderClearanceChallenge(phraseOnly, { status: 403, bodyText: '' })).toBe(false);
  });
});

describe('providerClearanceRequirementSchema', () => {
  it('accepts status-only, phrase-only and combined declarations', () => {
    for (const declaration of [
      challengeRequirement,
      { kind: 'browser-session', challenge: { statuses: [403, 503] } },
      {
        kind: 'browser-session',
        challenge: { bodyIncludesAny: ['Bot challenge not passed'] },
      },
    ]) {
      expect(providerClearanceRequirementSchema.safeParse(declaration).success).toBe(true);
    }
  });

  it.each([
    ['missing challenge signals', { kind: 'browser-session', challenge: {} }],
    ['empty challenge', { kind: 'browser-session', challenge: { statuses: [] } }],
    ['empty phrase list', { kind: 'browser-session', challenge: { bodyIncludesAny: [] } }],
    ['unknown kind', { kind: 'captcha-farm', challenge: { statuses: [403] } }],
    ['status below 300', { kind: 'browser-session', challenge: { statuses: [299] } }],
    ['status above 599', { kind: 'browser-session', challenge: { statuses: [600] } }],
    ['non-integer status', { kind: 'browser-session', challenge: { statuses: [403.5] } }],
    ['duplicate statuses', { kind: 'browser-session', challenge: { statuses: [403, 403] } }],
    [
      'too many statuses',
      {
        kind: 'browser-session',
        challenge: {
          statuses: Array.from(
            { length: PROVIDER_CLEARANCE_LIMITS.maxStatuses + 1 },
            (_unused, index) => 400 + index,
          ),
        },
      },
    ],
    [
      'whitespace-only phrase',
      { kind: 'browser-session', challenge: { bodyIncludesAny: ['   '] } },
    ],
    [
      'control character phrase',
      { kind: 'browser-session', challenge: { bodyIncludesAny: ['Browser\nverification'] } },
    ],
    [
      'oversized phrase',
      {
        kind: 'browser-session',
        challenge: {
          bodyIncludesAny: ['x'.repeat(PROVIDER_CLEARANCE_LIMITS.maxPhraseBytes + 1)],
        },
      },
    ],
    [
      'too many phrases',
      {
        kind: 'browser-session',
        challenge: {
          bodyIncludesAny: Array.from(
            { length: PROVIDER_CLEARANCE_LIMITS.maxPhrases + 1 },
            (_unused, index) => `phrase ${index}`,
          ),
        },
      },
    ],
    [
      'duplicate phrases case-insensitively',
      {
        kind: 'browser-session',
        challenge: { bodyIncludesAny: ['Browser verification', 'browser verification'] },
      },
    ],
    [
      'unknown field',
      {
        kind: 'browser-session',
        challenge: { statuses: [403], helper: 'flare' },
      },
    ],
  ])('rejects %s', (_label, input) => {
    expect(providerClearanceRequirementSchema.safeParse(input).success).toBe(false);
  });

  it('accepts a phrase at the exact byte bound and rejects one byte more', () => {
    const exact = 'x'.repeat(PROVIDER_CLEARANCE_LIMITS.maxPhraseBytes);
    expect(
      providerClearanceRequirementSchema.safeParse({
        kind: 'browser-session',
        challenge: { bodyIncludesAny: [exact] },
      }).success,
    ).toBe(true);
    expect(
      providerClearanceRequirementSchema.safeParse({
        kind: 'browser-session',
        challenge: { bodyIncludesAny: [`${exact}x`] },
      }).success,
    ).toBe(false);
  });
});

describe('manifest clearance field', () => {
  it('validates and preserves a declared clearance requirement', () => {
    const res = validateProviderManifest({ ...validManifest, clearance: challengeRequirement });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('expected valid manifest');
    expect(res.value.clearance).toEqual(challengeRequirement);
  });

  it('rejects a malformed clearance declaration', () => {
    expect(
      validateProviderManifest({
        ...validManifest,
        clearance: { kind: 'browser-session', challenge: {} },
      }).ok,
    ).toBe(false);
    expect(
      validateProviderManifest({
        ...validManifest,
        clearance: { kind: 'browser-session', challenge: { statuses: [200] } },
      }).ok,
    ).toBe(false);
  });
});
