/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { rememberAccountResumeTarget, takeAccountResumeTarget } from '../account-resume.js';

const ACCOUNT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCOUNT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

beforeEach(() => {
  sessionStorage.clear();
});

describe('account resume target', () => {
  it('Given an expired session on a reader route, When the same account signs in, Then the route is handed back once', () => {
    rememberAccountResumeTarget(ACCOUNT_A, '/reader/dev-md-ch-1');
    expect(takeAccountResumeTarget(ACCOUNT_A)).toEqual({
      kind: 'match',
      path: '/reader/dev-md-ch-1',
    });
    // Consumed: a later hand-off cannot replay a stale route.
    expect(takeAccountResumeTarget(ACCOUNT_A)).toEqual({ kind: 'none' });
  });

  it('Given a stored route, When a different account signs in, Then it is reported and discarded', () => {
    rememberAccountResumeTarget(ACCOUNT_A, '/settings/app');
    expect(takeAccountResumeTarget(ACCOUNT_B)).toEqual({ kind: 'other-account' });
    // Not left behind for the rightful account either: the hand-off is one-shot.
    expect(takeAccountResumeTarget(ACCOUNT_A)).toEqual({ kind: 'none' });
  });

  it.each([
    ['an absolute URL', 'https://evil.test/steal'],
    ['a protocol-relative host', '//evil.test/steal'],
    ['a backslash variant', '/\\evil.test'],
    ['the landing itself', '/'],
    ['a control character', '/lib\nrary'],
    ['an empty path', ''],
  ])('never records %s', (_label, pathname) => {
    rememberAccountResumeTarget(ACCOUNT_A, pathname);
    expect(takeAccountResumeTarget(ACCOUNT_A)).toEqual({ kind: 'none' });
  });

  it('drops a malformed stored record instead of trusting it', () => {
    sessionStorage.setItem('mangaverse.account-resume.v1', 'no-separator');
    expect(takeAccountResumeTarget(ACCOUNT_A)).toEqual({ kind: 'none' });
    expect(sessionStorage.length).toBe(0);
  });

  it('refuses an unsafe path that was stored under the right account', () => {
    sessionStorage.setItem('mangaverse.account-resume.v1', `${ACCOUNT_A}\n//evil.test`);
    expect(takeAccountResumeTarget(ACCOUNT_A)).toEqual({ kind: 'none' });
  });

  it('cannot be scoped to an empty account', () => {
    rememberAccountResumeTarget('', '/library');
    expect(sessionStorage.length).toBe(0);
  });
});
