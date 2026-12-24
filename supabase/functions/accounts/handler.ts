import {
  handleInviteAdminRequest,
  isRecord,
  parseJsonText,
  type InviteAdminHandlerDeps,
  type InviteAdminServerEnv,
} from '../_shared/invite-admin.ts';

/** The function's environment: what Supabase injects, plus the secrets the owner sets. */
export interface AccountsEnv extends InviteAdminServerEnv {
  /** Injected JSON dictionaries of the project's API keys, by key name. */
  readonly SUPABASE_PUBLISHABLE_KEYS?: string | undefined;
  readonly SUPABASE_SECRET_KEYS?: string | undefined;
  /** The one web site whose pages may read this function's replies. */
  readonly SITE_URL?: string | undefined;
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
 * The `accounts` function: the owner's invite administration for hosted sites. The caller
 * check, the actions and the replies are `handleInviteAdminRequest`'s; this adds only the
 * project's keys and the cross-origin headers a browser needs. CORS is not the access check.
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
  const response = await handleInviteAdminRequest(
    request,
    { ...env, SUPABASE_ANON_KEY: anonKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey },
    deps,
  );
  response.headers.set('Vary', 'Origin');
  if (origin !== null) response.headers.set('Access-Control-Allow-Origin', origin);
  return response;
}
