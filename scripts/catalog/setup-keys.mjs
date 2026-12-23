// `pnpm catalog:setup-keys`: the owner's one-time setup of the source catalogue signing keys.
// See docs/source-catalog.md, "Creating the keys". Every check runs before the first change, and
// the script never replaces a key, an environment or a secret; the one exception is a secret whose
// upload by this script was interrupted. Private keys go to the key folder
// and to `gh secret set` over stdin; they are never printed and never passed as an argument.
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "BrainerVirus/mv-recipes-directory";
const BRANCH = "main";
const SECRET = "CATALOG_SIGNING_KEY";
const PUBLIC_KEYS_PATH = "packages/extensions/src/core/catalog/public-keys.ts";
const PROGRESS_FILE = "setup-progress.json";
const EMPTY_KEYS =
  "export const SOURCE_CATALOG_PUBLIC_KEYS: SourceCatalogKeys = { stable: [], nightly: [] };\n";

const CHANNELS = [
  {
    channel: "stable",
    environment: "production",
    needsApproval: true,
    active: "mangaverse-catalog-v1",
    backup: "mangaverse-catalog-backup-v1",
  },
  {
    channel: "nightly",
    environment: "nightly",
    needsApproval: false,
    active: "mangaverse-catalog-nightly-v1",
    backup: "mangaverse-catalog-nightly-backup-v1",
  },
];
const KEY_IDS = CHANNELS.flatMap(({ active, backup }) => [active, backup]);

/** An expected refusal; its message is written for the owner. */
export class SetupStop extends Error {}

function lstatOrNull(path) {
  return lstatSync(path, { throwIfNoEntry: false }) ?? null;
}

function modeOf(stat) {
  return (stat.mode & 0o777).toString(8).padStart(4, "0");
}

// --- Key files ---------------------------------------------------------------------------------

/** The raw 32-byte public key as base64url, or null when the text is not an Ed25519 private key. */
function publicKeyOf(pem) {
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "ed25519") return null;
    return createPublicKey(key).export({ format: "jwk" }).x;
  } catch {
    return null;
  }
}

/** Reads the keys that already exist. Reports problems instead of repairing them. */
function readKeys(keysDir, problems) {
  const keys = new Map();
  const dir = lstatOrNull(keysDir);
  if (!dir) return keys;
  if (!dir.isDirectory()) {
    problems.push(`${keysDir} exists but is not a folder.`);
    return keys;
  }
  if (modeOf(dir) !== "0700") {
    problems.push(`${keysDir} has mode ${modeOf(dir)}, expected 0700. Fix: chmod 700 "${keysDir}"`);
  }
  for (const id of KEY_IDS) {
    const path = join(keysDir, `${id}.pem`);
    const stat = lstatOrNull(path);
    if (!stat) continue;
    if (!stat.isFile()) {
      problems.push(`${path} is not a regular file.`);
      continue;
    }
    if (modeOf(stat) !== "0600") {
      problems.push(`${path} has mode ${modeOf(stat)}, expected 0600. Fix: chmod 600 "${path}"`);
      continue;
    }
    const pem = readFileSync(path, "utf8");
    const publicKey = publicKeyOf(pem);
    if (publicKey) keys.set(id, { pem, publicKey });
    else problems.push(`${path} is not an Ed25519 private key. It was left as it is.`);
  }
  if (new Set([...keys.values()].map((key) => key.publicKey)).size !== keys.size) {
    problems.push(`Two files in ${keysDir} hold the same key. All four must be different.`);
  }
  return keys;
}

