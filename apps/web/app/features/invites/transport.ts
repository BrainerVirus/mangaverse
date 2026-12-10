import type {
  CodeRequestOutcome,
  InviteAdminErrorCode,
  Invitee,
  InviteeList,
  InviteeStatus,
} from './model.js';

/**
 * The browser side of `POST /api/invite-admin` (contract: `docs/invite-admin.md`).
 *
 * It sends the signed-in account's Supabase access token as a bearer and nothing else:
 * no service key, no owner id. The server decides who the owner is. A `list` answered
 * `404` (and any call without a session) is `unavailable`, the one state a non-owner,
 * a signed-out visitor and an unconfigured server all share, so the page cannot tell
 * them apart either. Calls never throw and never log: a failure is a stable code.
 */

export const INVITE_ADMIN_ENDPOINT = '/api/invite-admin';

export type InviteAdminResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: InviteAdminErrorCode | 'unavailable' };

export interface InviteResult {
  readonly userId: string;
  readonly created: boolean;
  readonly codeRequest: CodeRequestOutcome;
}

export interface DisableResult {
  readonly disabledAt: string | null;
  readonly gatewayListed: boolean | null;
}

export interface InviteAdminTransport {
  list(): Promise<InviteAdminResult<InviteeList>>;
  invite(email: string): Promise<InviteAdminResult<InviteResult>>;
  resend(userId: string): Promise<InviteAdminResult<{ readonly codeRequest: CodeRequestOutcome }>>;
  disable(userId: string, confirm: string): Promise<InviteAdminResult<DisableResult>>;
  enable(userId: string): Promise<InviteAdminResult<{ readonly gatewayListed: boolean | null }>>;
  remove(userId: string, confirm: string): Promise<InviteAdminResult<{ readonly removed: true }>>;
}

export interface InviteAdminTransportOptions {
  /** The signed-in account's fresh access token, or `null` when signed out. */
  readonly getAccessToken: () => Promise<string | null>;
  readonly fetchImpl?: typeof fetch;
  readonly endpoint?: string;
}

const ERROR_CODES: ReadonlySet<string> = new Set<InviteAdminErrorCode>([
  'invalid_email',
  'invalid_request',
  'not_found',
  'disabled',
  'not_disabled',
  'self',
  'confirmation_required',
  'rate_limited',
  'not_configured',
  'upstream',
]);

const STATUSES: ReadonlySet<string> = new Set<InviteeStatus>([
  'active',
  'invited',
  'disabled',
  'no_marker',
]);

const CODE_REQUESTS: ReadonlySet<string> = new Set<CodeRequestOutcome>([
  'sent',
  'rate_limited',
  'skipped',
  'not_configured',
]);

type Reply = { readonly status: number; readonly body: unknown } | null;

