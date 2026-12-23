// Runs the key setup against a throwaway home, a copy of public-keys.ts and a fake `gh`, so no real
// key, environment or secret is ever touched.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { setupKeys, SetupStop } from "./setup-keys.mjs";

const SCRIPT = fileURLToPath(new URL("./setup-keys.mjs", import.meta.url));
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PUBLIC_KEYS = join(ROOT, "packages/extensions/src/core/catalog/public-keys.ts");
const FILES = [
  "mangaverse-catalog-backup-v1.pem",
  "mangaverse-catalog-nightly-backup-v1.pem",
  "mangaverse-catalog-nightly-v1.pem",
  "mangaverse-catalog-v1.pem",
];
const OWNER = { id: 7, login: "owner" };

// Keeps its state in a JSON file and logs every call with its stdin. `failOn` makes the calls whose
// arguments contain that text fail once.
const FAKE_GH = `#!${process.execPath}
const { readFileSync, writeFileSync } = require("node:fs");
const file = process.env.FAKE_GH_STATE;
const state = JSON.parse(readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const input = readFileSync(0, "utf8");
const line = args.join(" ");
state.calls.push({ args, input });
const finish = (code, out, error) => {
  writeFileSync(file, JSON.stringify(state));
  if (out) process.stdout.write(JSON.stringify(out));
  if (error) process.stderr.write(error);
  process.exit(code);
};
if (state.failOn && line.includes(state.failOn)) {
  state.failOn = null;
  finish(1, null, "gh: Server Error (HTTP 500)");
}
const found = (value) => (value ? finish(0, value) : finish(1, null, "gh: Not Found (HTTP 404)"));
if (args[0] === "secret") {
  const name = args[args.indexOf("--env") + 1];
  state.clock += 1;
  state.secrets[name] = { value: input, updated_at: "t" + state.clock };
  finish(0);
}
const path = args.find((arg) => arg === "user" || arg.startsWith("repos/"));
const method = args.includes("--method") ? args[args.indexOf("--method") + 1] : "GET";
const [, , , section, name, sub] = path.split("/");
if (path === "user") found(state.user);
if (!section) found(state.repo);
if (section === "actions") found(state.repoSecret);
const environment = state.environments[name];
if (sub === "secrets") {
  const secret = state.secrets[name];
  found(secret && { updated_at: secret.updated_at });
}
if (sub === "deployment-branch-policies") {
  if (method === "POST") environment.branches.push(JSON.parse(input));
  found({ total_count: environment.branches.length, branch_policies: environment.branches });
}
if (method === "PUT") {
  const body = JSON.parse(input);
  const rules = [{ type: "branch_policy" }];
  if (state.returnsWaitTimer) rules.push({ type: "wait_timer", wait_timer: body.wait_timer });
  if (body.reviewers && !state.ignoreReviewers) {
    rules.push({
      type: "required_reviewers",
      prevent_self_review: body.prevent_self_review,
      reviewers: body.reviewers.map(({ type, id }) => ({ type, reviewer: { id, login: "owner" } })),
    });
  }
  state.environments[name] = {
    can_admins_bypass: true,
    protection_rules: rules,
    deployment_branch_policy: body.deployment_branch_policy,
    branches: [],
  };
  finish(0);
}
found(environment);
`;

let root;
let home;
let keysDir;
let publicKeysFile;
let env;
let output;

const readState = () => JSON.parse(readFileSync(env.FAKE_GH_STATE, "utf8"));
const changeState = (change) => {
  const state = readState();
  change(state);
  writeFileSync(env.FAKE_GH_STATE, JSON.stringify(state));
};
const run = (options = {}) =>
  setupKeys({ home, publicKeysFile, env, log: (line) => output.push(line), ...options });
const readKeyFiles = () =>
  Object.fromEntries(FILES.map((name) => [name, readFileSync(join(keysDir, name), "utf8")]));
