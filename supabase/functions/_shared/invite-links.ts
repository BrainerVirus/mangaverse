import {
  InviteAdminError,
  isRecord,
  serviceKeyHeaders,
  type InviteLink,
  type InviteLinks,
} from './invite-admin.ts';
import { INVITE_EMAIL } from './invite-email.ts';

/**
 * Invite links (server and CLI only). The link carries 32 random bytes after `#`, which
 * browsers never send to a server. The database keeps only their hash, and only while the link
 * is open (`sync.mint_invite_link` and its siblings).
 */

/** Sends one invite. Resolves to what happened; it never throws. */
export type InviteMailer = (message: {
  readonly to: string;
  readonly url: string;
  readonly expiresOn: string;
}) => Promise<InviteLink['email']>;

export interface InviteLinksConfig {
  readonly apiUrl: string;
  readonly serviceKey: string;
  readonly siteUrl: string;
  readonly fetchImpl: typeof fetch;
  readonly mailer?: InviteMailer | undefined;
}

export interface InvitePeek {
  readonly email: string;
  readonly expiresAt: string;
}

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** 32 random bytes as URL-safe text. */
function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function hashOf(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function createInviteLinks(config: InviteLinksConfig) {
  const apiUrl = config.apiUrl.replace(/\/+$/, '');
  const site = new URL(config.siteUrl).origin;

  async function request(label: string, path: string, body?: unknown): Promise<Response> {
    return config
      .fetchImpl(`${apiUrl}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...serviceKeyHeaders(config.serviceKey),
          'Accept-Profile': 'sync',
          'Content-Profile': 'sync',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      .catch(() => {
        throw new InviteAdminError('upstream', `${label} failed (network)`);
      });
  }

  async function read(label: string, response: Response): Promise<unknown> {
    if (response.ok) return response.json().catch(() => null);
    await response.body?.cancel().catch(() => undefined);
    throw new InviteAdminError('upstream', `${label} failed (${response.status})`, response.status);
  }

  async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
    return read(name, await request(name, `/rest/v1/rpc/${name}`, args));
  }

  async function emailOf(userId: string): Promise<string | null> {
    const user = await read(
      'admin get user',
      await request('admin get user', `/auth/v1/admin/users/${userId}`),
    );
    return isRecord(user) && typeof user.email === 'string' && user.email !== ''
      ? user.email
      : null;
  }

  /** A one-time sign-in token for the account, made without sending any email. */
  async function signInToken(email: string): Promise<string> {
    const link = await read(
      'generate sign-in',
      await request('generate sign-in', '/auth/v1/admin/generate_link', {
        type: 'magiclink',
        email,
      }),
    );
    if (!isRecord(link) || typeof link.hashed_token !== 'string')
      throw new InviteAdminError('upstream', 'generate sign-in returned no token');
    return link.hashed_token;
  }

  const open: InviteLinks['open'] = async ({ userId, email, createdBy, send }) => {
    const token = newToken();
    const label = 'mint_invite_link';
    const response = await request(label, `/rest/v1/rpc/${label}`, {
      p_user_id: userId,
      p_code_hash: await hashOf(token),
      p_created_by: createdBy ?? null,
    });
    if (response.status === 400) {
      // 22023: somebody has signed in to this account already, so it gets a code instead.
      const refusal: unknown = await response.json().catch(() => null);
      if (isRecord(refusal) && refusal.code === '22023') return null;
      throw new InviteAdminError('upstream', `${label} failed (400)`, 400);
    }
    const expiresAt = await read(label, response);
    if (typeof expiresAt !== 'string')
      throw new InviteAdminError('upstream', `${label} returned no expiry`);
    const url = `${site}/invite#${token}`;
    const outcome = !send
      ? 'skipped'
      : config.mailer === undefined
        ? 'not_configured'
        : await config.mailer({ to: email, url, expiresOn: expiresAt.slice(0, 10) });
    return { url, expiresAt, email: outcome };
  };

  return {
    open,

    /** Whose link this is and when it ends, or `null`. Changes nothing. */
    async peek(token: string): Promise<InvitePeek | null> {
      if (!TOKEN_SHAPE.test(token)) return null;
      const row = await rpc('peek_invite_link', { p_code_hash: await hashOf(token) });
      if (!isRecord(row) || typeof row.user_id !== 'string' || typeof row.expires_at !== 'string')
        return null;
      const email = await emailOf(row.user_id);
      return email === null ? null : { email, expiresAt: row.expires_at };
    },

    /**
     * Uses the link and returns a one-time sign-in token for its account, or `null`. The link is
     * used first: making the token first would let two people at once cancel each other's.
     */
    async redeem(token: string): Promise<string | null> {
      if (!TOKEN_SHAPE.test(token)) return null;
      const hash = await hashOf(token);
      const row = await rpc('redeem_invite_link', { p_code_hash: hash });
      if (!isRecord(row) || typeof row.user_id !== 'string') return null;
      const { user_id: userId, invite_id: inviteId } = row;
      return emailOf(userId)
        .then((email) => (email === null ? null : signInToken(email)))
        .catch(async (error: unknown) => {
          // Nobody got in, so the link works again.
          await rpc('restore_invite_link', { p_invite_id: inviteId, p_code_hash: hash }).catch(
            () => undefined,
          );
          throw error;
        });
    },
  } satisfies InviteLinks & Record<string, unknown>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-12-31` as `31 Dec 2026`. */
function emailDate(day: string): string {
  const [year, month, date] = day.split('-');
  return `${Number(date)} ${MONTHS[Number(month) - 1]} ${year}`;
}

function fill(template: string, url: string, expiresOn: string): string {
  return template.replaceAll('{{ .Link }}', url).replaceAll('{{ .Expires }}', emailDate(expiresOn));
}

/** Resend's API. The message holds the link and its last day: no tracking, name or device. */
export function resendMailer(config: {
  readonly apiKey: string;
  readonly from: string;
  readonly fetchImpl: typeof fetch;
}): InviteMailer {
  return async ({ to, url, expiresOn }) => {
    const response = await config
      .fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: config.from,
          to: [to],
          subject: INVITE_EMAIL.subject,
          html: fill(INVITE_EMAIL.html, url, expiresOn),
          text: fill(INVITE_EMAIL.text, url, expiresOn),
        }),
      })
      .catch(() => null);
    await response?.body?.cancel().catch(() => undefined);
    if (response?.ok) return 'sent';
    return response?.status === 429 ? 'rate_limited' : 'failed';
  };
}
