/**
 * Owner-only invite administration (server and CLI only; never bundled for the browser).
 *
 * One implementation backs three surfaces:
 *   - `supabase/functions/accounts`, the Edge Function hosted sites use;
 *   - `scripts/sync/manage-invites.mjs`, the owner's CLI (through
 *     `scripts/sync/invite-admin-core.mjs`);
 *   - `POST /api/invite-admin` on a Nitro server (`apps/web/server/plugins/invite-admin.ts`).
 *
 * Deno, Node's type stripping and Vite all load this file as it is, so it must stay erasable
 * TypeScript with no imports and no runtime-specific calls.
 *
 * The service-role key is only ever a request header to Supabase. It is never returned,
 * logged, thrown or put in an error message: errors carry an operation name and an HTTP
 * status. The contract (statuses, disable/remove semantics, re-invite) is in
 * `docs/invite-admin.md`.
 */

export type InviteOperation = 'list' | 'invite' | 'resend' | 'disable' | 'enable' | 'remove';

export type InviteeStatus = 'active' | 'invited' | 'disabled' | 'no_marker';

/**
 * All the owner learns about an account: its address and state. Synced content is never read,
 * and activity is a day, not a time.
 */
export interface InviteeSummary {
  readonly userId: string;
  readonly email: string;
  readonly status: InviteeStatus;
  readonly hasSyncMarker: boolean;
  /** Listed in the gateway's KV `disabled-users`; `null` when the list is not configured. */
  readonly gatewayDisabled: boolean | null;
  /** UTC days, `YYYY-MM-DD`. */
  readonly createdAt: string | null;
  readonly lastSignInAt: string | null;
  readonly disabledAt: string | null;
}

export type CodeRequestOutcome = 'sent' | 'rate_limited' | 'skipped' | 'not_configured';

/** An open invite link. `url` signs its holder in, so it goes to the owner and nowhere else. */
export interface InviteLink {
  readonly url: string;
  readonly expiresAt: string;
  /** What happened to the email; the link works either way. */
  readonly email: CodeRequestOutcome | 'failed';
}

/** Makes invite links (`invite-links.ts`). */
export interface InviteLinks {
  /** Opens a link and closes the account's earlier one; `null` once somebody has signed in. */
  open(input: {
    readonly userId: string;
    readonly email: string;
    readonly createdBy: string | undefined;
    readonly send: boolean;
  }): Promise<InviteLink | null>;
}

export type GatewayListOutcome = 'listed' | 'unlisted' | 'not_configured';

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
  | 'upstream';

/** A refusal or failure with a stable code. The message never contains a credential. */
export class InviteAdminError extends Error {
  readonly code: InviteAdminErrorCode;
  readonly status: number | undefined;

  constructor(code: InviteAdminErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'InviteAdminError';
    this.code = code;
    this.status = status;
  }
}

/** The gateway's KV disabled-user entries (`disabled-user:<id>` plus legacy `disabled-users`). Optional: without it, revocation is marker-only. */
export interface RevocationStore {
  read(): Promise<readonly string[]>;
  write(userIds: readonly string[]): Promise<void>;
  /** Atomically marks one user id disabled without rewriting a shared list. */
  add?(userId: string): Promise<void>;
  /** Atomically removes one user id from disabled entries. */
  remove?(userId: string): Promise<void>;
}

/** One audit line per mutating or listing operation: ids and outcomes only, no email or secret. */
interface InviteAuditEvent {
  readonly at: string;
  readonly op: InviteOperation;
  readonly actor: string;
  readonly target: string | null;
  readonly outcome: 'ok' | 'refused' | 'failed';
  readonly code?: string;
}

export interface InviteAdminDeps {
  /** Project origin, e.g. `https://<ref>.supabase.co` or `http://127.0.0.1:54321`. */
  readonly apiUrl: string;
  readonly serviceKey: string;
  /** Public anon key: the code request uses the normal sign-in endpoint with it. */
  readonly anonKey?: string | undefined;
  readonly fetchImpl: typeof fetch;
  readonly revocations?: RevocationStore | undefined;
  /** The owner's own auth user id; the owner can never disable or remove themself. */
  readonly ownerUserId?: string | undefined;
  /** Without it, an invite sends a sign-in code. */
  readonly links?: InviteLinks | undefined;
  readonly actor: string;
  readonly audit: (event: InviteAuditEvent) => void;
  readonly now?: () => Date;
  /** A random password the invitee never sees (OTP is the only sign-in). */
  readonly randomSecret: () => string;
}

