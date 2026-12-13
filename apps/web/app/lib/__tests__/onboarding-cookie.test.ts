/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ONBOARDING_COOKIE, writeOnboardingCookie } from '../onboarding-cookie.js';

const realLocation = window.location;

afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  vi.unstubAllGlobals();
  document.cookie = `${ONBOARDING_COOKIE}=; Path=/; Max-Age=0`;
});

describe('writeOnboardingCookie', () => {
  it('writes the hint cookie without Secure on a plain http origin', () => {
    writeOnboardingCookie('done');

    expect(document.cookie).toContain(`${ONBOARDING_COOKIE}=done`);
    expect(document.cookie).not.toContain('Secure');
  });

  it('writes the setup hint over an existing value', () => {
    writeOnboardingCookie('done');
    writeOnboardingCookie('setup');

    expect(document.cookie).toContain(`${ONBOARDING_COOKIE}=setup`);
  });

  it('adds the Secure attribute on https origins', () => {
    const written: string[] = [];
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => '',
      set: (value: string) => {
        written.push(value);
      },
    });
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { protocol: 'https:' },
    });

    writeOnboardingCookie('done');

    expect(written).toEqual([
      `${ONBOARDING_COOKIE}=done; Path=/; Max-Age=31536000; SameSite=Lax; Secure`,
    ]);
  });

  it('without a document it returns silently instead of throwing', () => {
    vi.stubGlobal('document', undefined);

    expect(() => writeOnboardingCookie('done')).not.toThrow();
  });
});
