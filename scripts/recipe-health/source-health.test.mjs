import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildKit, writeKit } from "./build.mjs";
import * as health from "./source-health.mjs";

const DAY_MS = 86_400_000;
const FILE = "demo.recipe.json";
const SECRETS = [
  "203.0.113.7",
  "s3cr3t",
  "gw-bearer-secret",
  "signin-password-secret",
  "Just a moment",
  "https://demo.site",
];
const examples = new URL("../../packages/extensions-sdk/src/recipe/examples/", import.meta.url);

/** Stands in for `gh api`: the issues live in a file, and every write is logged. */
const FAKE_GH = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const store = JSON.parse(fs.readFileSync(process.env.FAKE_GH_STORE, "utf8"));
const method = args.includes("--method") ? args[args.indexOf("--method") + 1] : "GET";
const target = args.find((arg) => arg.startsWith("repos/"));
if (args[0] !== "api" || !target.startsWith("repos/owner/repo/issues")) process.exit(9);
if (store.refuse === method) {
  console.error("gh: refused for token s3cr3t (HTTP 403)");
  process.exit(1);
}
let reply;
if (method === "GET") reply = [store.issues];
else {
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  store.writes.push({ method, target, input });
  const number = Number(target.split("/")[4]);
  if (method === "PATCH") reply = Object.assign(store.issues.find((i) => i.number === number), input);
  else if (target.endsWith("/comments")) reply = {};
  else {
    reply = { number: store.issues.length + 1, state: "open", state_reason: null,
      created_at: new Date().toISOString(), user: { login: "github-actions[bot]" }, ...input };
    store.issues.push(reply);
  }
  fs.writeFileSync(process.env.FAKE_GH_STORE, JSON.stringify(store));
}
console.log(JSON.stringify(reply));
`;

/** Stands in for the test command: prints the wanted report, with things a site could send. */
const FAKE_COMMAND = `
import { readFileSync, writeFileSync } from "node:fs";
writeFileSync("arguments.json", JSON.stringify(process.argv.slice(2)));
writeFileSync("child-env.json", JSON.stringify({
  hasGatewayToken: Boolean(process.env.MANGAVERSE_GATEWAY_TOKEN),
  hasSignin: Boolean(process.env.MANGAVERSE_GATEWAY_SIGNIN),
  hasGhToken: Boolean(process.env.GH_TOKEN),
}));
if (process.env.GH_TOKEN) throw new Error("the test command must not get the token");
if (process.env.MANGAVERSE_GATEWAY_SIGNIN) throw new Error("the test command must not get raw sign-in credentials");
const { exitCode, crash, hang, ...report } = JSON.parse(readFileSync("answer.json", "utf8"));
if (hang) await new Promise((resolve) => setTimeout(resolve, 600_000));
console.error("https://demo.site/?token=s3cr3t 203.0.113.7 gw-bearer-secret");
if (crash) throw new Error("https://demo.site/?token=s3cr3t");
console.log(JSON.stringify({ exitCode, ...report }));
process.exitCode = exitCode;
`;

const request = (status) => ({
  operation: "search",
  url: "https://demo.site/?token=s3cr3t",
  status,
  error: "from 203.0.113.7",
});
const answer = (exitCode, problem, status = 200) => ({
  exitCode,
  recipe: { id: "demo", name: "Just a moment", version: "1.2.3" },
  requests: [request(status)],
  operations: [
    {
      operation: "search",
      results: [{ title: "Just a moment" }],
      problems: problem ? [{ operation: "search", severity: "error", ...problem }] : [],
    },
  ],
});
const PASS = answer(0);
const BLOCKED = answer(
  2,
  { code: "extensions.sdk.request.http_error", message: "203.0.113.7 https://demo.site" },
  403,
);
const BROKEN = answer(1, {
  code: "extensions.recipe.parse.missing",
  field: "title",
  message: "Just a moment 203.0.113.7",
});

const NOT_PLANNED = { state: "closed", state_reason: "not_planned" };

let kit;
let folder;
before(async () => {
  kit = await buildKit("0".repeat(40));
  folder = await mkdtemp(path.join(tmpdir(), "source-health-"));
});
after(() => rm(folder, { recursive: true, force: true }));

async function createRepository({ commitDaysAgo = 1 } = {}) {
  const cwd = await mkdtemp(path.join(folder, "repo-"));
  await writeKit(kit, cwd);
  await writeFile(path.join(cwd, "scripts/recipe-test.mjs"), FAKE_COMMAND);
  await mkdir(path.join(cwd, "recipes"));
  await mkdir(path.join(cwd, "bin"));
  const inside = (name) => path.join(cwd, name);
  await writeFile(inside("bin/gh"), FAKE_GH);
  await chmod(inside("bin/gh"), 0o755);
  const setRecipe = (name, source = "https://demo.site") =>
    writeFile(inside(`recipes/${name}`), JSON.stringify({ source }));
  await setRecipe(FILE);

  const readStore = async () => JSON.parse(await readFile(inside("store.json"), "utf8"));
  const writeStore = (store) => writeFile(inside("store.json"), JSON.stringify(store));
  await writeStore({ issues: [], writes: [] });
  const commit = (daysAgo) => {
    const date = new Date(Date.now() - daysAgo * DAY_MS).toISOString();
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"].concat([
        "-c",
        `core.hooksPath=${inside("no-hooks")}`,
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "x",
      ]),
      { cwd, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } },
    );
  };
  execFileSync("git", ["init", "-q"], { cwd });
  commit(commitDaysAgo);

  const step = (args, env) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["scripts/source-health.mjs", ...args],
      { cwd, encoding: "utf8", env: { PATH: `${inside("bin")}:${process.env.PATH}`, ...env } },
    );
    return { status, output: stdout + stderr };
  };
  /** The second half of a daily run, on the results that the first half left. */
  const report = async (checked = { output: "" }, { dryRun = false } = {}) => {
    const store = await readStore();
    await writeStore({ ...store, writes: [] });
    const reported = step(
      ["report", "out/results.json", "out/state.json", ...(dryRun ? ["--dry-run"] : [])],
      {
        FAKE_GH_STORE: inside("store.json"),
        GH_TOKEN: "s3cr3t",
        GITHUB_REPOSITORY: "owner/repo",
        GITHUB_RUN_ID: "42",
        HEALTH_ASSIGNEE: "owner",
      },
    );
    const { issues, writes } = await readStore();
    const output = checked.output + reported.output;
    for (const secret of SECRETS) {
      assert.ok(!output.includes(secret), `log has ${secret}: ${output}`);
      assert.ok(!JSON.stringify(writes).includes(secret), `issue has ${secret}`);
    }
    return { code: reported.status, output, issues, writes };
  };
  /** One daily run. Returns its log, its exit code and what it wrote to GitHub. */
  const day = async (reply, { checkArgs = [], checkEnv = {}, dryRun = false } = {}) => {
    await writeFile(inside("answer.json"), JSON.stringify(reply));
    const checked = step(["check", "out/results.json", ...checkArgs], checkEnv);
    assert.equal(checked.status, 0, checked.output);
    return report(checked, { dryRun });
  };
  /** Closes or reopens an issue as a person would. */
  const byHand = async (number, change) => {
    const store = await readStore();
    Object.assign(
      store.issues.find((issue) => issue.number === number),
      change,
    );
    await writeStore(store);
  };
  /** The first half with other limits. Returns its results. */
  const checkWithin = async (limits, reply) => {
    await writeFile(inside("answer.json"), JSON.stringify(reply));
    const code = `import { check } from "./scripts/source-health.mjs";
      await check("out/results.json", ${JSON.stringify(limits)});`;
    execFileSync(process.execPath, ["--input-type=module", "-e", code], { cwd });
    return JSON.parse(await readFile(inside("out/results.json"), "utf8"));
  };
  const age = async (days) => {
    const state = JSON.parse(await readFile(inside("out/state.json"), "utf8"));
    for (const entry of Object.values(state.sources)) entry.notedAt -= days * DAY_MS;
    await writeFile(inside("out/state.json"), JSON.stringify(state));
  };
  return {
    cwd,
    inside,
    step,
    day,
    report,
    byHand,
    checkWithin,
    age,
    commit,
    setRecipe,
    readStore,
    writeStore,
  };
}

test("the second failed run in a row opens one assigned issue; a pass closes it", async () => {
  const { day } = await createRepository();
  const first = await day(BLOCKED);
  assert.equal(first.code, 0);
  assert.deepEqual(first.writes, []);

  const second = await day(BLOCKED);
  assert.equal(second.code, 0);
  assert.equal(second.writes.length, 1);
  const [{ title, body, assignees }] = second.issues;
  assert.equal(title, "demo: the site cannot be reached from GitHub");
  assert.deepEqual(assignees, ["owner"]);
  assert.match(body, /runs from GitHub's servers, which some sites block/);
  assert.match(body, /search: the site answered HTTP 403/);
  assert.match(body, /recipes\/demo\.recipe\.json` \(1\.2\.3\)/);

  assert.deepEqual((await day(BLOCKED)).writes, []);

  const passed = await day(PASS);
  assert.equal(passed.issues[0].state, "closed");
  assert.equal(passed.issues[0].state_reason, "completed");
  assert.match(passed.writes.at(-1).input.body, /passes again/);

  // The count starts again.
  assert.deepEqual((await day(BLOCKED)).writes, []);
  assert.equal((await day(BLOCKED)).issues.length, 2);
});

