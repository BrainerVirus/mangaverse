// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookies: new Map<string, string>(),
}));

vi.mock('@tanstack/react-start/server', () => ({
  getCookie: (name: string) => mocks.cookies.get(name),
}));

vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({
    handler: (fn: (...args: never[]) => unknown) => fn,
  }),
}));

import { readLocaleServer, readOnboardingCookieServer } from '../onboarding-cookie-fn.js';
import { LOCALE_COOKIE } from '../../i18n/locale.js';
import { ONBOARDING_COOKIE } from '../onboarding-cookie.js';

beforeEach(() => {
  mocks.cookies.clear();
  delete process.env.MANGAVERSE_STATIC_SHELL;
});

afterEach(() => {
  delete process.env.MANGAVERSE_STATIC_SHELL;
});

describe('readLocaleServer', () => {
  it('static shell: always system, cookie never read', () => {
    process.env.MANGAVERSE_STATIC_SHELL = '1';
    mocks.cookies.set(LOCALE_COOKIE, 'es');

    expect(readLocaleServer()).toBe('system');
  });

  it('a stored Spanish locale resolves to Spanish', () => {
    mocks.cookies.set(LOCALE_COOKIE, 'es');
    expect(readLocaleServer()).toBe('es');
  });

  it('a stored English locale resolves to English', () => {
    mocks.cookies.set(LOCALE_COOKIE, 'en');
    expect(readLocaleServer()).toBe('en');
  });

  it('a stored new locale resolves to its canonical tag', () => {
    mocks.cookies.set(LOCALE_COOKIE, 'pt-BR');
    expect(readLocaleServer()).toBe('pt-BR');
  });

  it('an unknown stored locale falls back to English', () => {
    mocks.cookies.set(LOCALE_COOKIE, 'ar');
    expect(readLocaleServer()).toBe('en');
  });

  it('without a cookie it resolves to system', () => {
    expect(readLocaleServer()).toBe('system');
  });
});

describe('readOnboardingCookieServer', () => {
  it('static shell: always done so the prerendered shell is the app, never onboarding', () => {
    process.env.MANGAVERSE_STATIC_SHELL = '1';

    expect(readOnboardingCookieServer()).toBe('done');
    mocks.cookies.set(ONBOARDING_COOKIE, 'setup');
    expect(readOnboardingCookieServer()).toBe('done');
  });

  it('passes through the two known hint values', () => {
    mocks.cookies.set(ONBOARDING_COOKIE, 'done');
    expect(readOnboardingCookieServer()).toBe('done');

    mocks.cookies.set(ONBOARDING_COOKIE, 'setup');
    expect(readOnboardingCookieServer()).toBe('setup');
  });

  it('unknown or absent cookie values read as null', () => {
    expect(readOnboardingCookieServer()).toBeNull();

    mocks.cookies.set(ONBOARDING_COOKIE, 'banana');
    expect(readOnboardingCookieServer()).toBeNull();
  });
});
