import { handleAccountsRequest } from './handler.ts';

Deno.serve((request) =>
  handleAccountsRequest(
    request,
    {
      SUPABASE_URL: Deno.env.get('SUPABASE_URL'),
      SUPABASE_PUBLISHABLE_KEYS: Deno.env.get('SUPABASE_PUBLISHABLE_KEYS'),
      SUPABASE_SECRET_KEYS: Deno.env.get('SUPABASE_SECRET_KEYS'),
      SUPABASE_ANON_KEY: Deno.env.get('SUPABASE_ANON_KEY'),
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
      INVITE_ADMIN_OWNER_USER_ID: Deno.env.get('INVITE_ADMIN_OWNER_USER_ID'),
      SITE_URL: Deno.env.get('SITE_URL'),
      RESEND_API_KEY: Deno.env.get('RESEND_API_KEY'),
      INVITE_EMAIL_FROM: Deno.env.get('INVITE_EMAIL_FROM'),
      CLOUDFLARE_ACCOUNT_ID: Deno.env.get('CLOUDFLARE_ACCOUNT_ID'),
      CLOUDFLARE_API_TOKEN: Deno.env.get('CLOUDFLARE_API_TOKEN'),
      GATEWAY_KV_NAMESPACE_ID: Deno.env.get('GATEWAY_KV_NAMESPACE_ID'),
    },
    {
      fetchImpl: fetch,
      // Audit lines carry ids and outcomes only (see InviteAuditEvent).
      // oxlint-disable-next-line no-console -- the console is the function's log
      log: (line) => console.info(line),
      randomSecret: () =>
        Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
    },
  ),
);