/** A user is named by its auth id or by its email. */
export type InviteTarget = { readonly userId: string } | { readonly email: string };

const MAX_EMAIL_LENGTH = 254;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** GoTrue's longest practical ban; `none` lifts it. */
const BAN_FOREVER = '876000h';
const DISABLED_METADATA_KEY = 'mangaverse_disabled';
const PAGE_SIZE = 200;

/** The address as GoTrue stores it, or an `invalid_email` refusal. */
export function normalizeInviteEmail(raw: unknown): string {
  if (typeof raw !== 'string') throw new InviteAdminError('invalid_email', 'email is required');
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || !EMAIL_SHAPE.test(email)) {
    throw new InviteAdminError('invalid_email', 'not a valid email address');
  }
  return email;
}

function normalizeUserId(raw: unknown): string {
  if (typeof raw !== 'string' || !UUID_SHAPE.test(raw.trim())) {
    throw new InviteAdminError('invalid_request', 'userId must be an auth user id');
  }
  return raw.trim().toLowerCase();
}

interface AdminUser {
  readonly id: string;
  readonly email?: string | null;
  readonly created_at?: string | null;
  readonly last_sign_in_at?: string | null;
  readonly banned_until?: string | null;
  readonly app_metadata?: Record<string, unknown> | null;
}

interface MarkerRow {
  readonly user_id: string;
  readonly generation: number;
}

