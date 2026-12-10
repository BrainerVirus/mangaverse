/**
 * Nitro plugin: mounts the owner-only `POST /api/invite-admin` endpoint
 * (`app/lib/invite-admin.server.ts`, contract in `docs/invite-admin.md`).
 *
 * Every value it needs is read from the server process environment at request time,
 * never from the build: Vite's `envPrefix` cannot inline `SUPABASE_SERVICE_ROLE_KEY`,
 * `INVITE_ADMIN_OWNER_USER_ID` or the Cloudflare token into a client chunk. Without
 * them the path answers `404` like any unknown route.
 *
 * Like `security-headers.ts`, it must be listed in the Nitro `plugins` option of
 * `vite.config.ts` (the Vite integration does not scan `server/plugins`).
 */
import { randomBytes } from 'node:crypto';
import { definePlugin } from 'nitro';
import { INVITE_ADMIN_PATH, handleInviteAdminRequest } from '../../app/lib/invite-admin.server.js';

export default definePlugin((nitro) => {
  const inner = nitro.fetch;
  nitro.fetch = (request) => {
    if (new URL(request.url).pathname !== INVITE_ADMIN_PATH) return inner(request);
    return handleInviteAdminRequest(
      request,
      {
        SUPABASE_URL: process.env.SUPABASE_URL,
        SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
        SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
        INVITE_ADMIN_OWNER_USER_ID: process.env.INVITE_ADMIN_OWNER_USER_ID,
        CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
        CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
        GATEWAY_KV_NAMESPACE_ID: process.env.GATEWAY_KV_NAMESPACE_ID,
      },
      {
        fetchImpl: fetch,
        // Audit lines carry ids and outcomes only (see InviteAuditEvent).
        log: (line) => process.stdout.write(`${line}\n`),
        randomSecret: () => randomBytes(24).toString('hex'),
      },
    );
  };
});