test("a pass between two failures opens nothing", async () => {
  const { day } = await createRepository();
  for (const reply of [BROKEN, PASS, BROKEN]) assert.deepEqual((await day(reply)).writes, []);
});

test("a recipe problem reads differently from an unreachable site", async () => {
  const { day } = await createRepository();
  await day(BROKEN);
  const { issues } = await day(BROKEN);
  assert.equal(issues[0].title, "demo: the recipe needs a fix");
  assert.match(issues[0].body, /\*\*Recipe problem\.\*\*/);
  assert.match(issues[0].body, /search: extensions\.recipe\.parse\.missing \(field title\)/);
  assert.doesNotMatch(issues[0].body, /Site unreachable/);
});

test("a long break gets a weekly comment on the same issue", async () => {
  const { day, age } = await createRepository();
  await day(BROKEN);
  await day(BROKEN);
  await age(7);
  const { issues, writes } = await day(BROKEN);
  assert.equal(issues.length, 1);
  assert.equal(writes.length, 1);
  assert.match(writes[0].input.body, /Still failing/);
  assert.deepEqual((await day(BROKEN)).writes, []);
});

test("a failure that changes for two runs updates the same issue", async () => {
  const { day } = await createRepository();
  await day(BLOCKED);
  await day(BLOCKED);
  assert.deepEqual((await day(BROKEN)).writes, []);
  const { issues, writes } = await day(BROKEN);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].title, "demo: the recipe needs a fix");
  assert.match(writes.at(-1).input.body, /The failure changed/);
});

