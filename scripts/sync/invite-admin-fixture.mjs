// In-memory fake of the services invite administration talks to: GoTrue, PostgREST's
// sync.accounts, the OTP endpoint and the gateway's KV list. Shared by the core and the
// Edge Function tests. No network, no real account, no real code.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export const API = "http://supabase.test";
export const SERVICE_KEY = "service-role-SECRET-9f2c";
export const SECRET_API_KEY = "sb_secret_SECRET-41d8";
export const ANON_KEY = "anon-public-key";
export const CF_TOKEN = "cloudflare-token-SECRET-77aa";
export const RESEND_KEY = "re_SECRET-5a3e";
export const TOKEN_HASH = "sign-in-token-hash-SECRET";
export const RANDOM_SECRET = "random-password-SECRET-0b1d";
export const OWNER_TOKEN = "owner-access-token-SECRET";
export const OTHER_TOKEN = "other-access-token-SECRET";
const SECRETS = [
  SERVICE_KEY,
  SECRET_API_KEY,
  CF_TOKEN,
  RESEND_KEY,
  RANDOM_SECRET,
  OWNER_TOKEN,
  OTHER_TOKEN,
];

/** In-memory Supabase + Cloudflare KV. Records every request (method + path) it serves. */
export function fakeBackend({ otpStatus = 200, mailStatus = 200, failPath } = {}) {
  /** Invite rows as `sync.invites` keeps them; `mails` as Resend received them. */
  const invites = [];
  const mails = [];
  const users = new Map();
  const markers = new Map();
  const records = new Map();
  const kv = { value: null, entries: new Map() };
  const requests = [];
  const otpRequests = [];
  const ownerId = randomUUID();
  const otherId = randomUUID();
  users.set(ownerId, {
    id: ownerId,
    email: "owner@example.test",
    email_confirmed_at: "2026-12-01T00:00:00Z",
    created_at: "2026-12-01T00:00:00Z",
    last_sign_in_at: "2026-12-02T00:00:00Z",
    banned_until: null,
    app_metadata: {},
  });
  markers.set(ownerId, { user_id: ownerId, generation: 0 });

  const reply = (status, body) =>
    new Response(
      body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body),
      {
        status,
        headers: { "Content-Type": "application/json" },
      },
    );

  // A legacy service_role JWT goes on both headers. An sb_secret_ key is not a JWT: only
  // `apikey` may carry it.
  const isService = (headers) =>
    (headers.apikey === SERVICE_KEY && headers.Authorization === `Bearer ${SERVICE_KEY}`) ||
    (headers.apikey === SECRET_API_KEY && headers.Authorization === undefined);

  async function fetchImpl(input, init = {}) {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = init.headers ?? {};
    const body = init.body === undefined ? undefined : JSON.parse(String(init.body));
    requests.push(`${method} ${url.host === "api.cloudflare.com" ? "kv" : url.pathname}`);
    if (failPath !== undefined && url.pathname.startsWith(failPath))
      return reply(500, { message: `boom ${SERVICE_KEY}` });

    if (url.host === "api.resend.com") {
      if (headers.Authorization !== `Bearer ${RESEND_KEY}`) return reply(401, {});
      if (mailStatus === 200) mails.push(body);
      return reply(mailStatus, {});
    }

    if (url.host === "api.cloudflare.com") {
      if (headers.Authorization !== `Bearer ${CF_TOKEN}`) return reply(403, {});
      if (url.pathname.endsWith("/keys") && method === "GET") {
        const prefix = url.searchParams.get("prefix") ?? "";
        const result = [...kv.entries.keys()]
          .filter((name) => name.startsWith(prefix))
          .sort()
          .map((name) => ({ name }));
        return reply(200, { success: true, result, result_info: { cursor: "" } });
      }
      const valueMatch = url.pathname.match(/\/values\/(.+)$/);
      const key = valueMatch ? decodeURIComponent(valueMatch[1]) : "disabled-users";
      if (method === "GET") {
        if (key === "disabled-users") {
          return kv.value === null ? reply(404, {}) : reply(200, kv.value);
        }
        return kv.entries.has(key) ? reply(200, kv.entries.get(key)) : reply(404, {});
      }
      if (method === "DELETE") {
        if (key === "disabled-users") kv.value = null;
        else kv.entries.delete(key);
        return reply(200, { success: true });
      }
      if (key === "disabled-users") kv.value = String(init.body);
      else kv.entries.set(key, String(init.body));
      return reply(200, { success: true });
    }

    if (url.pathname === "/auth/v1/user") {
      if (headers.apikey !== ANON_KEY) return reply(401, {});
      if (headers.Authorization === `Bearer ${OWNER_TOKEN}`) return reply(200, { id: ownerId });
      if (headers.Authorization === `Bearer ${OTHER_TOKEN}`) return reply(200, { id: otherId });
      return reply(401, {});
    }

    if (url.pathname === "/auth/v1/otp") {
      if (headers.apikey !== ANON_KEY || headers.Authorization !== undefined) return reply(401, {});
      assert.equal(body.create_user, false, "the code request never creates a user");
      otpRequests.push(body.email);
      return reply(otpStatus, {});
    }

    if (!isService(headers)) return reply(401, {});

    if (url.pathname === "/auth/v1/admin/users" && method === "GET") {
      const page = Number(url.searchParams.get("page"));
      const perPage = Number(url.searchParams.get("per_page"));
      const all = [...users.values()];
      return reply(200, { users: all.slice((page - 1) * perPage, page * perPage) });
    }
    if (url.pathname === "/auth/v1/admin/users" && method === "POST") {
      assert.equal(body.email_confirm, true);
      assert.equal(typeof body.password, "string");
      if ([...users.values()].some((user) => user.email === body.email))
        return reply(422, { error_code: "email_exists" });
      const id = randomUUID();
      users.set(id, {
        id,
        email: body.email,
        email_confirmed_at: "2026-12-10T00:00:00Z",
        created_at: "2026-12-10T00:00:00Z",
        last_sign_in_at: null,
        banned_until: null,
        app_metadata: {},
      });
      return reply(200, { id, email: body.email });
    }
    const userMatch = url.pathname.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]+)$/);
    if (userMatch) {
      const user = users.get(userMatch[1]);
      if (user === undefined) return reply(404, {});
      if (method === "GET") return reply(200, user);
      if (method === "PUT") {
        if (body.ban_duration === "none") user.banned_until = null;
        else if (typeof body.ban_duration === "string") user.banned_until = "2126-01-01T00:00:00Z";
        if (body.app_metadata) {
          for (const [key, value] of Object.entries(body.app_metadata)) {
            if (value === null) delete user.app_metadata[key];
            else user.app_metadata[key] = value;
          }
        }
        return reply(200, user);
      }
      if (method === "DELETE") {
        users.delete(user.id);
        // The FU11 trigger: the marker and synced rows go in the same transaction.
        markers.delete(user.id);
        records.delete(user.id);
        return reply(200, {});
      }
    }
    if (url.pathname === "/auth/v1/admin/generate_link") {
      assert.equal(body.type, "magiclink");
      return reply(200, { hashed_token: TOKEN_HASH, email_otp: "000000" });
    }
    // The database's own rules are proven by supabase/tests/03_invite_test.sql.
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1];
    if (rpc !== undefined) {
      assert.equal(headers["Content-Profile"], "sync");
      const allowed = (id) => markers.has(id) && !users.get(id)?.last_sign_in_at;
      const open = invites.find((row) => row.hash === body.p_code_hash && allowed(row.user_id));
      if (rpc === "mint_invite_link") {
        if (!allowed(body.p_user_id)) return reply(400, { code: "22023" });
        for (const row of invites) if (row.user_id === body.p_user_id) row.hash = null;
        const expires_at = "2026-12-31T10:00:00+00:00";
        const invite_id = randomUUID();
        invites.push({ invite_id, user_id: body.p_user_id, hash: body.p_code_hash, expires_at });
        return reply(200, JSON.stringify(expires_at));
      }
      if (rpc === "peek_invite_link")
        return reply(200, open ? { user_id: open.user_id, expires_at: open.expires_at } : "null");
      if (rpc === "redeem_invite_link") {
        if (open === undefined) return reply(200, "null");
        open.hash = null;
        return reply(200, { invite_id: open.invite_id, user_id: open.user_id });
      }
      if (rpc === "restore_invite_link") {
        invites.find((row) => row.invite_id === body.p_invite_id).hash = body.p_code_hash;
        return reply(200, "true");
      }
    }
    if (url.pathname === "/rest/v1/accounts") {
      assert.equal(headers["Accept-Profile"], "sync");
      const only = url.searchParams.get("user_id")?.replace(/^eq\./, "");
      if (method === "GET") {
        const rows = [...markers.values()].filter(
          (row) => only === undefined || row.user_id === only,
        );
        return reply(200, rows);
      }
      if (method === "POST") {
        for (const row of body) {
          if (!markers.has(row.user_id))
            markers.set(row.user_id, { user_id: row.user_id, generation: row.generation ?? 0 });
        }
        return reply(201);
      }
      if (method === "DELETE") {
        markers.delete(only);
        // The database trigger: disabling closes the account's links.
        for (const row of invites) if (row.user_id === only) row.hash = null;
        return reply(204);
      }
    }
    return reply(404, {});
  }

  return {
    invites,
    mails,
    fetchImpl,
    users,
    markers,
    records,
    kv,
    requests,
    otpRequests,
    ownerId,
    otherId,
  };
}

export function assertNoSecrets(text, label) {
  for (const secret of SECRETS) assert.ok(!text.includes(secret), `${label} leaked a secret`);
  assert.ok(!/password/i.test(text), `${label} mentions a password`);
}
