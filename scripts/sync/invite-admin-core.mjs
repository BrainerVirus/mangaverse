// Owner invite administration core for the CLI (scripts/sync/manage-invites.mjs) and its
// node tests. The single implementation is shared with the `accounts` Edge Function. It is
// erasable TypeScript with no imports, so Node (>= 23.6, CI runs 24) loads it with type
// stripping, and the CLI and the endpoints can never drift apart.

export {
  INVITE_ADMIN_PATH,
  InviteAdminError,
  cloudflareRevocationStore,
  createInviteAdmin,
  handleInviteAdminRequest,
  normalizeInviteEmail,
  parseDisabledUsers,
} from "../../supabase/functions/_shared/invite-admin.ts";
