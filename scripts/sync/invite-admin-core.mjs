// Owner invite administration core for the CLI (scripts/sync/manage-invites.mjs) and its
// node tests. The single implementation lives in the web server module, which is erasable
// TypeScript with no imports, so Node (>= 23.6, CI runs 24) loads it with type stripping.
// One copy means the CLI and `POST /api/invite-admin` can never drift apart.

export {
  INVITE_ADMIN_PATH,
  InviteAdminError,
  cloudflareRevocationStore,
  createInviteAdmin,
  handleInviteAdminRequest,
  normalizeInviteEmail,
  parseDisabledUsers,
} from "../../apps/web/app/lib/invite-admin.server.ts";