test("losing the state file never duplicates an issue or a comment", async () => {
  const { day, inside } = await createRepository();
  await day(BLOCKED);
  await day(BLOCKED);
  await rm(inside("out/state.json"));
  for (let run = 0; run < 3; run += 1) assert.deepEqual((await day(BLOCKED)).writes, []);
});

test("closing as not planned mutes that kind of failure only", async () => {
  const { day, byHand } = await createRepository();
  await day(BLOCKED);
  await day(BLOCKED);
  await byHand(1, NOT_PLANNED);
  const muted = await day(BLOCKED);
  assert.deepEqual(muted.writes, []);
  assert.match(muted.output, /muted/);
  assert.deepEqual((await day(BROKEN)).writes, []);
  assert.equal((await day(BROKEN)).issues.length, 2);
});

test("a mute outlives a newer issue about the other kind of failure", async () => {
  const { day, byHand } = await createRepository();
  await day(BLOCKED);
  await day(BLOCKED);
  await byHand(1, NOT_PLANNED);
  await day(BROKEN);
  assert.equal((await day(BROKEN)).issues.length, 2);
  assert.equal((await day(PASS)).issues[1].state, "closed");
  for (let run = 0; run < 3; run += 1) assert.deepEqual((await day(BLOCKED)).writes, []);

  // Now the other kind is muted as well.
  await day(BROKEN);
  assert.equal((await day(BROKEN)).issues.length, 3);
  await byHand(3, NOT_PLANNED);
  for (const reply of [BLOCKED, BLOCKED, BROKEN, BROKEN, BLOCKED, BLOCKED]) {
    assert.deepEqual((await day(reply)).writes, []);
  }

  // Reopening undoes one mute only.
  await byHand(1, { state: "open", state_reason: "reopened" });
  await day(PASS);
  await day(BLOCKED);
  assert.equal((await day(BLOCKED)).issues.length, 4);
  await day(PASS);
  await day(BROKEN);
  assert.deepEqual((await day(BROKEN)).writes, []);
});