interface DisabledMetadata {
  readonly at: string;
  readonly generation: number;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAdminUser(value: unknown): value is AdminUser {
  return isRecord(value) && typeof value.id === 'string';
}

function isMarkerRow(value: unknown): value is MarkerRow {
  return isRecord(value) && typeof value.user_id === 'string';
}

/** A JSON body, or `null` when it is not JSON. */
function readJson(response: Response): Promise<unknown> {
  return response.json().then(
    (value: unknown) => value,
    () => null,
  );
}

/** Parsed JSON text, or `null` when it is not JSON. */
export function parseJsonText(text: string): Promise<unknown> {
  return Promise.resolve(text)
    .then((value): unknown => JSON.parse(value))
    .catch(() => null);
}

function readDisabledMetadata(user: AdminUser): DisabledMetadata | null {
  const record = user.app_metadata?.[DISABLED_METADATA_KEY];
  if (!isRecord(record)) return null;
  const at = typeof record.at === 'string' ? record.at : null;
  const generation =
    typeof record.generation === 'number' && Number.isInteger(record.generation)
      ? record.generation
      : 0;
  return at === null ? null : { at, generation: Math.max(0, generation) };
}

/** The UTC day of a GoTrue timestamp. */
function dayOf(timestamp: string | null | undefined): string | null {
  return timestamp ? timestamp.slice(0, 10) : null;
}

function isBanned(user: AdminUser, now: Date): boolean {
  if (typeof user.banned_until !== 'string') return false;
  const until = Date.parse(user.banned_until);
  return Number.isFinite(until) && until > now.getTime();
}

function statusOf(user: AdminUser, hasMarker: boolean, now: Date): InviteeStatus {
  if (isBanned(user, now) || readDisabledMetadata(user) !== null) return 'disabled';
  if (!hasMarker) return 'no_marker';
  return user.last_sign_in_at ? 'active' : 'invited';
}

export function serviceKeyHeaders(serviceKey: string): Record<string, string> {
  return {
    apikey: serviceKey,
    // An `sb_secret_` key is not a JWT and is only valid on `apikey`; the legacy
    // service_role key is a JWT and needs both.
    ...(serviceKey.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${serviceKey}` }),
    'Content-Type': 'application/json',
  };
}

/** The operations, bound to one Supabase project. */
export function createInviteAdmin(deps: InviteAdminDeps) {
  const apiUrl = deps.apiUrl.replace(/\/+$/, '');
  const now = deps.now ?? (() => new Date());

  function serviceHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return { ...serviceKeyHeaders(deps.serviceKey), ...extra };
  }

  const syncProfile = { 'Accept-Profile': 'sync', 'Content-Profile': 'sync' };

  async function call(
    label: string,
    path: string,
    init: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
  ): Promise<Response> {
    return deps
      .fetchImpl(`${apiUrl}${path}`, {
        method: init.method ?? 'GET',
        headers: init.headers ?? serviceHeaders(),
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      })
      .catch(() => {
        // The network error may echo request details; report the operation only.
        throw new InviteAdminError('upstream', `${label} failed (network)`);
      });
  }

  async function expectOk(label: string, response: Response): Promise<void> {
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new InviteAdminError(
        'upstream',
        `${label} failed (${response.status})`,
        response.status,
      );
    }
  }

  async function listPage(page: number): Promise<unknown[]> {
    const response = await call(
      'admin list users',
      `/auth/v1/admin/users?page=${page}&per_page=${PAGE_SIZE}`,
    );
    await expectOk('admin list users', response);
    const body = await readJson(response);
    if (Array.isArray(body)) return body;
    return isRecord(body) && Array.isArray(body.users) ? (body.users as unknown[]) : [];
  }

  /**
   * Pages are fetched one after another: the next page exists only if this one was full.
   * Accumulates into one shared array so a large directory walks pages in linear time.
   */
  async function listUsers(page = 1, users: AdminUser[] = []): Promise<AdminUser[]> {
    const batch = await listPage(page);
    for (const user of batch) {
      if (isAdminUser(user)) users.push(user);
    }
    if (batch.length < PAGE_SIZE || page >= 1000) return users;
    return listUsers(page + 1, users);
  }

  async function getUser(userId: string): Promise<AdminUser | null> {
    const response = await call('admin get user', `/auth/v1/admin/users/${userId}`);
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    await expectOk('admin get user', response);
    const body = await readJson(response);
    return isAdminUser(body) ? body : null;
  }

  async function findByEmail(email: string): Promise<AdminUser | null> {
    const users = await listUsers();
    return (
      users.find(
        (user) => typeof user.email === 'string' && user.email.trim().toLowerCase() === email,
      ) ?? null
    );
  }

  async function resolve(target: InviteTarget): Promise<AdminUser> {
    const user =
      'userId' in target
        ? await getUser(normalizeUserId(target.userId))
        : await findByEmail(normalizeInviteEmail(target.email));
    if (user === null) throw new InviteAdminError('not_found', 'no invited account matches');
    return user;
  }

  async function readMarkers(userId?: string): Promise<MarkerRow[]> {
    const filter = userId === undefined ? '' : `&user_id=eq.${userId}`;
    const response = await call(
      'read sync markers',
      `/rest/v1/accounts?select=user_id,generation${filter}`,
      {
        headers: serviceHeaders(syncProfile),
      },
    );
    await expectOk('read sync markers', response);
    const body = await readJson(response);
    return Array.isArray(body) ? body.filter(isMarkerRow) : [];
  }

  async function insertMarker(userId: string, generation?: number): Promise<void> {
    const row = generation === undefined ? { user_id: userId } : { user_id: userId, generation };
    const response = await call('marker insert', '/rest/v1/accounts', {
      method: 'POST',
      headers: serviceHeaders({
        ...syncProfile,
        Prefer: 'resolution=ignore-duplicates,return=minimal',
      }),
      body: [row],
    });
    await expectOk('marker insert', response);
  }

  async function deleteMarker(userId: string): Promise<void> {
    const response = await call('marker delete', `/rest/v1/accounts?user_id=eq.${userId}`, {
      method: 'DELETE',
      headers: serviceHeaders({ ...syncProfile, Prefer: 'return=minimal' }),
    });
    await expectOk('marker delete', response);
  }

  async function updateUser(userId: string, body: Record<string, unknown>): Promise<void> {
    const response = await call('admin update user', `/auth/v1/admin/users/${userId}`, {
      method: 'PUT',
      body,
    });
    await expectOk('admin update user', response);
  }

  async function createUser(email: string): Promise<string | null> {
    const response = await call('admin create user', '/auth/v1/admin/users', {
      method: 'POST',
      body: { email, password: deps.randomSecret(), email_confirm: true },
    });
    if (response.status === 422) {
      // Created concurrently (email_exists): the caller re-reads instead of failing.
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    await expectOk('admin create user', response);
    const body = await readJson(response);
    if (!isRecord(body) || typeof body.id !== 'string') {
      throw new InviteAdminError('upstream', 'admin create user returned no id');
    }
    return body.id;
  }

  /** The app's own sign-in request: `create_user: false`, the public anon key. */
  async function requestCode(email: string): Promise<CodeRequestOutcome> {
    if (deps.anonKey === undefined || deps.anonKey === '') return 'not_configured';
    const response = await call('code request', '/auth/v1/otp', {
      method: 'POST',
      headers: { apikey: deps.anonKey, 'Content-Type': 'application/json' },
      body: { email, create_user: false },
    });
    if (response.status === 429) {
      await response.body?.cancel().catch(() => undefined);
      return 'rate_limited';
    }
    await expectOk('code request', response);
    await response.body?.cancel().catch(() => undefined);
    return 'sent';
  }

  /**
   * Gives the account its way in: an invite link until somebody signs in, a sign-in code after
   * that or where links are not set up.
   */
  async function sendAccess(
    userId: string,
    email: string,
    send: boolean,
  ): Promise<{ readonly codeRequest: CodeRequestOutcome; readonly link?: InviteLink }> {
    const link = await deps.links?.open({ userId, email, createdBy: deps.ownerUserId, send });
    if (link) return { codeRequest: 'skipped', link };
    return { codeRequest: send ? await requestCode(email) : 'skipped' };
  }

  let revocationQueue: Promise<void> = Promise.resolve();

  function serializedRevocation<T>(run: () => Promise<T>): Promise<T> {
    const next = revocationQueue.then(run);
    revocationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function setGatewayListed(userId: string, listed: boolean): Promise<GatewayListOutcome> {
    if (deps.revocations === undefined) return 'not_configured';
    const store = deps.revocations;
    const normalized = userId.trim().toLowerCase();
    if (listed && store.add !== undefined) {
      await store.add(normalized).catch((error: unknown) => {
        throw error instanceof InviteAdminError
          ? error
          : new InviteAdminError('upstream', 'gateway disabled-users write failed');
      });
      return 'listed';
    }
    if (!listed && store.remove !== undefined) {
      await store.remove(normalized).catch((error: unknown) => {
        throw error instanceof InviteAdminError
          ? error
          : new InviteAdminError('upstream', 'gateway disabled-users write failed');
      });
      return 'unlisted';
    }
    return serializedRevocation(async () => {
      const current = await store.read().catch((error: unknown) => {
        throw error instanceof InviteAdminError
          ? error
          : new InviteAdminError('upstream', 'gateway disabled-users read failed');
      });
      const ids = new Set(current.map((id) => id.trim().toLowerCase()).filter((id) => id !== ''));
      const had = ids.has(normalized);
      if (listed) ids.add(normalized);
      else ids.delete(normalized);
      if (had !== listed) {
        await store.write([...ids].sort()).catch((error: unknown) => {
          throw error instanceof InviteAdminError
            ? error
            : new InviteAdminError('upstream', 'gateway disabled-users write failed');
        });
      }
      return listed ? 'listed' : 'unlisted';
    });
  }

  function refuseSelf(userId: string): void {
    if (deps.ownerUserId !== undefined && deps.ownerUserId.toLowerCase() === userId.toLowerCase()) {
      throw new InviteAdminError('self', 'the owner account cannot be disabled or removed');
    }
  }

  function requireConfirmation(user: AdminUser, confirm: unknown): void {
    const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (typeof confirm !== 'string' || email === '' || confirm.trim().toLowerCase() !== email) {
      throw new InviteAdminError(
        'confirmation_required',
        "confirm must repeat the account's email",
      );
    }
  }

  async function audited<T>(
    op: InviteOperation,
    target: () => string | null,
    run: () => Promise<T>,
  ): Promise<T> {
    return run().then(
      (result) => {
        deps.audit({
          at: now().toISOString(),
          op,
          actor: deps.actor,
          target: target(),
          outcome: 'ok',
        });
        return result;
      },
      (error: unknown) => {
        const code = error instanceof InviteAdminError ? error.code : 'upstream';
        const outcome =
          error instanceof InviteAdminError && error.code !== 'upstream' ? 'refused' : 'failed';
        deps.audit({
          at: now().toISOString(),
          op,
          actor: deps.actor,
          target: target(),
          outcome,
          code,
        });
        // An unexpected error's message is not ours to repeat; only the operation is.
        throw error instanceof InviteAdminError
          ? error
          : new InviteAdminError('upstream', `${op} failed`);
      },
    );
  }

  return {
    async list(): Promise<InviteeSummary[]> {
      return audited(
        'list',
        () => null,
        async () => {
          const [users, markers, disabled] = await Promise.all([
            listUsers(),
            readMarkers(),
            deps.revocations === undefined
              ? Promise.resolve(null)
              : deps.revocations.read().catch((error: unknown) => {
                  throw error instanceof InviteAdminError
                    ? error
                    : new InviteAdminError('upstream', 'gateway disabled-users read failed');
                }),
          ]);
          const markerIds = new Set(markers.map((row) => row.user_id.toLowerCase()));
          const disabledIds =
            disabled === null ? null : new Set(disabled.map((id) => id.trim().toLowerCase()));
          const at = now();
          return users
            .map((user): InviteeSummary => {
              const id = user.id.toLowerCase();
              const hasSyncMarker = markerIds.has(id);
              const disabledMeta = readDisabledMetadata(user);
              return {
                userId: user.id,
                email: typeof user.email === 'string' ? user.email : '',
                status: statusOf(user, hasSyncMarker, at),
                hasSyncMarker,
                gatewayDisabled: disabledIds === null ? null : disabledIds.has(id),
                createdAt: dayOf(user.created_at),
                lastSignInAt: dayOf(user.last_sign_in_at),
                disabledAt: disabledMeta?.at ?? null,
              };
            })
            .sort((a, b) => a.email.localeCompare(b.email));
        },
      );
    },

    /**
     * Provisions a confirmed auth user and its sync marker, then sends its invite link (or a
     * sign-in code, see `sendAccess`).
     * Idempotent: an existing account is reused (`created: false`), never duplicated. A
     * disabled account is refused; `enable` is the explicit way back.
     */
    async invite(rawEmail: unknown, options: { readonly sendCode?: boolean } = {}) {
      let targetId: string | null = null;
      return audited(
        'invite',
        () => targetId,
        async () => {
          const email = normalizeInviteEmail(rawEmail);
          let user = await findByEmail(email);
          let created = false;
          if (user === null) {
            const id = await createUser(email);
            if (id === null) {
              user = await findByEmail(email);
              if (user === null)
                throw new InviteAdminError('upstream', 'admin create user failed (422)', 422);
            } else {
              created = true;
              user = { id, email };
            }
          }
          targetId = user.id;
          if (!created && (isBanned(user, now()) || readDisabledMetadata(user) !== null)) {
            throw new InviteAdminError('disabled', 'this account is disabled; enable it instead');
          }
          await insertMarker(user.id);
          const access = await sendAccess(user.id, email, options.sendCode !== false);
          return { userId: user.id, email, created, ...access };
        },
      );
    },

    /** Sends an existing, enabled invitee a new link, or a sign-in code (see `sendAccess`). */
    async resend(target: InviteTarget) {
      let targetId: string | null = null;
      return audited(
        'resend',
        () => targetId,
        async () => {
          const user = await resolve(target);
          targetId = user.id;
          if (isBanned(user, now()) || readDisabledMetadata(user) !== null) {
            throw new InviteAdminError('disabled', 'this account is disabled; enable it first');
          }
          if (typeof user.email !== 'string')
            throw new InviteAdminError('not_found', 'no invited account matches');
          const access = await sendAccess(user.id, user.email.trim().toLowerCase(), true);
          const { codeRequest } = access;
          if (codeRequest === 'not_configured') {
            throw new InviteAdminError(
              'not_configured',
              'the anon key is needed to request a code',
            );
          }
          if (codeRequest === 'rate_limited') {
            throw new InviteAdminError(
              'rate_limited',
              'the email provider is rate limited; try later',
              429,
            );
          }
          return { userId: user.id, ...access };
        },
      );
    },

    /**
     * Reversible cut: list in the gateway's disabled-users first (immediate gateway
     * denial), ban the auth user (no sign-in or refresh), then remove the sync marker
     * (sync RPCs refuse at once). Synced data is kept; the marker generation is saved in
     * app_metadata so `enable` restores it.
     */
    async disable(target: InviteTarget, confirm: unknown) {
      let targetId: string | null = null;
      return audited(
        'disable',
        () => targetId,
        async () => {
          const user = await resolve(target);
          targetId = user.id;
          refuseSelf(user.id);
          requireConfirmation(user, confirm);
          const existing = readDisabledMetadata(user);
          const [marker] = await readMarkers(user.id);
          const generation = marker?.generation ?? existing?.generation ?? 0;
          const gateway = await setGatewayListed(user.id.toLowerCase(), true);
          const disabledAt = existing?.at ?? now().toISOString();
          await updateUser(user.id, {
            ban_duration: BAN_FOREVER,
            app_metadata: { [DISABLED_METADATA_KEY]: { at: disabledAt, generation } },
          });
          await deleteMarker(user.id);
          return {
            userId: user.id,
            gateway,
            marker: 'removed' as const,
            data: 'kept' as const,
            disabledAt,
          };
        },
      );
    },

    /** Undoes `disable`: lift the ban, restore the marker at its generation, unlist. */
    async enable(target: InviteTarget) {
      let targetId: string | null = null;
      return audited(
        'enable',
        () => targetId,
        async () => {
          const user = await resolve(target);
          targetId = user.id;
          const meta = readDisabledMetadata(user);
          if (meta === null && !isBanned(user, now())) {
            throw new InviteAdminError('not_disabled', 'this account is not disabled');
          }
          await insertMarker(user.id, meta?.generation ?? 0);
          await updateUser(user.id, {
            ban_duration: 'none',
            app_metadata: { [DISABLED_METADATA_KEY]: null },
          });
          const gateway = await setGatewayListed(user.id.toLowerCase(), false);
          return { userId: user.id, gateway, marker: 'restored' as const };
        },
      );
    },

    /**
     * Permanent: list in disabled-users (immediate gateway denial), then delete the auth
     * user. The FU11 trigger deletes the marker, records, settings and devices in the same
     * transaction. The id stays listed (ids are never reused). Re-inviting the address
     * creates a new, empty account.
     */
    async remove(target: InviteTarget, confirm: unknown) {
      let targetId: string | null = null;
      return audited(
        'remove',
        () => targetId,
        async () => {
          const user = await resolve(target);
          targetId = user.id;
          refuseSelf(user.id);
          requireConfirmation(user, confirm);
          const gateway = await setGatewayListed(user.id.toLowerCase(), true);
          // react-doctor-disable-next-line react-doctor/server-sequential-independent-await -- ruling: invite-admin-remove-order: the gateway denial must land before the delete call, or the user's token keeps gateway access until the delete propagates; the cancel is response cleanup, not an independent await.
          const response = await call('admin delete user', `/auth/v1/admin/users/${user.id}`, {
            method: 'DELETE',
          });
          await expectOk('admin delete user', response);
          await response.body?.cancel().catch(() => undefined);
          return { userId: user.id, gateway, data: 'deleted' as const };
        },
      );
    },
  };
}

// ---------------------------------------------------------------------------------------
// HTTP surface: POST /api/invite-admin
// ---------------------------------------------------------------------------------------

export const INVITE_ADMIN_PATH = '/api/invite-admin';

/** Server-only configuration, read from the server's environment, never the build. */
export interface InviteAdminServerEnv {
  readonly SUPABASE_URL?: string | undefined;
  readonly SUPABASE_ANON_KEY?: string | undefined;
  readonly SUPABASE_SERVICE_ROLE_KEY?: string | undefined;
  /** The only auth user id allowed to call the endpoint. Unset: the endpoint does not exist. */
  readonly INVITE_ADMIN_OWNER_USER_ID?: string | undefined;
  readonly CLOUDFLARE_ACCOUNT_ID?: string | undefined;
  readonly CLOUDFLARE_API_TOKEN?: string | undefined;
  readonly GATEWAY_KV_NAMESPACE_ID?: string | undefined;
}

export interface InviteAdminHandlerDeps {
  readonly fetchImpl: typeof fetch;
  readonly log: (line: string) => void;
  readonly randomSecret: () => string;
  readonly now?: () => Date;
  readonly links?: InviteLinks | undefined;
}

const MAX_BODY_BYTES = 4096;

export function present(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** Every unauthenticated, non-owner or unconfigured request gets this exact reply. */
export function notFound(): Response {
  return json(404, { error: 'not_found' });
}

const ERROR_STATUS: Record<InviteAdminErrorCode, number> = {
  invalid_email: 400,
  invalid_request: 400,
  not_found: 404,
  disabled: 409,
  not_disabled: 409,
  self: 409,
  confirmation_required: 400,
  rate_limited: 429,
  not_configured: 503,
  upstream: 502,
};

const DISABLED_USER_KEY_PREFIX = 'disabled-user:';
const DISABLED_USER_ENTRY_SHAPE = /^[a-z0-9._-]+$/;

function malformedDisabledUsers(): InviteAdminError {
  return new InviteAdminError('upstream', 'gateway disabled-users list is malformed');
}

/**
 * The gateway's KV disabled-user entries through the Cloudflare API (token scoped to KV).
 * Writes use atomic per-user keys (`disabled-user:<userId>`) so simultaneous disable/enable
 * calls never lose an entry; reads and removals also honor the legacy `disabled-users` list
 * and fail closed if that list is malformed.
 */
export function cloudflareRevocationStore(config: {
  readonly accountId: string;
  readonly apiToken: string;
  readonly namespaceId: string;
  readonly fetchImpl: typeof fetch;
}): RevocationStore {
  const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(config.accountId)}/storage/kv/namespaces/${encodeURIComponent(config.namespaceId)}`;
  const legacyUrl = `${base}/values/disabled-users`;
  const userUrl = (userId: string) =>
    `${base}/values/${encodeURIComponent(`${DISABLED_USER_KEY_PREFIX}${userId}`)}`;
  const auth = { Authorization: `Bearer ${config.apiToken}` };

  async function readLegacy(): Promise<string[]> {
    const response = await config.fetchImpl(legacyUrl, { headers: auth });
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`kv read failed (${response.status})`);
    return parseDisabledUsers(await response.text());
  }

  async function writeLegacy(userIds: readonly string[]): Promise<void> {
    const response = await config.fetchImpl(legacyUrl, {
      method: 'PUT',
      headers: { ...auth, 'Content-Type': 'text/plain' },
      body: JSON.stringify(userIds),
    });
    if (!response.ok) throw new Error(`kv write failed (${response.status})`);
  }

  async function listPerUserKeys(cursor?: string, ids: string[] = []): Promise<string[]> {
    const query = new URLSearchParams({ prefix: DISABLED_USER_KEY_PREFIX });
    if (cursor !== undefined && cursor !== '') query.set('cursor', cursor);
    const response = await config.fetchImpl(`${base}/keys?${query.toString()}`, { headers: auth });
    if (!response.ok) throw new Error(`kv list failed (${response.status})`);
    const body = await readJson(response);
    if (!isRecord(body) || body.success === false || !Array.isArray(body.result)) {
      throw new Error('kv list malformed');
    }
    for (const entry of body.result) {
      if (!isRecord(entry) || typeof entry.name !== 'string') continue;
      if (!entry.name.startsWith(DISABLED_USER_KEY_PREFIX)) continue;
      const id = entry.name.slice(DISABLED_USER_KEY_PREFIX.length).trim().toLowerCase();
      if (id !== '') ids.push(id);
    }
    const nextCursor =
      isRecord(body.result_info) && typeof body.result_info.cursor === 'string'
        ? body.result_info.cursor
        : '';
    if (nextCursor !== '' && ids.length < 100_000) {
      return listPerUserKeys(nextCursor, ids);
    }
    return ids;
  }

  return {
    async read() {
      const [legacy, perUser] = await Promise.all([readLegacy(), listPerUserKeys()]);
      return [...new Set([...legacy, ...perUser])].sort();
    },
    async write(userIds) {
      await writeLegacy(userIds);
    },
    async add(userId) {
      const normalized = userId.trim().toLowerCase();
      const response = await config.fetchImpl(userUrl(normalized), {
        method: 'PUT',
        headers: { ...auth, 'Content-Type': 'text/plain' },
        body: '1',
      });
      if (!response.ok) throw new Error(`kv write failed (${response.status})`);
    },
    async remove(userId) {
      const normalized = userId.trim().toLowerCase();
      const legacy = await readLegacy();
      const del = await config.fetchImpl(userUrl(normalized), {
        method: 'DELETE',
        headers: auth,
      });
      if (!del.ok && del.status !== 404) throw new Error(`kv write failed (${del.status})`);
      if (legacy.includes(normalized)) {
        await writeLegacy(legacy.filter((id) => id !== normalized).sort());
      }
    },
  };
}

/** Same formats as the gateway (`gateway/src/kill-switch.ts`): a JSON array or a newline/comma list. Fails closed on malformed input so callers never overwrite earlier blocks. */
export async function parseDisabledUsers(raw: string): Promise<string[]> {
  const text = raw.trim();
  if (text === '') return [];
  if (text.startsWith('[')) {
    const parsed = await parseJsonText(text);
    if (!Array.isArray(parsed)) throw malformedDisabledUsers();
    const ids: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') throw malformedDisabledUsers();
      const normalized = item.trim().toLowerCase();
      if (normalized === '' || !DISABLED_USER_ENTRY_SHAPE.test(normalized)) {
        throw malformedDisabledUsers();
      }
      ids.push(normalized);
    }
    return ids;
  }
  const ids: string[] = [];
  for (const rawEntry of text.split(/[\n,]/)) {
    const normalized = rawEntry.trim().toLowerCase();
    if (normalized === '') continue;
    if (!DISABLED_USER_ENTRY_SHAPE.test(normalized)) throw malformedDisabledUsers();
    ids.push(normalized);
  }
  return ids;
}

/** Asks GoTrue who the bearer is; any failure is "not the owner". */
async function verifiedUserId(
  token: string,
  env: { readonly apiUrl: string; readonly anonKey: string },
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const response = await fetchImpl(`${env.apiUrl}/auth/v1/user`, {
    headers: { apikey: env.anonKey, Authorization: `Bearer ${token}` },
  }).catch(() => null);
  if (response === null) return null;
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const body = await readJson(response);
  return isRecord(body) && typeof body.id === 'string' ? body.id : null;
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) return null;
  const text = await request.text().catch(() => '');
  if (text.length === 0 || text.length > MAX_BODY_BYTES) return null;
  const parsed = await parseJsonText(text);
  return isRecord(parsed) ? parsed : null;
}