/** Creates a complete private file or nothing. `link` fails when the name is already taken. */
function writeNewPrivateFile(path, text) {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
    chmodSync(temporary, 0o600);
    linkSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Private-key files that a killed run left behind. No run ever reads them. */
function findLeftovers(keysDir) {
  if (!lstatOrNull(keysDir)?.isDirectory()) return [];
  return readdirSync(keysDir)
    .filter(
      (name) => KEY_IDS.some((id) => name.startsWith(`${id}.pem.`)) && /\.\d+\.tmp$/.test(name),
    )
    .map((name) => join(keysDir, name));
}

function createKey(keysDir, id) {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  writeNewPrivateFile(join(keysDir, `${id}.pem`), pem);
  return { pem, publicKey: publicKeyOf(pem) };
}

// --- Public keys in the source -------------------------------------------------------------------

function renderPublicKeys(keys) {
  const entry = (keyId, role) =>
    [
      "    {",
      `      keyId: '${keyId}',`,
      `      role: '${role}',`,
      `      publicKey: '${keys.get(keyId).publicKey}',`,
      "    },",
    ].join("\n");
  const lists = CHANNELS.map(
    ({ channel, active, backup }) =>
      `  ${channel}: [\n${entry(active, "active")}\n${entry(backup, "backup")}\n  ],`,
  );
  return `export const SOURCE_CATALOG_PUBLIC_KEYS: SourceCatalogKeys = {\n${lists.join("\n")}\n};\n`;
}

// --- Upload record -------------------------------------------------------------------------------
// GitHub never returns a secret's value. This file remembers which uploads this script made, so a
// second run can tell them from a secret somebody else stored. An upload is recorded as pending
// before it starts, so a run that stops before the result is known can store the same key again.
// It holds nothing private.

function readProgress(keysDir) {
  try {
    const value = JSON.parse(readFileSync(join(keysDir, PROGRESS_FILE), "utf8"));
    return value && typeof value === "object" ? value : {};
  } catch {
    // Missing or damaged: no upload counts as ours, so an existing secret stops the run.
    return {};
  }
}

function saveProgress(keysDir, progress) {
  const path = join(keysDir, PROGRESS_FILE);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(progress, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

// --- GitHub --------------------------------------------------------------------------------------

/** With this on, Node prints every `spawnSync` input, which would show the private keys. */
function debugShowsKeys(nodeDebug) {
  return (nodeDebug ?? "").split(",").some((entry) => {
    const pattern = entry
      .trim()
      .split("*")
      .map((part) => part.replace(/[^\w]/g, "\\$&"))
      .join(".*");
    return new RegExp(`^${pattern}$`, "i").test("child_process");
  });
}

function createGitHub(env) {
  const run = (args, input) => {
    const result = spawnSync("gh", args, {
      env: { ...env, GH_PROMPT_DISABLED: "1" },
      input: input ?? "",
      encoding: "utf8",
    });
    if (result.error?.code === "ENOENT") {
      throw new SetupStop("The GitHub CLI (gh) is not installed. See https://cli.github.com");
    }
    if (result.error) throw new SetupStop(`gh could not run: ${result.error.message}`);
    return result;
  };
  const failed = (what, result) =>
    new SetupStop(`GitHub refused: ${what}.\n${(result.stderr ?? "").trim()}`);
  const api = (args, input) => run(["api", "--hostname", "github.com", ...args], input);

  return {
    /** Parsed JSON, or null when it does not exist. */
    get(path) {
      const result = api([path]);
      if (result.status === 0) return JSON.parse(result.stdout);
      if (/HTTP 404/.test(result.stderr)) return null;
      throw failed(`reading ${path}`, result);
    },
    send(method, path, body) {
      const result = api(["--method", method, path, "--input", "-"], JSON.stringify(body));
      if (result.status !== 0) throw failed(`${method} ${path}`, result);
    },
    setSecret(environment, value) {
      const target = ["--repo", `github.com/${REPO}`, "--env", environment];
      const result = run(["secret", "set", SECRET, ...target], value);
      if (result.status !== 0) throw failed(`storing ${SECRET} in ${environment}`, result);
    },
  };
}

const environmentPath = (name) => `repos/${REPO}/environments/${name}`;
const policiesPath = (name) => `${environmentPath(name)}/deployment-branch-policies`;
const secretPath = (name) => `${environmentPath(name)}/secrets/${SECRET}`;

function readOwner(github) {
  const user = github.get("user");
  if (!user?.id) throw new SetupStop("gh is not signed in to github.com. Run: gh auth login");
  const repo = github.get(`repos/${REPO}`);
  if (!repo) throw new SetupStop(`${user.login} cannot see ${REPO}. Check: gh auth status`);
  if (!repo.permissions?.admin) {
    throw new SetupStop(`${user.login} is not an admin of ${REPO}. Check: gh auth status`);
  }
  return user;
}

function protectionProblems(environment, needsApproval, user) {
  const problems = [];
  const policy = environment.deployment_branch_policy;
  if (!policy?.custom_branch_policies || policy.protected_branches) {
    problems.push(`it is not limited to chosen branches`);
  }
  let reviewers = [];
  for (const rule of environment.protection_rules ?? []) {
    if (rule.type === "branch_policy") continue;
    if (rule.type === "wait_timer" && rule.wait_timer === 0) continue;
    if (rule.type === "required_reviewers") {
      reviewers = rule.reviewers ?? [];
      if (rule.prevent_self_review) problems.push("you could not approve your own runs");
    } else problems.push(`it has an extra rule: ${rule.type}`);
  }
  const names = reviewers.map(({ reviewer }) => reviewer?.login ?? reviewer?.slug ?? "unknown");
  const onlyOwner =
    reviewers.length === 1 && reviewers[0].type === "User" && reviewers[0].reviewer?.id === user.id;
  if (needsApproval && !onlyOwner) {
    problems.push(`its reviewers are ${names.join(", ") || "nobody"}, expected ${user.login}`);
  }
  if (!needsApproval && names.length > 0) {
    problems.push(`its reviewers are ${names.join(", ")}, expected nobody`);
  }
  return problems;
}

/**
 * `missing`, `no-branch` or `ready`. `no-branch` is what an interrupted run leaves: every setting
 * is right and no branch may deploy yet. Anything else that differs is reported.
 */
function readEnvironment(github, { environment: name, needsApproval }, user, problems) {
  const environment = github.get(environmentPath(name));
  if (!environment) return "missing";
  const found = protectionProblems(environment, needsApproval, user);
  let branches = [];
  if (environment.deployment_branch_policy?.custom_branch_policies) {
    branches = github.get(policiesPath(name))?.branch_policies ?? [];
    const onlyMain =
      branches.length === 1 && branches[0].name === BRANCH && branches[0].type !== "tag";
    if (branches.length > 0 && !onlyMain) {
      const list = branches.map((branch) => `${branch.type ?? "branch"} ${branch.name}`);
      found.push(`it allows ${list.join(", ")}, expected only branch ${BRANCH}`);
    }
  }
  if (found.length > 0) {
    problems.push(
      `The GitHub environment "${name}" already exists with other settings: ${found.join("; ")}.`,
    );
  }
  return branches.length === 0 ? "no-branch" : "ready";
}

// --- The run -------------------------------------------------------------------------------------

/** Reads everything and changes nothing. Throws when anything is not as this script would leave it. */
function inspect({ keysDir, publicKeysFile, github }) {
  const problems = [];
  const user = readOwner(github);
  const keys = readKeys(keysDir, problems);
  const missingKeys = KEY_IDS.filter((id) => !lstatOrNull(join(keysDir, `${id}.pem`)));
  const progress = readProgress(keysDir);

  const source = readFileSync(publicKeysFile, "utf8");
  const sourceIsEmpty = source.includes(EMPTY_KEYS);
  if (!sourceIsEmpty && missingKeys.length > 0) {
    problems.push(
      `${PUBLIC_KEYS_PATH} already lists public keys, but these private keys are not in ` +
        `${keysDir}: ${missingKeys.join(", ")}. If setup was finished before, there is nothing to do.`,
    );
  } else if (!sourceIsEmpty && keys.size === KEY_IDS.length) {
    if (!source.includes(renderPublicKeys(keys))) {
      problems.push(`${PUBLIC_KEYS_PATH} already lists public keys that differ from ${keysDir}.`);
    }
  }

  if (github.get(`repos/${REPO}/actions/secrets/${SECRET}`)) {
    problems.push(
      `${REPO} has a repository-wide secret ${SECRET}. Every job could sign with it. ` +
        "Find out where it came from and delete it first.",
    );
  }

  const channels = CHANNELS.map((channel) => {
    const { environment, active } = channel;
    const state = readEnvironment(github, channel, user, problems);
    const secret = state === "missing" ? null : github.get(secretPath(environment));
    const ours = progress[environment];
    const sameKey = ours !== undefined && ours.publicKey === keys.get(active)?.publicKey;
    const interrupted = sameKey && ours.pending === true;
    if (secret && missingKeys.length > 0) {
      problems.push(
        `${SECRET} already exists in "${environment}", but these private keys are not in ` +
          `${keysDir}: ${missingKeys.join(", ")}. New keys would not match it.`,
      );
    } else if (secret && !interrupted) {
      if (!sameKey || ours.updatedAt !== secret.updated_at) {
        problems.push(
          `${SECRET} already exists in "${environment}", and there is no record that this script ` +
            "stored it. GitHub cannot show its value. If you are sure it may be replaced, delete " +
            `it and run this again: gh secret delete ${SECRET} --repo ${REPO} --env ${environment}`,
        );
      }
    }
    return { ...channel, state, hasSecret: secret !== null && !interrupted };
  });

  if (problems.length > 0) {
    throw new SetupStop(
      `Nothing was changed. Fix this first:\n${problems.map((line) => `- ${line}`).join("\n")}`,
    );
  }
  const leftovers = findLeftovers(keysDir);
  return { user, keys, missingKeys, leftovers, progress, source, sourceIsEmpty, channels };
}

function planLines({ user, missingKeys, leftovers, sourceIsEmpty, channels }, keysDir) {
  const line = (todo, text) => `${todo ? "would" : "done: "} ${text}`;
  return [
    ...leftovers.map((path) => line(true, `delete ${path}, left by an interrupted run`)),
    ...KEY_IDS.map((id) =>
      line(missingKeys.includes(id), `create ${join(keysDir, `${id}.pem`)} (0600)`),
    ),
    line(sourceIsEmpty, `write the four public keys to ${PUBLIC_KEYS_PATH}`),
    ...channels.flatMap(({ environment, needsApproval, state, active, hasSecret }) => [
      line(
        state !== "ready",
        `create environment "${environment}" in ${REPO}: branch ${BRANCH} only, ` +
          (needsApproval ? `${user.login} must approve` : "no approval"),
      ),
      line(!hasSecret, `store ${active} as ${SECRET} in "${environment}"`),
    ]),
  ];
}

function setUpEnvironment(github, channel, user) {
  const { environment: name, needsApproval, state } = channel;
  if (state === "missing") {
    github.send("PUT", environmentPath(name), {
      wait_timer: 0,
      prevent_self_review: false,
      reviewers: needsApproval ? [{ type: "User", id: user.id }] : null,
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    });
  }
  github.send("POST", policiesPath(name), { name: BRANCH, type: "branch" });

  // The key is stored next, so make sure GitHub really applied the protection.
  const problems = [];
  if (readEnvironment(github, channel, user, problems) !== "ready" || problems.length > 0) {
    throw new SetupStop(
      [
        `GitHub did not apply the settings of "${name}". No key was stored there.`,
        ...problems,
      ].join("\n"),
    );
  }
}

function apply(found, { keysDir, publicKeysFile, github, log }) {
  const { user, keys, missingKeys, leftovers, progress, source, sourceIsEmpty, channels } = found;
  mkdirSync(keysDir, { recursive: true, mode: 0o700 });
  for (const path of leftovers) {
    rmSync(path);
    log(`Deleted ${path}, left by an interrupted run`);
  }
  for (const id of missingKeys) {
    keys.set(id, createKey(keysDir, id));
    log(`Created ${join(keysDir, `${id}.pem`)}`);
  }
  if (sourceIsEmpty) {
    writeFileSync(publicKeysFile, source.replace(EMPTY_KEYS, renderPublicKeys(keys)));
    log(`Wrote the public keys to ${PUBLIC_KEYS_PATH}`);
  }
  for (const channel of channels) {
    const { environment, active, state, hasSecret } = channel;
    if (state !== "ready") {
      setUpEnvironment(github, channel, user);
      log(`Set up the GitHub environment "${environment}"`);
    }
    if (hasSecret) continue;
    const { pem, publicKey } = keys.get(active);
    progress[environment] = { publicKey, pending: true };
    saveProgress(keysDir, progress);
    github.setSecret(environment, pem);
    const updatedAt = github.get(secretPath(environment))?.updated_at;
    if (!updatedAt) throw new SetupStop(`GitHub does not list ${SECRET} in "${environment}".`);
    progress[environment] = { publicKey, updatedAt };
    saveProgress(keysDir, progress);
    log(`Stored ${active} as ${SECRET} in "${environment}"`);
  }
  // Only the settings page can turn this off, so it becomes a step for the owner.
  return channels
    .filter(({ needsApproval }) => needsApproval)
    .map(({ environment }) => environment)
    .filter((name) => github.get(environmentPath(name))?.can_admins_bypass !== false);
}

function nextSteps(keysDir, bypassable) {
  const steps = [
    ...bypassable.map(
      (name) => `Make the approval of "${name}" binding for admins too. Open
     https://github.com/${REPO}/settings/environments
   choose "${name}", untick "Allow administrators to bypass configured protection rules"
   and save.`,
    ),
    `Copy the whole folder ${keysDir} to offline storage, such as a USB stick.`,
    `Check the copy. This must print nothing:
     diff -rq "${keysDir}" /path/to/the/copy`,
    `Delete the folder from this computer:
     rm -r "${keysDir}"`,
    `Commit this file and open a PR. It holds public keys only:
     ${PUBLIC_KEYS_PATH}`,
  ];
  return `
Done. What is left for you:

${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}

Never share the .pem files or paste them anywhere.`;
}

export function setupKeys({ home, publicKeysFile, env, log, dryRun = false }) {
  if (debugShowsKeys(env.NODE_DEBUG)) {
    throw new SetupStop(
      "NODE_DEBUG includes child_process, which would print the private keys. Run: unset NODE_DEBUG",
    );
  }
  const context = {
    keysDir: join(home, "mangaverse-keys"),
    publicKeysFile,
    github: createGitHub(env),
    log,
  };
  const found = inspect(context);
  if (dryRun) {
    log("Dry run. Nothing was changed.");
    for (const line of planLines(found, context.keysDir)) log(line);
    return;
  }
  let bypassable;
  try {
    bypassable = apply(found, context);
  } catch (error) {
    log("\nStopped part way. Fix the problem below and run the same command again.");
    log("Keys that were already created are kept and used again.\n");
    throw error;
  }
  log(nextSteps(context.keysDir, bypassable));
}

function main(args) {
  const dryRun = args.includes("--dry-run");
  const unknown = args.filter((arg) => arg !== "--dry-run" && arg !== "--");
  if (unknown.length > 0) {
    throw new SetupStop("Usage: pnpm catalog:setup-keys [--dry-run]");
  }
  if (!dryRun && (process.env.CI || !process.stdin.isTTY || !process.stdout.isTTY)) {
    throw new SetupStop(
      "Run this yourself in your own terminal, not in CI or an agent session. Only --dry-run works here.",
    );
  }
  setupKeys({
    home: homedir(),
    publicKeysFile: fileURLToPath(new URL(`../../${PUBLIC_KEYS_PATH}`, import.meta.url)),
    env: process.env,
    log: console.log,
    dryRun,
  });
}

/** `import.meta.main` needs Node 24.2; on an older one the command would silently do nothing. */
function isCommand() {
  const started = process.argv[1];
  if (!started || !existsSync(started)) return false;
  return realpathSync(started) === realpathSync(fileURLToPath(import.meta.url));
}

if (isCommand()) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof SetupStop)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