test("a muted failure leaves an open issue about the other kind alone", async () => {
  const { day, age, byHand } = await createRepository();
  await day(BLOCKED);
  await day(BLOCKED);
  await byHand(1, NOT_PLANNED);
  await day(BROKEN);
  const { title, body } = (await day(BROKEN)).issues[1];
  await age(7);
  for (let run = 0; run < 3; run += 1) {
    const { issues, writes, output } = await day(BLOCKED);
    assert.deepEqual(writes, []);
    assert.deepEqual([issues[1].title, issues[1].body], [title, body]);
    assert.match(output, /muted: issue #1/);
  }
  // The open issue still follows its own kind.
  assert.match((await day(BROKEN)).writes[0].input.body, /Still failing/);
});

test("an issue from someone else cannot hide a broken source", async () => {
  const { day, writeStore } = await createRepository();
  await writeStore({
    issues: [
      {
        number: 1,
        state: "open",
        body: `<!-- source-health ${FILE} site-unreachable -->`,
        user: { login: "stranger" },
      },
    ],
    writes: [],
  });
  await day(BLOCKED);
  const { writes } = await day(BLOCKED);
  assert.equal(writes.length, 1);
  assert.match(writes[0].target, /\/issues$/);
});

test("a crash of the test command fails the run and blames no source", async () => {
  const { day } = await createRepository();
  for (let run = 0; run < 3; run += 1) {
    const { code, writes, output } = await day({ exitCode: 1, crash: true });
    assert.equal(code, 1);
    assert.deepEqual(writes, []);
    assert.match(output, /the test command itself failed/);
  }
});

test("a refused GitHub call fails the run, and the next run tries again", async () => {
  const { day, readStore, writeStore } = await createRepository();
  await day(BLOCKED);
  await writeStore({ ...(await readStore()), refuse: "POST" });
  const refused = await day(BLOCKED);
  assert.equal(refused.code, 1);
  assert.match(refused.output, /GitHub refused a request \(HTTP 403\)/);
  await writeStore({ ...(await readStore()), refuse: undefined });
  assert.equal((await day(BLOCKED)).issues.length, 1);
});

test("a removed recipe closes its issue, and example sources are not tested", async () => {
  const { day, inside, setRecipe } = await createRepository();
  await day(BLOCKED);
  await day(BLOCKED);
  await rm(inside(`recipes/${FILE}`));
  await setRecipe("sample.recipe.json", "https://fixture.example.com");
  const { issues, output } = await day(BLOCKED);
  assert.equal(issues[0].state, "closed");
  assert.match(output, /sample\.recipe\.json: skipped/);
});

test("a recipe can have its own search text", async () => {
  const { cwd, day, inside } = await createRepository();
  const used = async () => JSON.parse(await readFile(inside("arguments.json"), "utf8"));
  await day(PASS);
  assert.deepEqual(await used(), [`recipes/${FILE}`, "--json"]);
  await writeFile(inside("source-health.json"), JSON.stringify({ [FILE]: { query: "-a title" } }));
  await day(PASS);
  assert.deepEqual((await used()).slice(2), ["--query=-a title"]);

  for (const wrong of ["{", "[1]", JSON.stringify({ "gone.json": { query: "x" } })]) {
    await writeFile(inside("source-health.json"), wrong);
    const { status, stderr } = spawnSync(
      process.execPath,
      ["scripts/source-health.mjs", "check", "out/results.json"],
      { cwd, encoding: "utf8" },
    );
    assert.equal(status, 1);
    assert.match(stderr, /^source-health\.json /);
  }
});

test("a quiet repository gets one reminder before GitHub stops the schedule", async () => {
  const { day, commit } = await createRepository({ commitDaysAgo: 46 });
  const { issues } = await day(PASS);
  assert.equal(issues.length, 1);
  assert.match(issues[0].title, /will stop soon/);
  assert.deepEqual(issues[0].assignees, ["owner"]);
  const stops = new Date(Date.now() + 14 * DAY_MS).toISOString().slice(0, 10);
  assert.ok(issues[0].body.includes(stops), issues[0].body);
  assert.deepEqual((await day(PASS)).writes, []);
  commit(0);
  assert.equal((await day(PASS)).issues[0].state, "closed");
});

test("a commit dated before the reminder and pushed after it does not stop later reminders", async () => {
  const { day, commit, byHand, readStore } = await createRepository({ commitDaysAgo: 100 });
  await day(PASS);
  // The reminder is from 50 days ago; the commit is from 51 days ago and was pushed after it.
  await byHand(1, {
    ...{ state: "closed", state_reason: "completed" },
    created_at: new Date(Date.now() - 50 * DAY_MS).toISOString(),
  });
  commit(51);
  assert.ok(Date.parse((await readStore()).issues[0].created_at) > Date.now() - 51 * DAY_MS);
  assert.equal((await day(PASS)).issues.length, 2);
});

test("a reminder closed by hand stays closed until the next commit", async () => {
  const { day, commit, byHand } = await createRepository({ commitDaysAgo: 50 });
  await day(PASS);
  await byHand(1, { state: "closed", state_reason: "completed" });
  assert.deepEqual((await day(PASS)).writes, []);
  commit(46);
  assert.equal((await day(PASS)).issues.length, 2);
});

test("slow sources cannot use up the job: the rest is not tested and the run says so", async () => {
  const { day, checkWithin, report, setRecipe } = await createRepository();
  await day(BLOCKED);
  const { issues } = await day(BLOCKED);
  await setRecipe("a.recipe.json");
  await setRecipe("z.recipe.json");
  const hang = { exitCode: 0, hang: true };

  const cut = await checkWithin({ totalMs: 500, day: 1 }, hang);
  // Another source is first every day, so the last one gets its turn.
  assert.deepEqual(
    cut.map(({ file, outcome }) => [file, outcome]),
    [FILE, "z.recipe.json", "a.recipe.json"].map((file) => [file, "not-tested"]),
  );
  const after = await report();
  assert.equal(after.code, 1);
  assert.deepEqual(after.writes, []);
  assert.deepEqual(after.issues, issues);
  assert.match(after.output, /z\.recipe\.json: not tested, the run was out of time/);
  assert.match(after.output, /schedule: active/);

  // A source that uses its own limit is a failure of that source.
  const slow = await checkWithin({ sourceMs: 200 }, hang);
  for (const { outcome } of slow) assert.equal(outcome, "site-unreachable");
});

test("the time for all sources leaves the job time to update the issues", () => {
  const job = Number(/timeout-minutes: (\d+)/.exec(kit[".github/workflows/source-health.yml"])[1]);
  assert.ok(health.CHECK_TIMEOUT_MS <= (job - 15) * 60_000);
});

test("the bundled command runs alone and matches the exit codes", async () => {
  const cwd = await mkdtemp(path.join(folder, "alone-"));
  await writeKit(kit, cwd);
  const recipe = path.join(cwd, "fixture.json");
  await cp(new URL("html-fixture.recipe.json", examples), recipe);
  const recording = path.join(cwd, "recording");
  await mkdir(recording);
  await writeFile(path.join(recording, "01-search.html"), "<html></html>");
  await writeFile(
    path.join(recording, "recording.json"),
    JSON.stringify({ formatVersion: 1, responses: [] }),
  );
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(cwd, "scripts/recipe-test.mjs"), recipe, "--replay", recording, "--json"],
    { cwd, encoding: "utf8" },
  );
  assert.equal(status, 1, stderr);
  const report = JSON.parse(stdout);
  assert.equal(report.outcome, "recipe-problem");
  assert.equal(report.operations[0].problems[0].code, "recipe-test.not-recorded");
  assert.match(kit["scripts/recipe-test.mjs"], /^#!.*\n\/\/ Generated from MangaVerse 0{40} /);
  assert.ok(
    !kit["scripts/recipe-test.mjs"].includes(fileURLToPath(new URL("../../", import.meta.url))),
  );

  // Verify the bundled standalone script also runs --image --gateway cleanly via fetchThroughGateway.
  const bundled = await import(pathToFileURL(path.join(cwd, "scripts/recipe-test.mjs")).href);
  const catalogHtml = await readFile(
    new URL("../../packages/extensions-sdk/src/recipe/fixtures/html/catalog.html", import.meta.url),
  );
  const pngBytes = new Uint8Array(64);
  pngBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(pngBytes.buffer);
  view.setUint32(16, 800);
  view.setUint32(20, 1200);
  pngBytes.set(new TextEncoder().encode("IEND"), 56);
  const prevToken = process.env.MANGAVERSE_GATEWAY_TOKEN;
  process.env.MANGAVERSE_GATEWAY_TOKEN = "gw-bearer-secret";
  try {
    const ops = [];
    const lines = [];
    const exitCode = await bundled.main(
      [recipe, "--query", "one", "--image", "--gateway", "https://gateway.example.com", "--json"],
      {
        print: (line) => lines.push(line),
        printError: () => undefined,
        transport: {
          paceMs: 0,
          fetchImpl: async (_url, init) => {
            const op = init.body.get("operation");
            ops.push(op);
            return op === "page" || op === "cover"
              ? new Response(pngBytes, { headers: { "content-type": "image/png" } })
              : new Response(catalogHtml, { headers: { "content-type": "text/html" } });
          },
        },
      },
    );
    assert.equal(exitCode, 0);
    assert.deepEqual(ops, ["search", "detail", "chapters", "pages", "page", "cover"]);
    const parsed = JSON.parse(lines.join("\n"));
    assert.equal(parsed.via, "gateway");
    assert.equal(parsed.outcome, "pass");
  } finally {
    if (prevToken === undefined) delete process.env.MANGAVERSE_GATEWAY_TOKEN;
    else process.env.MANGAVERSE_GATEWAY_TOKEN = prevToken;
  }
});