const publicOf = (pem) => createPublicKey(createPrivateKey(pem)).export({ format: "jwk" }).x;
const writes = () =>
  readState().calls.filter(({ args }) => args[0] === "secret" || args.includes("--method"));
/** The real file may already list the owner's keys, so the tests start from its empty form. */
const writeEmptySource = () => {
  const [header] = readFileSync(PUBLIC_KEYS, "utf8").split(
    "export const SOURCE_CATALOG_PUBLIC_KEYS",
  );
  const empty = "SOURCE_CATALOG_PUBLIC_KEYS: SourceCatalogKeys = { stable: [], nightly: [] };";
  writeFileSync(publicKeysFile, `${header}export const ${empty}\n`);
};
const refusal = (pattern) => (error) => error instanceof SetupStop && pattern.test(error.message);
/** A refusal must leave GitHub, the source and the key folder as they were. */
const refusesUntouched = (pattern) => {
  const snapshot = () => ({
    writes: writes().length,
    source: readFileSync(publicKeysFile, "utf8"),
    files: existsSync(keysDir) ? readdirSync(keysDir) : null,
  });
  const before = snapshot();
  assert.throws(() => run(), refusal(pattern));
  assert.deepEqual(snapshot(), before);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "catalog-keys-"));
  home = join(root, "home");
  keysDir = join(home, "mangaverse-keys");
  publicKeysFile = join(root, "public-keys.ts");
  output = [];
  mkdirSync(home);
  writeEmptySource();
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GH, { mode: 0o755 });
  env = {
    PATH: [bin, dirname(process.execPath)].join(delimiter),
    HOME: home,
    GH_CONFIG_DIR: join(root, "gh-config"),
    GH_TOKEN: "fake",
    FAKE_GH_STATE: join(root, "gh.json"),
  };
  writeFileSync(
    env.FAKE_GH_STATE,
    JSON.stringify({
      calls: [],
      clock: 0,
      user: OWNER,
      repo: { permissions: { admin: true } },
      environments: {},
      secrets: {},
    }),
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("a first run", () => {
  it("creates four different private keys only the owner can read", () => {
    run();
    assert.equal(statSync(keysDir).mode & 0o777, 0o700);
    assert.deepEqual(
      readdirSync(keysDir).filter((name) => name !== "setup-progress.json"),
      FILES,
    );
    for (const name of FILES) assert.equal(statSync(join(keysDir, name)).mode & 0o777, 0o600);
    assert.equal(new Set(Object.values(readKeyFiles()).map(publicOf)).size, 4);
  });

  it("writes formatted source that lists each public key under its channel", async () => {
    run();
    const files = readKeyFiles();
    const entry = (keyId, role) => ({ keyId, role, publicKey: publicOf(files[`${keyId}.pem`]) });
    const { SOURCE_CATALOG_PUBLIC_KEYS } = await import(pathToFileURL(publicKeysFile).href);
    assert.deepEqual(SOURCE_CATALOG_PUBLIC_KEYS, {
      stable: [
        entry("mangaverse-catalog-v1", "active"),
        entry("mangaverse-catalog-backup-v1", "backup"),
      ],
      nightly: [
        entry("mangaverse-catalog-nightly-v1", "active"),
        entry("mangaverse-catalog-nightly-backup-v1", "backup"),
      ],
    });
    const source = readFileSync(publicKeysFile, "utf8");
    const formatted = spawnSync(
      process.execPath,
      [join(ROOT, "node_modules/oxfmt/bin/oxfmt"), "--stdin-filepath", PUBLIC_KEYS],
      { cwd: ROOT, input: source, encoding: "utf8" },
    );
    assert.equal(formatted.stdout, source, formatted.stderr);
  });

  it("limits both environments to main and makes the owner approve production", () => {
    run();
    const { production, nightly } = readState().environments;
    for (const environment of [production, nightly]) {
      assert.deepEqual(environment.branches, [{ name: "main", type: "branch" }]);
      assert.deepEqual(environment.deployment_branch_policy, {
        protected_branches: false,
        custom_branch_policies: true,
      });
    }
    const reviewers = (environment) =>
      environment.protection_rules
        .filter((rule) => rule.type === "required_reviewers")
        .flatMap((rule) => rule.reviewers.map(({ reviewer }) => reviewer.id));
    assert.deepEqual(reviewers(production), [OWNER.id]);
    assert.deepEqual(reviewers(nightly), []);
  });

  it("uploads each active key to its own environment and never a backup key", () => {
    run();
    const files = readKeyFiles();
    const { secrets, calls } = readState();
    assert.equal(secrets.production.value, files["mangaverse-catalog-v1.pem"]);
    assert.equal(secrets.nightly.value, files["mangaverse-catalog-nightly-v1.pem"]);
    assert.deepEqual(Object.keys(secrets).sort(), ["nightly", "production"]);
    const inputs = calls.map(({ input }) => input).join("\n");
    assert.ok(!inputs.includes(files["mangaverse-catalog-backup-v1.pem"]));
    assert.ok(!inputs.includes(files["mangaverse-catalog-nightly-backup-v1.pem"]));
  });

  it("keeps private material out of the output, the arguments and the progress file", () => {
    run();
    const visible = [
      ...output,
      ...readState().calls.flatMap(({ args }) => args),
      readFileSync(join(keysDir, "setup-progress.json"), "utf8"),
      readFileSync(publicKeysFile, "utf8"),
    ].join("\n");
    assert.ok(!visible.includes("PRIVATE KEY"));
    for (const pem of Object.values(readKeyFiles())) {
      assert.ok(!visible.includes(pem.split("\n")[1]));
      assert.ok(!visible.includes(createPrivateKey(pem).export({ format: "jwk" }).d));
    }
  });
});

describe("the steps left for the owner", () => {
  const untick = /untick "Allow administrators to bypass/;

  it("asks to untick the admin bypass of production only", () => {
    run();
    assert.match(output.at(-1), untick);
    assert.match(output.at(-1), /choose "production"/);
    assert.doesNotMatch(output.at(-1), /choose "nightly"/);
  });

  it("no longer asks once the bypass is off", () => {
    run();
    changeState((state) => {
      state.environments.production.can_admins_bypass = false;
    });
    run();
    assert.doesNotMatch(output.at(-1), untick);
    assert.match(output.at(-1), /1\. Copy the whole folder/);
  });
});

describe("running again", () => {
  it("accepts its own environments when GitHub returns the zero wait timer", () => {
    changeState((state) => {
      state.returnsWaitTimer = true;
    });
    run();
    const before = writes().length;
    run();
    assert.equal(writes().length, before);
  });

  for (const name of ["production", "nightly"]) {
    it(`stores the same key again when the ${name} upload could not be confirmed`, () => {
      changeState((state) => {
        state.failOn = `environments/${name}/secrets/`;
      });
      assert.throws(() => run(), refusal(/HTTP 500/));
      assert.ok(readState().secrets[name], "the upload itself went through");
      const files = readKeyFiles();
      run();
      assert.deepEqual(readKeyFiles(), files);
      const { secrets } = readState();
      assert.equal(secrets.production.value, files["mangaverse-catalog-v1.pem"]);
      assert.equal(secrets.nightly.value, files["mangaverse-catalog-nightly-v1.pem"]);
      const before = writes().length;
      run();
      assert.equal(writes().length, before, "the upload is now recorded");
    });
  }

  it("deletes private-key files left by a killed run and nothing else", () => {
    mkdirSync(keysDir, { mode: 0o700 });
    const leftover = join(keysDir, `${FILES[0]}.4242.tmp`);
    const other = join(keysDir, "notes.4242.tmp");
    for (const path of [leftover, other]) writeFileSync(path, "x", { mode: 0o600 });
    run({ dryRun: true });
    assert.ok(existsSync(leftover));
    assert.ok(output.some((line) => line.startsWith(`would delete ${leftover}`)));
    run();
    assert.ok(!existsSync(leftover));
    assert.ok(existsSync(other));
    assert.ok(output.some((line) => line.startsWith(`Deleted ${leftover}`)));
  });

  it("changes nothing after a complete run", () => {
    run();
    const before = { files: readKeyFiles(), writes: writes().length };
    run();
    assert.deepEqual({ files: readKeyFiles(), writes: writes().length }, before);
  });

  for (const [step, failOn] of [
    ["creating an environment", "--method PUT"],
    ["limiting it to main", "--method POST"],
    ["storing the first secret", "secret set"],
    [
      "creating the second environment",
      "PUT repos/BrainerVirus/mv-recipes-directory/environments/nightly",
    ],
    ["storing the second secret", "--env nightly"],
  ]) {
    it(`continues with the same keys after a failure while ${step}`, () => {
      changeState((state) => {
        state.failOn = failOn;
      });
      assert.throws(() => run(), refusal(/HTTP 500/));
      const files = readKeyFiles();
      run();
      assert.deepEqual(readKeyFiles(), files);
      const { secrets, environments } = readState();
      assert.equal(secrets.production.value, files["mangaverse-catalog-v1.pem"]);
      assert.equal(secrets.nightly.value, files["mangaverse-catalog-nightly-v1.pem"]);
      assert.equal(environments.production.branches.length, 1);
      assert.equal(environments.nightly.branches.length, 1);
      assert.equal(readState().clock, 2, "each secret is stored once");
    });
  }

  it("creates only the missing keys when key creation was interrupted", () => {
    run();
    const kept = readFileSync(join(keysDir, FILES[0]), "utf8");
    rmSync(join(keysDir, FILES[1]));
    rmSync(join(keysDir, "setup-progress.json"));
    changeState((state) => Object.assign(state, { environments: {}, secrets: {} }));
    writeEmptySource();
    run();
    assert.equal(readFileSync(join(keysDir, FILES[0]), "utf8"), kept);
    assert.ok(existsSync(join(keysDir, FILES[1])));
  });
});

describe("refusing to replace anything", () => {
  it("stops when setup was finished and the key folder deleted", () => {
    run();
    rmSync(keysDir, { recursive: true });
    refusesUntouched(/already lists public keys/);
    assert.ok(!existsSync(keysDir));
  });

  it("stops when the source lists other keys", () => {
    run();
    const source = readFileSync(publicKeysFile, "utf8");
    writeFileSync(publicKeysFile, source.replace(/publicKey: '.{4}/, "publicKey: 'AAAA"));
    refusesUntouched(/differ from/);
  });

  it("stops when a secret was stored or changed by somebody else", () => {
    run();
    changeState((state) => {
      state.secrets.nightly.updated_at = "later";
    });
    refusesUntouched(/already exists in "nightly"/);
  });

  it("stops before creating keys when a secret already exists", () => {
    run();
    rmSync(keysDir, { recursive: true });
    writeEmptySource();
    refusesUntouched(/New keys would not match it/);
  });

  it("stops on a repository-wide signing secret", () => {
    changeState((state) => {
      state.repoSecret = { updated_at: "t" };
    });
    refusesUntouched(/repository-wide secret/);
  });

  const protection = (reviewerIds, extra = []) => ({
    protection_rules: [
      { type: "branch_policy" },
      ...(reviewerIds.length > 0
        ? [
            {
              type: "required_reviewers",
              prevent_self_review: false,
              reviewers: reviewerIds.map((id) => ({
                type: "User",
                reviewer: { id, login: `u${id}` },
              })),
            },
          ]
        : []),
      ...extra,
    ],
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    branches: [{ name: "main", type: "branch" }],
  });
  for (const { what, name, environment, message } of [
    {
      what: "no approval",
      name: "production",
      environment: protection([]),
      message: /reviewers are nobody/,
    },
    {
      what: "another reviewer",
      name: "production",
      environment: protection([OWNER.id, 8]),
      message: /reviewers are u7, u8/,
    },
    {
      what: "an unexpected approval",
      name: "nightly",
      environment: protection([OWNER.id]),
      message: /expected nobody/,
    },
    {
      what: "a wait timer",
      name: "nightly",
      environment: protection([], [{ type: "wait_timer", wait_timer: 30 }]),
      message: /wait_timer/,
    },
    {
      what: "every branch allowed",
      name: "nightly",
      environment: { ...protection([]), deployment_branch_policy: null },
      message: /not limited to chosen branches/,
    },
    {
      what: "another branch allowed",
      name: "nightly",
      environment: { ...protection([]), branches: [{ name: "main" }, { name: "dev" }] },
      message: /expected only branch main/,
    },
    {
      what: "a tag named main",
      name: "nightly",
      environment: { ...protection([]), branches: [{ name: "main", type: "tag" }] },
      message: /tag main/,
    },
  ]) {
    it(`stops when ${name} exists with ${what}`, () => {
      changeState((state) => {
        state.environments[name] = environment;
      });
      refusesUntouched(message);
    });
  }

  it("stops on a key file or folder other users can read", () => {
    run();
    chmodSync(join(keysDir, FILES[0]), 0o644);
    refusesUntouched(/chmod 600/);
    chmodSync(join(keysDir, FILES[0]), 0o600);
    chmodSync(keysDir, 0o755);
    refusesUntouched(/chmod 700/);
  });

  it("stops on a damaged key file and keeps it", () => {
    mkdirSync(keysDir, { mode: 0o700 });
    writeFileSync(join(keysDir, FILES[0]), "half a key", { mode: 0o600 });
    refusesUntouched(/not an Ed25519 private key/);
    assert.equal(readFileSync(join(keysDir, FILES[0]), "utf8"), "half a key");
  });

  it("stops when gh is signed in as somebody who is not an admin", () => {
    changeState((state) => {
      state.repo.permissions.admin = false;
    });
    refusesUntouched(/not an admin/);
  });

  it("stores no key when GitHub leaves production without approval", () => {
    changeState((state) => {
      state.ignoreReviewers = true;
    });
    assert.throws(() => run(), refusal(/No key was stored there/));
    assert.deepEqual(readState().secrets, {});
  });
});

describe("the command", () => {
  const command = (...args) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: "utf8" });

  it("only looks during a dry run", () => {
    run({ dryRun: true });
    assert.equal(writes().length, 0);
    assert.ok(!existsSync(keysDir));
    assert.match(output.join("\n"), /would create environment "production".*owner must approve/);
  });

  it("refuses a real run outside a terminal, before calling gh", () => {
    const result = command();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /your own terminal/);
    assert.equal(readState().calls.length, 0);
    assert.ok(!existsSync(keysDir));
  });

  for (const value of ["child_process", "http,CHILD_PROCESS", "child*", "*"]) {
    it(`refuses NODE_DEBUG=${value}, which would print the keys`, () => {
      env.NODE_DEBUG = value;
      refusesUntouched(/NODE_DEBUG/);
      assert.equal(readState().calls.length, 0);
    });
  }

  it("accepts a NODE_DEBUG that does not cover child processes", () => {
    env.NODE_DEBUG = "http,net";
    run({ dryRun: true });
    assert.match(output[0], /Dry run/);
  });

  it("still runs on a Node without import.meta.main", () => {
    const hook = `import { registerHooks } from "node:module";
      registerHooks({ load(url, context, next) {
        const loaded = next(url, context);
        if (!url.endsWith("/setup-keys.mjs")) return loaded;
        return { ...loaded, source: "import.meta.main = undefined;" + loaded.source };
      } });`;
    const result = spawnSync(
      process.execPath,
      ["--import", `data:text/javascript,${encodeURIComponent(hook)}`, SCRIPT, "--dryrun"],
      { env, encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage/);
  });

  it("refuses an unknown option instead of ignoring it", () => {
    const result = command("--dryrun");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage/);
    assert.equal(readState().calls.length, 0);
  });
});
