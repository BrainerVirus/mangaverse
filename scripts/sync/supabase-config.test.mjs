import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { jsoncToJson, magicLinkSubject } from "./supabase-config.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("reads the magic-link subject from the repo's config.jsonc", () => {
  const text = readFileSync(join(repoRoot, "supabase", "config.jsonc"), "utf8");
  const subject = magicLinkSubject(text);
  assert.equal(typeof subject, "string");
  assert.match(text, new RegExp(`"subject":\\s*${JSON.stringify(subject)}`));
});

test("follows a changed subject through comments, block comments and trailing commas", () => {
  const text = `{
    // "subject": "commented out",
    "auth": { /* "subject": "block" */
      "site_url": "http://127.0.0.1:3000", // a URL keeps its //
      "email": {
        "template": {
          "magic_link": {
            "subject"  :   "Changed \\"code\\" // not a comment",
            "content_path": "./supabase/templates/magic_link.html",
          },
        },
      },
    },
  }`;
  assert.equal(magicLinkSubject(text), 'Changed "code" // not a comment');
  assert.equal(JSON.parse(jsoncToJson(text)).auth.site_url, "http://127.0.0.1:3000");
});

test("returns undefined when the subject is missing, empty or the file is malformed", () => {
  assert.equal(magicLinkSubject('{ "auth": { "email": {} } }'), undefined);
  assert.equal(
    magicLinkSubject(
      '{ "auth": { "email": { "template": { "magic_link": { "subject": " " } } } } }',
    ),
    undefined,
  );
  assert.equal(magicLinkSubject('{ "auth": '), undefined);
});

test("sealed account byte limit migration enforces SG009 under the account lock", () => {
  const migration = readFileSync(
    join(repoRoot, "supabase", "migrations", "20261226160000_sealed_account_limit.sql"),
    "utf8",
  );
  assert.match(migration, /create table sync\.sealed_limits\b/i);
  assert.match(migration, /alter table sync\.sealed_limits enable row level security/i);
  assert.match(migration, /alter table sync\.sealed_limits force row level security/i);
  assert.match(migration, /create function sync\.set_sealed_account_byte_limit\(/i);
  assert.match(migration, /grant execute on function sync\.set_sealed_account_byte_limit\(bigint\) to service_role/i);
  assert.match(migration, /create or replace function sync\.push_sealed\(/i);
  assert.match(migration, /sync\.lock_my_account\(\)/i);
  assert.match(migration, /errcode = 'SG009'/);
  assert.match(migration, /v_used_bytes > v_limit and v_used_bytes > v_start_bytes/);

  const pgTap = readFileSync(
    join(repoRoot, "supabase", "tests", "09_sealed_store_test.sql"),
    "utf8",
  );
  assert.match(pgTap, /'sealed_limits: account_byte_limit singleton updated_at'/);
  assert.match(pgTap, /'SG009'/);
});