test("gateway checks pass --gateway and --image, classify refusals vs unreachable, and recover", async () => {
  const { day, inside } = await createRepository();
  const gw = {
    checkArgs: ["--gateway=nightly"],
    checkEnv: { MANGAVERSE_GATEWAY_TOKEN: "gw-bearer-secret" },
  };

  const healthy = await day(PASS, gw);
  assert.equal(healthy.code, 0);
  assert.deepEqual(healthy.writes, []);
  const args = JSON.parse(await readFile(inside("arguments.json"), "utf8"));
  assert.deepEqual(args, [
    `recipes/${FILE}`,
    "--json",
    "--gateway=https://gateway-nightly.mangaverse.moe",
    "--image",
  ]);
  const childEnv = JSON.parse(await readFile(inside("child-env.json"), "utf8"));
  assert.deepEqual(childEnv, { hasGatewayToken: true, hasSignin: false, hasGhToken: false });

  const refused = answer(1, {
    operation: "pages",
    code: "gateway.plan_denied",
    message: "The gateway answered plan_denied for https://demo.site",
  });
  assert.deepEqual((await day(refused, gw)).writes, []);
  const opened = await day(refused, gw);
  assert.equal(opened.code, 0);
  assert.equal(opened.issues.length, 1);
  assert.equal(opened.issues[0].title, "demo: refused by the web gateway");
  assert.match(opened.issues[0].body, /\*\*Gateway refusal\.\*\*/);
  assert.match(opened.issues[0].body, /via web gateway/);
  assert.match(opened.issues[0].body, /pages: gateway\.plan_denied/);
  assert.match(opened.issues[0].body, /--image --gateway nightly/);
  assert.match(opened.issues[0].body, /https:\/\/github\.com\/owner\/repo\/actions\/runs\/42/);
  assert.deepEqual((await day(refused, gw)).writes, []);

  const recovered = await day(PASS, gw);
  assert.equal(recovered.issues[0].state, "closed");
  assert.equal(recovered.issues[0].state_reason, "completed");
  assert.match(recovered.writes.at(-1).input.body, /passes again/);

  const gatewayUnreachable = answer(2, {
    operation: "pages",
    code: "gateway.upstream_timeout",
    message: "timeout https://demo.site",
  });
  await day(gatewayUnreachable, gw);
  const unreachableIssue = await day(gatewayUnreachable, gw);
  assert.equal(unreachableIssue.issues.length, 2);
  assert.equal(
    unreachableIssue.issues[1].title,
    "demo: the site cannot be reached through the web gateway",
  );
  assert.match(unreachableIssue.issues[1].body, /web readers are affected/);
  assert.match(unreachableIssue.issues[1].body, /pages: gateway\.upstream_timeout/);
});

