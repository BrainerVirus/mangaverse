import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { GATEWAY_NOTE, main, parseCommand } from "./recipe-test.mjs";

const run = promisify(execFile);
const sdk = new URL("../packages/extensions-sdk/src/recipe/", import.meta.url);
const recipeFile = fileURLToPath(new URL("examples/html-fixture.recipe.json", sdk));
const catalog = await readFile(new URL("fixtures/html/catalog.html", sdk));
const script = fileURLToPath(new URL("recipe-test.mjs", import.meta.url));
const base = [recipeFile, "--query", "one"];

let folder;
before(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "recipe-test-"));
});
after(() => rm(folder, { recursive: true, force: true }));

const page = (body = catalog, status = 200) => ({
  kind: "response",
  status,
  headers: { "content-type": "text/html", "set-cookie": ["session=secret"] },
  body,
  finalUrl: "",
});

/** Runs the command with a fake socket under the app's real transport checks. */
async function command(argv, { hop = () => page(), addresses = ["93.184.216.34"] } = {}) {
  const lines = [];
  const errors = [];
  const hops = [];
  const code = await main(argv, {
    print: (line) => lines.push(line),
    printError: (line) => errors.push(line),
    transport: {
      paceMs: 0,
      resolveHostAddresses: async () => addresses,
      requestHop: async (request) => {
        hops.push(request);
        return hop(request);
      },
    },
  });
  return { code, output: lines.join("\n"), errors: errors.join("\n"), hops };
}

test("a live pass prints one line per request and the gateway limit", async () => {
  const { code, output, hops } = await command(base);
  assert.equal(code, 0, output);
  assert.equal(hops.length, 4);
  assert.equal(output.match(/-> HTTP 200/g).length, 4);
  assert.match(output, /search: 2 found: One & Only \| Second <Story>/);
  assert.match(output, /^PASS$/m);
  assert.ok(output.includes(GATEWAY_NOTE));
  assert.match(hops[0].headers["user-agent"], /^MangaVerse\/\d/);
});

test("a private address is refused before any connection", async () => {
  const { code, output, hops } = await command(base, { addresses: ["127.0.0.1"] });
  assert.equal(code, 1);
  assert.equal(hops.length, 0);
  assert.match(output, /network\.blocked-address/);
});

test("a redirect off the declared domains is refused", async () => {
  const { code, output, hops } = await command(base, {
    hop: () => ({ kind: "redirect", location: "https://other.example.org/", status: 302 }),
  });
  assert.equal(code, 1);
  assert.equal(hops.length, 1);
  assert.match(output, /network\.blocked-url/);
});

test("an unreachable site exits 2 and stops asking", async () => {
  const { code, output, hops } = await command(base, {
    hop: () => {
      throw Object.assign(new Error("refused"), { code: "network.connect-refused" });
    },
  });
  assert.equal(code, 2);
  assert.equal(hops.length, 1);
  assert.match(output, /Not run: detail, chapters, pages/);
});

test("a recording replays with no network and holds no headers", async () => {
  const directory = path.join(folder, "recording");
  assert.equal((await command([...base, "--record", directory])).code, 0);
  assert.deepEqual((await readdir(directory)).sort(), [
    "01-search.html",
    "02-detail.html",
    "03-chapters.html",
    "04-pages.html",
    "recording.json",
  ]);
  assert.doesNotMatch(await readFile(path.join(directory, "recording.json"), "utf8"), /secret/);

  // The real process, so the exit code and the default query are the ones CI sees.
  const { stdout } = await run(process.execPath, [
    script,
    recipeFile,
    "--replay",
    directory,
    "--json",
  ]);
  const report = JSON.parse(stdout);
  assert.equal(report.outcome, "pass");
  assert.equal(report.mode, "replay");
  assert.equal(report.note, undefined);
  assert.equal(report.requests.length, 4);

  const changed = await command([recipeFile, "--replay", directory, "--query", "two"]);
  assert.equal(changed.code, 1);
  assert.equal(changed.hops.length, 0);
  assert.match(changed.output, /Record it again/);

  // A site that is down keeps the good recording.
  const down = await command([...base, "--record", directory], { hop: () => page(catalog, 503) });
  assert.equal(down.code, 2);
  assert.equal((await readdir(directory)).length, 5);

  // Recording a shorter run replaces the old files.
  await command([...base, "--op", "search", "--record", directory]);
  assert.deepEqual((await readdir(directory)).sort(), ["01-search.html", "recording.json"]);
});

test("a recording cannot name files outside its folder", async () => {
  const directory = await mkdtemp(path.join(folder, "bad-"));
  await writeFile(
    path.join(directory, "recording.json"),
    JSON.stringify({ formatVersion: 1, responses: [{ file: "../../package.json" }] }),
  );
  const { code, errors } = await command([recipeFile, "--replay", directory]);
  assert.equal(code, 1);
  assert.match(errors, /is not a recording/);
});

test("--record leaves a folder with other files alone", async () => {
  const directory = await mkdtemp(path.join(folder, "used-"));
  await writeFile(path.join(directory, "notes.txt"), "mine");
  const { code, hops } = await command([...base, "--record", directory]);
  assert.equal(code, 1);
  assert.equal(hops.length, 0);
  assert.deepEqual(await readdir(directory), ["notes.txt"]);
});

test("an invalid recipe exits 1 and names the field", async () => {
  const recipe = JSON.parse(await readFile(recipeFile, "utf8"));
  delete recipe.operations.search.map.title;
  const file = path.join(folder, "invalid.json");
  await writeFile(file, JSON.stringify(recipe));
  const { code, output, hops } = await command([file]);
  assert.equal(code, 1);
  assert.equal(hops.length, 0);
  assert.match(output, /operations\.search\.map\.title/);
});

test("site text cannot send control codes to the terminal", async () => {
  const body = Buffer.from(catalog.toString().replace("One &amp; Only", "One\u001b[2J"));
  const { output } = await command([...base, "--op", "search"], { hop: () => page(body) });
  assert.match(output, /2 found: One/);
  assert.ok(!output.includes("\u001b"));
});

test("wrong arguments are explained", async () => {
  assert.throws(() => parseCommand([]), /Name one recipe file/);
  assert.throws(() => parseCommand(["a", "--op", "nope"]), /Unknown operation/);
  assert.throws(() => parseCommand(["a", "--record", "x", "--replay", "y"]), /not both/);
  const { code, errors } = await command([path.join(folder, "missing.json")]);
  assert.equal(code, 1);
  assert.match(errors, /Cannot read/);
});
