import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { i18n as runtimeI18n } from '@/i18n/runtime';

/**
 * The owner's invite list as the browser sees it (contract: `docs/invite-admin.md`).
 *
 * Only the shapes the endpoint returns are mirrored here; the server module
 * (`invite-admin.server.ts`) is never imported into a client chunk.
 */
export type InviteeStatus = 'active' | 'invited' | 'disabled' | 'no_marker';

export interface Invitee {
  readonly userId: string;
  readonly email: string;
  readonly status: InviteeStatus;
  readonly hasSyncMarker: boolean;
  readonly gatewayDisabled: boolean | null;
  readonly lastSignInAt: string | null;
  readonly disabledAt: string | null;
}

export interface InviteeList {
  readonly invitees: readonly Invitee[];
  /** The signed-in owner's own user id (from the token's `sub`), or `null` when unreadable. */
  readonly selfId: string | null;
}

export type CodeRequestOutcome = 'sent' | 'rate_limited' | 'skipped' | 'not_configured';

/** The endpoint's stable error codes, plus `network` for a request that never got a reply. */
export type InviteAdminErrorCode =
  | 'invalid_email'
  | 'invalid_request'
  | 'not_found'
  | 'disabled'
  | 'not_disabled'
  | 'self'
  | 'confirmation_required'
  | 'rate_limited'
  | 'not_configured'
  | 'upstream'
  | 'network';

const STATUS_LABEL_DESCRIPTORS: Record<InviteeStatus, MessageDescriptor> = {
  active: msg({ id: 'sync.devices.active', message: 'Active' }),
  invited: msg({ id: 'invites.status.invited', message: 'Invited' }),
  disabled: msg({ id: 'invites.status.disabled', message: 'Disabled' }),
  no_marker: msg({ id: 'invites.status.noSync', message: 'No sync access' }),
};

/** The plain status word for one invitee row, in the active catalog. */
export function inviteStatusLabel(status: InviteeStatus, i18n: I18n = runtimeI18n): string {
  return i18n._(STATUS_LABEL_DESCRIPTORS[status]);
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trim and lowercase like the server does; `null` when the address cannot be one. */
export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > 254 || !EMAIL_SHAPE.test(email)) return null;
  return email;
}

/**
 * Plain copy for every failure. Each names the problem and the next step, and none
 * repeats an address, a code or a server message.
 */
const INVITE_ERROR_DESCRIPTORS: Record<InviteAdminErrorCode, MessageDescriptor> = {
  invalid_email: msg({
    id: 'invites.error.invalidEmail',
    message: 'Enter a valid email address, like reader@example.com.',
  }),
  invalid_request: msg({
    id: 'invites.error.invalidRequest',
    message: 'The server did not accept that request. Reload the page and try again.',
  }),
  not_found: msg({
    id: 'invites.error.notFound',
    message: 'That account no longer exists. Reload the page to refresh the list.',
  }),
  disabled: msg({
    id: 'invites.error.disabled',
    message: 'This account is disabled. Enable it before sending a code.',
  }),
  not_disabled: msg({
    id: 'invites.error.notDisabled',
    message: 'This account is not disabled. Reload the page to refresh the list.',
  }),
  self: msg({
    id: 'invites.error.self',
    message: 'You cannot disable or remove your own account.',
  }),
  confirmation_required: msg({
    id: 'invites.error.confirmationRequired',
    message: 'Type the account’s email exactly to confirm.',
  }),
  rate_limited: msg({
    id: 'invites.error.rateLimited',
    message: 'The email service is limiting sign-in codes. Try again later.',
  }),
  not_configured: msg({
    id: 'invites.error.notConfigured',
    message: 'Sending sign-in codes is not configured on this server.',
  }),
  upstream: msg({
    id: 'invites.error.upstream',
    message: 'The server could not finish that. Nothing was changed on this page; try again.',
  }),
  network: msg({
    id: 'invites.error.network',
    message: 'Could not reach the server. Check your connection and try again.',
  }),
};

/**
 * Plain copy for every failure. Each names the problem and the next step, and none
 * repeats an address, a code or a server message.
 */
export function inviteErrorMessage(code: InviteAdminErrorCode, i18n: I18n = runtimeI18n): string {
  return i18n._(INVITE_ERROR_DESCRIPTORS[code]);
}

/** The success line for an invite, by what happened to the sign-in code. */
export function inviteSentMessage(
  email: string,
  codeRequest: CodeRequestOutcome,
  i18n: I18n = runtimeI18n,
): string {
  switch (codeRequest) {
    case 'sent':
      return i18n._(
        msg({
          id: 'invites.sent.sent',
          message: `Invited ${email}. A sign-in code is on its way.`,
        }),
      );
    case 'rate_limited':
      return i18n._(
        msg({
          id: 'invites.sent.rateLimited',
          message: `Invited ${email}, but the email service is limiting codes. Use Resend later.`,
        }),
      );
    case 'not_configured':
      return i18n._(
        msg({
          id: 'invites.sent.notConfigured',
          message: `Invited ${email}. Sending codes is not configured, so no email was sent.`,
        }),
      );
    case 'skipped':
      return i18n._(
        msg({ id: 'invites.sent.skipped', message: `Invited ${email}. No code was sent.` }),
      );
  }
}

/** The success line for a resend. */
export function resendMessage(
  email: string,
  codeRequest: CodeRequestOutcome,
  i18n: I18n = runtimeI18n,
): string {
  switch (codeRequest) {
    case 'sent':
      return i18n._(
        msg({ id: 'invites.resend.sent', message: `Sent a new sign-in code to ${email}.` }),
      );
    case 'rate_limited':
      return i18n._(
        msg({
          id: 'invites.error.rateLimited',
          message: 'The email service is limiting sign-in codes. Try again later.',
        }),
      );
    case 'not_configured':
      return i18n._(
        msg({
          id: 'invites.error.notConfigured',
          message: 'Sending sign-in codes is not configured on this server.',
        }),
      );
    case 'skipped':
      return i18n._(msg({ id: 'invites.resend.skipped', message: 'No code was sent.' }));
  }
}
