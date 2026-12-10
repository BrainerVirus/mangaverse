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

export const STATUS_LABEL: Record<InviteeStatus, string> = {
  active: 'Active',
  invited: 'Invited',
  disabled: 'Disabled',
  no_marker: 'No sync access',
};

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
export function inviteErrorMessage(code: InviteAdminErrorCode): string {
  switch (code) {
    case 'invalid_email':
      return 'Enter a valid email address, like reader@example.com.';
    case 'invalid_request':
      return 'The server did not accept that request. Reload the page and try again.';
    case 'not_found':
      return 'That account no longer exists. Reload the page to refresh the list.';
    case 'disabled':
      return 'This account is disabled. Enable it before sending a code.';
    case 'not_disabled':
      return 'This account is not disabled. Reload the page to refresh the list.';
    case 'self':
      return 'You cannot disable or remove your own account.';
    case 'confirmation_required':
      return 'Type the account’s email exactly to confirm.';
    case 'rate_limited':
      return 'The email service is limiting sign-in codes. Try again later.';
    case 'not_configured':
      return 'Sending sign-in codes is not configured on this server.';
    case 'upstream':
      return 'The server could not finish that. Nothing was changed on this page; try again.';
    case 'network':
      return 'Could not reach the server. Check your connection and try again.';
  }
}

/** The success line for an invite, by what happened to the sign-in code. */
export function inviteSentMessage(email: string, codeRequest: CodeRequestOutcome): string {
  switch (codeRequest) {
    case 'sent':
      return `Invited ${email}. A sign-in code is on its way.`;
    case 'rate_limited':
      return `Invited ${email}, but the email service is limiting codes. Use Resend later.`;
    case 'not_configured':
      return `Invited ${email}. Sending codes is not configured, so no email was sent.`;
    case 'skipped':
      return `Invited ${email}. No code was sent.`;
  }
}

/** The success line for a resend. */
export function resendMessage(email: string, codeRequest: CodeRequestOutcome): string {
  switch (codeRequest) {
    case 'sent':
      return `Sent a new sign-in code to ${email}.`;
    case 'rate_limited':
      return 'The email service is limiting sign-in codes. Try again later.';
    case 'not_configured':
      return 'Sending sign-in codes is not configured on this server.';
    case 'skipped':
      return 'No code was sent.';
  }
}
