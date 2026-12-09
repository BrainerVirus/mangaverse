import assert from "node:assert/strict";
import test from "node:test";

import { findUserByEmail, normalizeInviteEmail } from "./provision-email.mjs";

// GoTrue stores and signs in with a lowercased address. A rerun typed with other
// casing must find the existing user and rotate it, not try to create a duplicate
// (which GoTrue refuses with 422 email_exists, failing the whole run).
const users = [
  { id: "a", email: "alice@example.test" },
  { id: "b", email: "bob@example.test" },
];

test("a provisioned user is found whatever casing and spacing the owner typed", () => {
  assert.equal(findUserByEmail(users, "Alice@Example.TEST")?.id, "a");
  assert.equal(findUserByEmail(users, "  bob@example.test ")?.id, "b");
});

test("an unknown address is not matched", () => {
  assert.equal(findUserByEmail(users, "carol@example.test"), undefined);
  assert.equal(findUserByEmail([{ id: "x" }], "carol@example.test"), undefined);
});

test("the invite address is normalized the way GoTrue stores it", () => {
  assert.equal(normalizeInviteEmail("  Alice@Example.TEST "), "alice@example.test");
});
