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
