import {
  handleInviteAdminRequest,
  isRecord,
  json,
  notFound,
  parseJsonText,
  present,
  readJsonBody,
  type InviteAdminHandlerDeps,
  type InviteAdminServerEnv,
} from '../_shared/invite-admin.ts';
import { createInviteLinks, resendMailer } from '../_shared/invite-links.ts';

/** The function's environment: what Supabase injects, plus the secrets the owner sets. */
export interface AccountsEnv extends InviteAdminServerEnv {
  /** Injected JSON dictionaries of the project's API keys, by key name. */
  readonly SUPABASE_PUBLISHABLE_KEYS?: string | undefined;
  readonly SUPABASE_SECRET_KEYS?: string | undefined;
  /** The one web site whose pages may read this function's replies. */
  readonly SITE_URL?: string | undefined;
  /** Both are needed to email invite links; without them the owner sends the link by hand. */
  readonly RESEND_API_KEY?: string | undefined;
  readonly INVITE_EMAIL_FROM?: string | undefined;
}

type Links = ReturnType<typeof createInviteLinks>;

/** Invite links for this project, or `undefined` while the site or a key is missing. */
function inviteLinks(
  env: AccountsEnv,
  serviceKey: string | undefined,
  fetchImpl: typeof fetch,
): Links | undefined {
  if (!present(env.SUPABASE_URL) || !present(serviceKey) || !present(env.SITE_URL)) return;
  if (!URL.canParse(env.SITE_URL)) return;
  return createInviteLinks({
    apiUrl: env.SUPABASE_URL.trim(),
    serviceKey: serviceKey.trim(),
    siteUrl: env.SITE_URL.trim(),
    fetchImpl,
    mailer:
      present(env.RESEND_API_KEY) && present(env.INVITE_EMAIL_FROM)
        ? resendMailer({
            apiKey: env.RESEND_API_KEY.trim(),
            from: env.INVITE_EMAIL_FROM.trim(),
            fetchImpl,
          })
        : undefined,
  });
}

/**
 * `POST /accounts/invite` with `{ action: 'peek' | 'redeem', token }`. The link's token is the
 * only credential. Every link that opens nothing gets the same `{ status: 'gone' }`.
 */
async function handleInviteLinkRequest(
  request: Request,
  links: Links | undefined,
): Promise<Response> {
  if (request.method !== 'POST' || links === undefined) return notFound();
  const body = await readJsonBody(request);
  if (body === null || typeof body.token !== 'string')
    return json(400, { error: 'invalid_request' });
  const { action, token } = body;
  if (action !== 'peek' && action !== 'redeem') return json(400, { error: 'invalid_request' });
  const answer =
    action === 'peek'
      ? links.peek(token).then((invite) => invite && { status: 'open', ...invite })
      : links.redeem(token).then((tokenHash) => tokenHash && { status: 'open', tokenHash });
  return answer.then(
    (open) => json(200, open ?? { status: 'gone' }),
    () => json(502, { error: 'upstream' }),
  );
}

/** The project's `default` key, or the legacy key while a project still has one. */
async function projectKey(
  keys: string | undefined,
  legacy: string | undefined,
): Promise<string | undefined> {
  const parsed = keys === undefined ? null : await parseJsonText(keys);
  return isRecord(parsed) && typeof parsed.default === 'string' ? parsed.default : legacy;
}

/** The request's origin when it is the configured site, else `null`. */
function allowedOrigin(request: Request, siteUrl: string | undefined): string | null {
  const origin = request.headers.get('origin');
  if (origin === null || siteUrl === undefined || !URL.canParse(siteUrl)) return null;
  return new URL(siteUrl).origin === origin ? origin : null;
}

/**
 * The `accounts` function: the owner's invite administration for hosted sites, and the invite
 * links it makes. The owner check, the actions and the replies are `handleInviteAdminRequest`'s;
 * this adds the project's keys and the cross-origin headers a browser needs. CORS is not the
 * access check.
 */
export async function handleAccountsRequest(
  request: Request,
  env: AccountsEnv,
  deps: InviteAdminHandlerDeps,
): Promise<Response> {
  const origin = allowedOrigin(request, env.SITE_URL);
  if (request.method === 'OPTIONS' && origin !== null) {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      },
    });
  }

  const [anonKey, serviceKey] = await Promise.all([
    projectKey(env.SUPABASE_PUBLISHABLE_KEYS, env.SUPABASE_ANON_KEY),
    projectKey(env.SUPABASE_SECRET_KEYS, env.SUPABASE_SERVICE_ROLE_KEY),
  ]);
  const links = inviteLinks(env, serviceKey, deps.fetchImpl);
  if (new URL(request.url).pathname.endsWith('/accounts/invite'))
    return handleInviteLinkRequest(request, links);
  const response = await handleInviteAdminRequest(
    request,
    { ...env, SUPABASE_ANON_KEY: anonKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey },
    { ...deps, links },
  );
  response.headers.set('Vary', 'Origin');
  if (origin !== null) response.headers.set('Access-Control-Allow-Origin', origin);
  return response;
}