test("page image parity failures are reported safely without leaking URLs", async () => {
  const { day } = await createRepository();
  const gw = {
    checkArgs: ["--gateway=nightly"],
    checkEnv: { MANGAVERSE_GATEWAY_TOKEN: "gw-bearer-secret" },
  };
  const brokenImage = {
    ...PASS,
    exitCode: 1,
    checks: [
      {
        name: "pages",
        status: "failed",
        message: "https://demo.site/p1.png answered HTTP 403.",
        code: "extensions.sdk.request.http_error",
        httpStatus: 403,
      },
    ],
  };
  await day(brokenImage, gw);
  const { issues } = await day(brokenImage, gw);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].title, "demo: the recipe needs a fix");
  assert.match(issues[0].body, /page image: the site answered HTTP 403/);
  assert.ok(!issues[0].body.includes("https://demo.site"));
});

test("gateway auth and infra failures fail the run without blaming any source", async () => {
  const { day } = await createRepository();
  const gw = {
    checkArgs: ["--gateway=nightly"],
    checkEnv: { MANGAVERSE_GATEWAY_TOKEN: "gw-bearer-secret" },
  };
  for (const code of [
    "gateway.unauthenticated",
    "gateway.budget_reached",
    "gateway.session_revoked",
  ]) {
    const authFail = answer(2, { operation: "search", code, message: "refused" });
    const run = await day(authFail, gw);
    assert.equal(run.code, 1);
    assert.deepEqual(run.writes, []);
    assert.equal(run.issues.length, 0);
    assert.match(
      run.output,
      new RegExp(`the check itself failed \\(${code.replace(".", "\\.")}\\)`),
    );
  }
});

