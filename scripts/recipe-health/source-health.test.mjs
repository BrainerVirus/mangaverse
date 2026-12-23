import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildKit, writeKit } from "./build.mjs";

const DAY_MS = 86_400_000;
const FILE = "demo.recipe.json";
const SECRETS = ["203.0.113.7", "s3cr3t", "Just a moment", "https://demo.site"];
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
if (process.env.GH_TOKEN) throw new Error("the test command must not get the token");
const { exitCode, crash, ...report } = JSON.parse(readFileSync("answer.json", "utf8"));
console.error("https://demo.site/?token=s3cr3t 203.0.113.7");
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
  /** One daily run. Returns its log, its exit code and what it wrote to GitHub. */
  const day = async (reply) => {
    await writeFile(inside("answer.json"), JSON.stringify(reply));
    const store = await readStore();
    await writeStore({ ...store, writes: [] });
    const checked = step(["check", "out/results.json"], {});
    assert.equal(checked.status, 0, checked.output);
    const reported = step(["report", "out/results.json", "out/state.json"], {
      FAKE_GH_STORE: inside("store.json"),
      GH_TOKEN: "s3cr3t",
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_RUN_ID: "42",
      HEALTH_ASSIGNEE: "owner",
    });
    const { issues, writes } = await readStore();
    const output = checked.output + reported.output;
    for (const secret of SECRETS) {
      assert.ok(!output.includes(secret), `log has ${secret}: ${output}`);
      assert.ok(!JSON.stringify(writes).includes(secret), `issue has ${secret}`);
    }
    return { code: reported.status, output, issues, writes };
  };
  const age = async (days) => {
    const state = JSON.parse(await readFile(inside("out/state.json"), "utf8"));
    for (const entry of Object.values(state.sources)) entry.notedAt -= days * DAY_MS;
    await writeFile(inside("out/state.json"), JSON.stringify(state));
  };
  return { cwd, inside, day, age, commit, setRecipe, readStore, writeStore };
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
  const { day, readStore, writeStore } = await createRepository();
  await day(BLOCKED);
  await day(BLOCKED);
  const store = await readStore();
  Object.assign(store.issues[0], { state: "closed", state_reason: "not_planned" });
  await writeStore(store);
  const muted = await day(BLOCKED);
  assert.deepEqual(muted.writes, []);
  assert.match(muted.output, /muted/);
  assert.deepEqual((await day(BROKEN)).writes, []);
  assert.equal((await day(BROKEN)).issues.length, 2);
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
});

test("the workflow can only write issues, pins its actions and uses no secrets", () => {
  const workflow = kit[".github/workflows/source-health.yml"];
  const granted = [...workflow.matchAll(/^\s+([a-z-]+): (?:read|write)$/gm)].map(([line]) =>
    line.trim(),
  );
  assert.deepEqual(granted, ["issues: write"]);
  assert.match(workflow, /^permissions: \{\}$/m);
  const uses = workflow.match(/uses: .*/g);
  assert.equal(uses.length, 4);
  for (const line of uses) assert.match(line, /^uses: actions\/[\w/-]+@[0-9a-f]{40} # v\d/);
  assert.doesNotMatch(workflow, /secrets\./);
  // Only the step that writes issues has the token.
  assert.equal(workflow.match(/github\.token/g).length, 1);
});