function targetFrom(body: Record<string, unknown>): InviteTarget {
  if (typeof body.userId === 'string') return { userId: body.userId };
  if (typeof body.email === 'string') return { email: body.email };
  throw new InviteAdminError('invalid_request', 'userId or email is required');
}

/**
 * `POST /api/invite-admin` with `Authorization: Bearer <owner access token>` and a JSON
 * body `{ action, email?, userId?, confirm?, sendCode? }`. Anything else — no or bad
 * token, another user, the endpoint not configured, a wrong method — gets the same
 * `404 {"error":"not_found"}`, so a non-owner learns nothing.
 */
export async function handleInviteAdminRequest(
  request: Request,
  env: InviteAdminServerEnv,
  deps: InviteAdminHandlerDeps,
): Promise<Response> {
  if (
    !present(env.SUPABASE_URL) ||
    !present(env.SUPABASE_ANON_KEY) ||
    !present(env.SUPABASE_SERVICE_ROLE_KEY) ||
    !present(env.INVITE_ADMIN_OWNER_USER_ID)
  ) {
    return notFound();
  }
  if (request.method !== 'POST') return notFound();
  const authorization = request.headers.get('authorization') ?? '';
  const token = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
  if (token === undefined) return notFound();

  const apiUrl = env.SUPABASE_URL.trim().replace(/\/+$/, '');
  const anonKey = env.SUPABASE_ANON_KEY.trim();
  const ownerUserId = env.INVITE_ADMIN_OWNER_USER_ID.trim().toLowerCase();
  const callerId = await verifiedUserId(token, { apiUrl, anonKey }, deps.fetchImpl);
  if (callerId === null || callerId.toLowerCase() !== ownerUserId) return notFound();

  const body = await readJsonBody(request);
  if (body === null) return json(400, { error: 'invalid_request' });

  const revocations =
    present(env.CLOUDFLARE_ACCOUNT_ID) &&
    present(env.CLOUDFLARE_API_TOKEN) &&
    present(env.GATEWAY_KV_NAMESPACE_ID)
      ? cloudflareRevocationStore({
          accountId: env.CLOUDFLARE_ACCOUNT_ID.trim(),
          apiToken: env.CLOUDFLARE_API_TOKEN.trim(),
          namespaceId: env.GATEWAY_KV_NAMESPACE_ID.trim(),
          fetchImpl: deps.fetchImpl,
        })
      : undefined;

  const admin = createInviteAdmin({
    apiUrl,
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY.trim(),
    anonKey,
    fetchImpl: deps.fetchImpl,
    revocations,
    ownerUserId,
    links: deps.links,
    actor: `owner:${ownerUserId}`,
    audit: (event) => deps.log(JSON.stringify({ event: 'invite_admin', ...event })),
    randomSecret: deps.randomSecret,
    ...(deps.now === undefined ? {} : { now: deps.now }),
  });

  async function dispatch(payload: Record<string, unknown>): Promise<Response> {
    switch (payload.action) {
      case 'list':
        return json(200, { invitees: await admin.list() });
      case 'invite':
        return json(
          200,
          await admin.invite(payload.email, { sendCode: payload.sendCode !== false }),
        );
      case 'resend':
        return json(200, await admin.resend(targetFrom(payload)));
      case 'disable':
        return json(200, await admin.disable(targetFrom(payload), payload.confirm));
      case 'enable':
        return json(200, await admin.enable(targetFrom(payload)));
      case 'remove':
        return json(200, await admin.remove(targetFrom(payload), payload.confirm));
      default:
        return json(400, { error: 'invalid_request' });
    }
  }

  // Only the stable code leaves the server; messages and upstream details stay behind.
  return dispatch(body).catch((error: unknown) => {
    const code: InviteAdminErrorCode = error instanceof InviteAdminError ? error.code : 'upstream';
    return json(ERROR_STATUS[code], { error: code });
  });
}
