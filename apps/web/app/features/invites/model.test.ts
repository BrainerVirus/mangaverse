import { describe, expect, it } from 'vitest';
import {
  inviteErrorMessage,
  inviteSentMessage,
  inviteStatusLabel,
  normalizeEmail,
  resendMessage,
  type InviteAdminErrorCode,
  type InviteeStatus,
} from './model.js';

describe('normalizeEmail', () => {
  it('trims and lowercases a valid address', () => {
    expect(normalizeEmail('  Reader@Example.Test ')).toBe('reader@example.test');
    expect(normalizeEmail('a.b+tag@sub.example.co')).toBe('a.b+tag@sub.example.co');
  });

  it('rejects empty and whitespace-only input', () => {
    expect(normalizeEmail('')).toBeNull();
    expect(normalizeEmail('   ')).toBeNull();
  });

  it('rejects addresses without a local part, @, or a dotted domain', () => {
    expect(normalizeEmail('no-at-sign')).toBeNull();
    expect(normalizeEmail('@example.test')).toBeNull();
    expect(normalizeEmail('reader@')).toBeNull();
    expect(normalizeEmail('reader@localhost')).toBeNull();
    expect(normalizeEmail('reader @example.test')).toBeNull();
    expect(normalizeEmail('reader@exam ple.test')).toBeNull();
  });

  it('rejects an address longer than 254 characters', () => {
    const tooLong = `${'a'.repeat(243)}@example.test`;
    expect(tooLong.length).toBeGreaterThan(254);
    expect(normalizeEmail(tooLong)).toBeNull();
    const atLimit = `${'a'.repeat(241)}@example.test`;
    expect(atLimit).toHaveLength(254);
    expect(normalizeEmail(atLimit)).toBe(atLimit);
  });
});

describe('inviteErrorMessage', () => {
  it('gives plain next-step copy for every stable code', () => {
    const expectations: Record<InviteAdminErrorCode, string> = {
      invalid_email: 'Enter a valid email address, like reader@example.com.',
      invalid_request: 'The server did not accept that request. Reload the page and try again.',
      not_found: 'That account no longer exists. Reload the page to refresh the list.',
      disabled: 'This account is disabled. Enable it before sending a code.',
      not_disabled: 'This account is not disabled. Reload the page to refresh the list.',
      self: 'You cannot disable or remove your own account.',
      confirmation_required: 'Type the account’s email exactly to confirm.',
      rate_limited: 'The email service is limiting sign-in codes. Try again later.',
      not_configured: 'Sending sign-in codes is not configured on this server.',
      upstream: 'The server could not finish that. Nothing was changed on this page; try again.',
      network: 'Could not reach the server. Check your connection and try again.',
    };

    for (const [code, message] of Object.entries(expectations)) {
      expect(inviteErrorMessage(code as InviteAdminErrorCode)).toBe(message);
    }
  });
});

describe('invite and resend success messages', () => {
  it('inviteSentMessage reflects what happened to the code', () => {
    expect(inviteSentMessage('reader@example.test', 'sent')).toBe(
      'Invited reader@example.test. A sign-in code is on its way.',
    );
    expect(inviteSentMessage('reader@example.test', 'rate_limited')).toBe(
      'Invited reader@example.test, but the email service is limiting codes. Use Resend later.',
    );
    expect(inviteSentMessage('reader@example.test', 'not_configured')).toBe(
      'Invited reader@example.test. Sending codes is not configured, so no email was sent.',
    );
    expect(inviteSentMessage('reader@example.test', 'skipped')).toBe(
      'Invited reader@example.test. No code was sent.',
    );
  });

  it('resendMessage reflects what happened to the code', () => {
    expect(resendMessage('reader@example.test', 'sent')).toBe(
      'Sent a new sign-in code to reader@example.test.',
    );
    expect(resendMessage('reader@example.test', 'rate_limited')).toBe(
      'The email service is limiting sign-in codes. Try again later.',
    );
    expect(resendMessage('reader@example.test', 'not_configured')).toBe(
      'Sending sign-in codes is not configured on this server.',
    );
    expect(resendMessage('reader@example.test', 'skipped')).toBe('No code was sent.');
  });

  it('status labels are the plain words the list shows', () => {
    const statuses: InviteeStatus[] = ['active', 'invited', 'disabled', 'no_marker'];
    expect(
      Object.fromEntries(statuses.map((status) => [status, inviteStatusLabel(status)])),
    ).toEqual({
      active: 'Active',
      invited: 'Invited',
      disabled: 'Disabled',
      no_marker: 'No sync access',
    });
  });
});
