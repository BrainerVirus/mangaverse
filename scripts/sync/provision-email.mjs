// Email matching for the owner provisioning script (#500), kept importable so it is
// unit-tested without a Supabase stack. GoTrue stores and signs in with a trimmed,
// lowercased address, so the script compares and creates in that same form.

/** The address as GoTrue stores it. */
export function normalizeInviteEmail(raw) {
  return raw.trim().toLowerCase();
}

/** Finds the auth user provisioned for `email` in an Admin API user list. */
export function findUserByEmail(users, email) {
  const wanted = normalizeInviteEmail(email);
  return users.find(
    (user) => typeof user.email === "string" && normalizeInviteEmail(user.email) === wanted,
  );
}
