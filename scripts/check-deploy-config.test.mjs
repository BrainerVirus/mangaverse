import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { artifactDefects, readDeployEnv } from "./check-deploy-config.mjs";

const env = { SUPABASE_URL: "https://ref.supabase.co", SUPABASE_ANON_KEY: "anon" };

function defects(profile, channel, code) {
  const directory = mkdtempSync(join(tmpdir(), "mangaverse-artifact-"));
  try {
    writeFileSync(join(directory, "app.js"), `"https://ref.supabase.co";"anon";${code}`);
    return artifactDefects(
      profile,
      readDeployEnv({ ...env, MANGAVERSE_CHANNEL: channel }),
      directory,
    ).join("\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("the built web app must carry exactly the channel it was built for", () => {
  const nightly = '"mangaverse-channel:nightly";"mangaverse-developer-tools"';
  const stable = '"mangaverse-channel:stable"';
  assert.equal(defects("web-served", "nightly", nightly), "");
  assert.equal(defects("web-served", "", stable), "");
  assert.match(defects("web-served", "nightly", stable), /not built for the nightly channel/);
  assert.match(defects("web-served", "stable", nightly), /not built for the stable channel/);
  assert.match(defects("web-served", "stable", ""), /found: no channel/);
  assert.match(defects("web-served", "stable", nightly + stable), /not built for the stable/);
  assert.match(
    defects("web-served", "stable", `${stable};"mangaverse-developer-tools"`),
    /has the developer tools/,
  );
  assert.match(
    defects("web-served", "nightly", '"mangaverse-channel:nightly"'),
    /lacks the developer tools/,
  );
  // Desktop reads its channel from the installed version.
  assert.equal(defects("desktop-release", "", ""), "");
});