test("missing gateway token fails clearly before running any recipe", async () => {
  const { step } = await createRepository();
  const missing = step(["check", "out/results.json", "--gateway=nightly"], {});
  assert.equal(missing.status, 1);
  assert.match(missing.output, /MANGAVERSE_GATEWAY_TOKEN/);
  assert.match(missing.output, /MANGAVERSE_GATEWAY_SIGNIN/);

  const badUrl = step(["check", "out/results.json", "--gateway=http://insecure.example"], {
    MANGAVERSE_GATEWAY_TOKEN: "gw-bearer-secret",
  });
  assert.equal(badUrl.status, 1);
  assert.match(badUrl.output, /https:\/\//);
});

test("per-recipe gateway: false and --gateway=direct run without gateway secrets", async () => {
  const { day, inside } = await createRepository();
  const directFlag = await day(PASS, { checkArgs: ["--gateway=direct"], checkEnv: {} });
  assert.equal(directFlag.code, 0);
  assert.deepEqual(JSON.parse(await readFile(inside("arguments.json"), "utf8")), [
    `recipes/${FILE}`,
    "--json",
  ]);

  await writeFile(inside("source-health.json"), JSON.stringify({ [FILE]: { gateway: false } }));
  const optedOut = await day(PASS, { checkArgs: ["--gateway=nightly"], checkEnv: {} });
  assert.equal(optedOut.code, 0);
  assert.deepEqual(JSON.parse(await readFile(inside("arguments.json"), "utf8")), [
    `recipes/${FILE}`,
    "--json",
  ]);
});

test("report --dry-run logs planned actions without writing issues or state", async () => {
  const { day, inside } = await createRepository();
  await day(BROKEN);
  const beforeState = await readFile(inside("out/state.json"), "utf8");
  const dry = await day(BROKEN, { dryRun: true });
  assert.equal(dry.code, 0);
  assert.deepEqual(dry.writes, []);
  assert.equal(dry.issues.length, 0);
  assert.match(dry.output, /\[dry-run\] would open issue/);
  assert.equal(await readFile(inside("out/state.json"), "utf8"), beforeState);
});

test("resolveGatewaySession signs in an invited test account, registers session, and logs out", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body });
    if (String(url).includes("/auth/v1/token")) {
      return Response.json({ access_token: "minted-jwt-token" });
    }
    if (String(url).includes("/rest/v1/rpc/register_session")) {
      return Response.json({ ok: true });
    }
    if (String(url).includes("/auth/v1/logout")) {
      return new Response(null, { status: 204 });
    }
    return new Response("not found", { status: 404 });
  };
  const session = await health.resolveGatewaySession({
    env: {
      MANGAVERSE_GATEWAY_SIGNIN: JSON.stringify({
        url: "https://auth.example.com",
        anonKey: "anon-key",
        email: "health@example.com",
        password: "signin-password-secret",
      }),
    },
    fetchImpl,
  });
  assert.equal(session.token, "minted-jwt-token");
  await session.close();
  assert.deepEqual(
    calls.map((c) => new URL(c.url).pathname),
    ["/auth/v1/token", "/rest/v1/rpc/register_session", "/auth/v1/logout"],
  );

  // Bad sign-in JSON or failed HTTP status never leaks credentials.
  await assert.rejects(
    () =>
      health.resolveGatewaySession({
        env: { MANGAVERSE_GATEWAY_SIGNIN: '{"password":"signin-password-secret"}' },
        fetchImpl,
      }),
    (err) => err instanceof health.HealthError && !err.message.includes("signin-password-secret"),
  );
  await assert.rejects(
    () =>
      health.resolveGatewaySession({
        env: {
          MANGAVERSE_GATEWAY_SIGNIN: JSON.stringify({
            url: "https://auth.example.com",
            anonKey: "anon-key",
            email: "health@example.com",
            password: "signin-password-secret",
          }),
        },
        fetchImpl: async () => new Response("unauthorized", { status: 401 }),
      }),
    (err) =>
      err instanceof health.HealthError &&
      /HTTP 401/.test(err.message) &&
      !err.message.includes("signin-password-secret"),
  );
});