function field(body: unknown, key: string): unknown {
  return body !== null && typeof body === 'object' ? Reflect.get(body, key) : undefined;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function parseInvitee(raw: unknown): Invitee | null {
  const userId = field(raw, 'userId');
  const email = field(raw, 'email');
  const status = field(raw, 'status');
  if (typeof userId !== 'string' || typeof email !== 'string') return null;
  if (typeof status !== 'string' || !STATUSES.has(status)) return null;
  const gatewayDisabled = field(raw, 'gatewayDisabled');
  return {
    userId,
    email,
    status: status as InviteeStatus,
    hasSyncMarker: field(raw, 'hasSyncMarker') === true,
    gatewayDisabled: typeof gatewayDisabled === 'boolean' ? gatewayDisabled : null,
    lastSignInAt: stringOrNull(field(raw, 'lastSignInAt')),
    disabledAt: stringOrNull(field(raw, 'disabledAt')),
  };
}

function codeRequestOf(body: unknown): CodeRequestOutcome | null {
  const value = field(body, 'codeRequest');
  return typeof value === 'string' && CODE_REQUESTS.has(value)
    ? (value as CodeRequestOutcome)
    : null;
}

function gatewayListedOf(body: unknown): boolean | null {
  const gateway = field(body, 'gateway');
  if (gateway === 'listed') return true;
  if (gateway === 'unlisted') return false;
  return null;
}

/** Reads the `sub` claim for display only (marking "You"); the server verifies the token. */
function subjectOf(token: string): Promise<string | null> {
  const payload = token.split('.')[1];
  if (payload === undefined) return Promise.resolve(null);
  return Promise.resolve()
    .then(() => {
      const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
      const sub: unknown = Reflect.get(JSON.parse(atob(base64)) as object, 'sub');
      return typeof sub === 'string' ? sub.toLowerCase() : null;
    })
    .catch(() => null);
}

export function createInviteAdminTransport(
  options: InviteAdminTransportOptions,
): InviteAdminTransport {
  const endpoint = options.endpoint ?? INVITE_ADMIN_ENDPOINT;

  function send(token: string, body: Record<string, unknown>): Promise<Reply> {
    const fetchImpl = options.fetchImpl ?? fetch;
    return fetchImpl(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'omit',
    }).then(
      (response) =>
        response.json().then(
          (json: unknown) => ({ status: response.status, body: json }),
          () => ({ status: response.status, body: null }),
        ),
      () => null,
    );
  }

  function failure(reply: Reply, listing: boolean): InviteAdminResult<never> {
    if (reply === null) return { ok: false, code: 'network' };
    if (reply.status === 404 && listing) return { ok: false, code: 'unavailable' };
    const code = field(reply.body, 'error');
    if (typeof code === 'string' && ERROR_CODES.has(code)) {
      return { ok: false, code: code as InviteAdminErrorCode };
    }
    return { ok: false, code: 'upstream' };
  }

  function call<T>(
    body: Record<string, unknown>,
    read: (body: unknown, token: string) => T | null | Promise<T | null>,
  ): Promise<InviteAdminResult<T>> {
    const listing = body.action === 'list';
    return options
      .getAccessToken()
      .catch(() => null)
      .then((token) => {
        if (token === null || token.length === 0) {
          return { ok: false, code: 'unavailable' } as const;
        }
        return send(token, body).then(async (reply): Promise<InviteAdminResult<T>> => {
          if (reply === null || reply.status !== 200) return failure(reply, listing);
          const value = await read(reply.body, token);
          return value === null ? { ok: false, code: 'upstream' } : { ok: true, value };
        });
      });
  }

  return {
    list: () =>
      call({ action: 'list' }, async (body, token) => {
        const raw = field(body, 'invitees');
        if (!Array.isArray(raw)) return null;
        const invitees = raw.map(parseInvitee);
        if (invitees.some((invitee) => invitee === null)) return null;
        return { invitees: invitees as Invitee[], selfId: await subjectOf(token) };
      }),
    invite: (email) =>
      call({ action: 'invite', email, sendCode: true }, (body) => {
        const userId = field(body, 'userId');
        const codeRequest = codeRequestOf(body);
        if (typeof userId !== 'string' || codeRequest === null) return null;
        return { userId, created: field(body, 'created') === true, codeRequest };
      }),
    resend: (userId) =>
      call({ action: 'resend', userId }, (body) => {
        const codeRequest = codeRequestOf(body);
        return codeRequest === null ? null : { codeRequest };
      }),
    disable: (userId, confirm) =>
      call({ action: 'disable', userId, confirm }, (body) => ({
        disabledAt: stringOrNull(field(body, 'disabledAt')),
        gatewayListed: gatewayListedOf(body),
      })),
    enable: (userId) =>
      call({ action: 'enable', userId }, (body) => ({ gatewayListed: gatewayListedOf(body) })),
    remove: (userId, confirm) =>
      call({ action: 'remove', userId, confirm }, () => ({ removed: true as const })),
  };
}