test("the workflow can only write issues, never runs on PRs, pins actions and isolates secrets", () => {
  const workflow = kit[".github/workflows/source-health.yml"];
  assert.doesNotMatch(workflow, /pull_request/);
  assert.match(workflow, /^\s+schedule:/m);
  assert.match(workflow, /^\s+workflow_dispatch:/m);
  const granted = [...workflow.matchAll(/^\s+([a-z-]+): (?:read|write)$/gm)].map(([line]) =>
    line.trim(),
  );
  assert.deepEqual(granted, ["issues: write"]);
  assert.match(workflow, /^permissions: \{\}$/m);
  const uses = workflow.match(/uses: .*/g);
  assert.equal(uses.length, 4);
  for (const line of uses) assert.match(line, /^uses: actions\/[\w/-]+@[0-9a-f]{40} # v\d/);

  // Strip YAML comments and verify strict secret/token isolation between check and report steps.
  const uncommented = workflow.replace(/^\s*#.*$/gm, "");
  const checkStep = uncommented.slice(
    uncommented.indexOf("- name: Test each source"),
    uncommented.indexOf("- name: Update issues"),
  );
  const reportStep = uncommented.slice(uncommented.indexOf("- name: Update issues"));
  assert.match(checkStep, /secrets\.MANGAVERSE_GATEWAY_TOKEN/);
  assert.match(checkStep, /secrets\.MANGAVERSE_GATEWAY_SIGNIN/);
  assert.doesNotMatch(checkStep, /github\.token/);
  assert.doesNotMatch(reportStep, /secrets\./);
  assert.equal(uncommented.match(/github\.token/g).length, 1);
});
