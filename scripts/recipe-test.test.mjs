import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  WEB_TRAFFIC_ACCEPT,
  WEB_TRAFFIC_ACCEPT_LANGUAGE,
  WEB_TRAFFIC_USER_AGENT,
} from "../packages/shared/dist/index.js";
import {
  createRecorder,
  GATEWAY_NOTE,
  main,
  parseCommand,
  RECORDING_NOTE,
} from "./recipe-test.mjs";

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
async function command(
  argv,
  { hop = () => page(), addresses = ["93.184.216.34"], fetchImpl } = {},
) {
  const lines = [];
  const errors = [];
  const hops = [];
  const code = await main(argv, {
    print: (line) => lines.push(line),
    printError: (line) => errors.push(line),
    transport: {
      paceMs: 0,
      fetchImpl,
      resolveHostAddresses: async () => addresses,
      requestHop: async (request) => {
        hops.push(request);
        return hop(request);
      },
    },
  });
  return { code, output: lines.join("\n"), errors: errors.join("\n"), hops };
}

/** Every file in a folder with its bytes, to compare before and after a run. */
async function contents(directory) {
  const names = (await readdir(directory)).sort();
  return Promise.all(
    names.map(async (name) => [name, await readFile(path.join(directory, name), "hex")]),
  );
}

test("a live pass prints one line per request and the gateway limit", async () => {
  const { code, output, hops } = await command(base);
  assert.equal(code, 0, output);
  assert.equal(hops.length, 4);
  assert.equal(output.match(/-> HTTP 200/g).length, 4);
  assert.match(output, /search: 2 found: One & Only \| Second <Story>/);
  assert.match(output, /^PASS$/m);
  assert.ok(output.includes(GATEWAY_NOTE));
  assert.equal(hops[0].headers["user-agent"], WEB_TRAFFIC_USER_AGENT);
  assert.doesNotMatch(hops[0].headers["user-agent"], /MangaVerse/i);
  assert.equal(hops[0].headers["accept"], WEB_TRAFFIC_ACCEPT.html);
  assert.equal(hops[0].headers["accept-language"], WEB_TRAFFIC_ACCEPT_LANGUAGE);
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

test("a blocked step keeps the good recording, even when the recipe has a problem too", async () => {
  const directory = path.join(folder, "blocked");
  assert.equal((await command([...base, "--record", directory])).code, 0);
  const good = await contents(directory);

  const recipe = JSON.parse(await readFile(recipeFile, "utf8"));
  recipe.operations.search.map.coverUrl.selector = "img.no-such-cover";
  const file = path.join(folder, "broken-cover.json");
  await writeFile(file, JSON.stringify(recipe));
  let requests = 0;
  const { code, output } = await command([file, "--query", "one", "--record", directory], {
    hop: () => {
      requests += 1;
      return requests === 1 ? page() : page(Buffer.from("Blocked. Your IP: 203.0.113.7"), 403);
    },
  });

  assert.equal(requests, 2);
  assert.equal(code, 1);
  assert.match(output, /coverUrl is missing in 2 of 2/);
  assert.match(output, /Responses not saved/);
  assert.deepEqual(await contents(directory), good);
});

test("a run that does not pass saves nothing", async (t) => {
  const blocked = Buffer.from("<html><body>Just a moment... Your IP: 203.0.113.7</body></html>");
  const answers = {
    "a 200 challenge page": () => page(blocked),
    "a 404": () => page(blocked, 404),
    "a 406": () => page(blocked, 406),
    "a redirect off the declared domains": () => ({
      kind: "redirect",
      location: "https://other.example.org/blocked",
      status: 302,
    }),
    "a redirect loop": ({ url }) => ({ kind: "redirect", location: String(url), status: 302 }),
  };

  for (const [name, answer] of Object.entries(answers)) {
    for (const first of [1, 2]) {
      for (const existing of [true, false]) {
        const target = existing ? "a good recording" : "a new folder";
        await t.test(`${name} from request ${first}, into ${target}`, async () => {
          const directory = path.join(await mkdtemp(path.join(folder, "not-passed-")), "recording");
          const record = [...base, "--record", directory];
          if (existing) assert.equal((await command(record)).code, 0);
          const before = existing ? await contents(directory) : undefined;

          let requests = 0;
          const { code, output } = await command(record, {
            hop: (request) => {
              requests += 1;
              return requests < first ? page() : answer(request);
            },
          });

          assert.ok(requests >= first);
          assert.notEqual(code, 0);
          if (existing) assert.deepEqual(await contents(directory), before);
          else assert.equal(existsSync(directory), false);
          assert.match(output, /Responses not saved: only a run that passes is saved\./);
        });
      }
    }
  }
});

test("an answer that refuses the reader is never recorded", async () => {
  const recordedStatuses = async (statuses) => {
    const queue = [...statuses];
    const recorder = createRecorder(async () => ({
      ok: true,
      value: { status: queue.shift(), headers: {}, bodyText: "Your IP: 203.0.113.7" },
    }));
    for (const _ of statuses) await recorder.send({ operation: "search", stepIndex: 0 });
    return recorder.responses.map(({ status }) => status);
  };
  assert.deepEqual(await recordedStatuses([401, 403, 408, 425, 429, 451, 500, 503, 520]), []);
  assert.deepEqual(await recordedStatuses([200, 404]), [200]);
});

test("saving a recording says to check it before committing", async () => {
  const text = await command([...base, "--record", path.join(folder, "note-text")]);
  assert.ok(text.output.includes(RECORDING_NOTE));
  // With --json, stdout stays one JSON document.
  const json = await command([...base, "--json", "--record", path.join(folder, "note-json")]);
  assert.equal(JSON.parse(json.output).outcome, "pass");
  assert.ok(json.errors.includes(RECORDING_NOTE));
  assert.ok(!(await command(base)).output.includes(RECORDING_NOTE));
});

test("a replay reads regular files only", async () => {
  const directory = path.join(folder, "links");
  assert.equal((await command([...base, "--record", directory])).code, 0);
  const replaceWithLink = async (name) => {
    const target = path.join(folder, `outside-${name}`);
    await rename(path.join(directory, name), target);
    await symlink(target, path.join(directory, name));
  };
  await replaceWithLink("01-search.html");
  const body = await command([recipeFile, "--replay", directory]);
  assert.equal(body.code, 1);
  assert.match(body.output, /01-search\.html is missing or is not a regular file/);

  await replaceWithLink("recording.json");
  const index = await command([recipeFile, "--replay", directory]);
  assert.equal(index.code, 1);
  assert.match(index.errors, /No recording found/);
});

test(
  "a failed build exits 1, not the code for an unreachable site",
  { skip: process.platform === "win32" },
  async () => {
    const manifest = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    );
    const bin = await mkdtemp(path.join(folder, "bin-"));
    const exitCode = async (turbo, node) => {
      for (const [name, code] of Object.entries({ turbo, node })) {
        await writeFile(path.join(bin, name), `#!/bin/sh\nexit ${code}\n`);
        await chmod(path.join(bin, name), 0o755);
      }
      return run("/bin/sh", ["-c", manifest.scripts["recipe:test"]], {
        env: { PATH: bin },
      }).then(
        () => 0,
        (error) => error.code,
      );
    };
    assert.equal(await exitCode(2, 0), 1);
    assert.equal(await exitCode(0, 2), 2);
    assert.equal(await exitCode(0, 0), 0);
  },
);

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

test("--parity downloads pictures over the same checks and says what is missing", async () => {
  const { code, output, hops } = await command([...base, "--parity"]);
  assert.equal(code, 1);
  // The fixture site answers every address with its catalogue page, so a cover is not a picture.
  assert.match(output, /parity covers: FAIL: .* is not a picture/);
  assert.match(output, /parity chapters: /);
  assert.ok(hops.length > 4);
  assert.throws(() => parseCommand(["a", "--parity", "--op", "search"]), /alone/);
});

function samplePng(width = 800, height = 1200) {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set(new TextEncoder().encode("IEND"), 56);
  return bytes;
}

test("--gateway asks the web gateway for each address and keeps the token out of the output", async (t) => {
  process.env.MANGAVERSE_GATEWAY_TOKEN = "secret-token";
  t.after(() => delete process.env.MANGAVERSE_GATEWAY_TOKEN);
  const asked = [];
  const argv = [...base, "--gateway", "https://gateway.example.com"];
  const { code, output, hops } = await command(argv, {
    fetchImpl: async (url, init) => {
      asked.push({ url: String(url), auth: init.headers.get("authorization"), body: init.body });
      return new Response(catalog, { headers: { "content-type": "text/html" } });
    },
  });
  assert.equal(code, 0, output);
  assert.equal(hops.length, 0);
  assert.equal(asked.length, 4);
  assert.equal(asked[0].url, "https://gateway.example.com/fetch");
  assert.equal(asked[0].auth, "Bearer secret-token");
  assert.equal(asked[0].body.get("operation"), "search");
  assert.equal(asked[0].body.get("digest"), null);
  assert.equal(asked[0].body.get("version"), null);
  assert.ok(!output.includes("secret-token"));
  assert.ok(!output.includes(GATEWAY_NOTE));

  const refused = await command(argv, {
    fetchImpl: async () => Response.json({ error: "plan_not_found" }, { status: 403 }),
  });
  assert.equal(refused.code, 1);
  assert.match(refused.output, /plan_not_found/);

  const upstream = await command(argv, {
    fetchImpl: async () => Response.json({ error: "upstream_error" }, { status: 502 }),
  });
  assert.equal(upstream.code, 2);
  assert.match(upstream.output, /upstream_error/);

  const pinned = [];
  const digest = "a".repeat(64);
  const pinnedRun = await command(
    [...argv, "--gateway-version", "1.0.0", "--gateway-digest", digest],
    {
      fetchImpl: async (_url, init) => {
        pinned.push(init.body);
        return new Response(catalog, { headers: { "content-type": "text/html" } });
      },
    },
  );
  assert.equal(pinnedRun.code, 0);
  assert.equal(pinned[0].get("version"), "1.0.0");
  assert.equal(pinned[0].get("digest"), digest);
});

test("--image --gateway runs search, detail, chapters, pages and downloads one page and one cover", async (t) => {
  process.env.MANGAVERSE_GATEWAY_TOKEN = "secret-token";
  t.after(() => delete process.env.MANGAVERSE_GATEWAY_TOKEN);
  const operations = [];
  const argv = [...base, "--image", "--gateway", "https://gateway.example.com", "--json"];
  const { code, output } = await command(argv, {
    fetchImpl: async (_url, init) => {
      const op = init.body.get("operation");
      operations.push(op);
      if (op === "page" || op === "cover") {
        return new Response(samplePng(), { headers: { "content-type": "image/png" } });
      }
      return new Response(catalog, { headers: { "content-type": "text/html" } });
    },
  });
  assert.equal(code, 0, output);
  assert.deepEqual(operations, ["search", "detail", "chapters", "pages", "page", "cover"]);
  const report = JSON.parse(output);
  assert.equal(report.via, "gateway");
  assert.equal(report.outcome, "pass");
  assert.deepEqual(
    report.checks.map(({ name, status }) => [name, status]),
    [
      ["pages", "ok"],
      ["covers", "ok"],
    ],
  );

  const denied = await command(argv, {
    fetchImpl: async (_url, init) =>
      init.body.get("operation") === "page"
        ? Response.json({ error: "plan_denied" }, { status: 403 })
        : new Response(catalog, { headers: { "content-type": "text/html" } }),
  });
  assert.equal(denied.code, 1);
  assert.equal(JSON.parse(denied.output).checks[0].code, "gateway.plan_denied");

  const timeout = await command(argv, {
    fetchImpl: async (_url, init) =>
      init.body.get("operation") === "page"
        ? Response.json({ error: "upstream_timeout" }, { status: 502 })
        : new Response(catalog, { headers: { "content-type": "text/html" } }),
  });
  assert.equal(timeout.code, 2);
  assert.equal(JSON.parse(timeout.output).checks[0].code, "gateway.upstream_timeout");
});

test("--gateway needs a token and an https address", async () => {
  const { code, errors } = await command([...base, "--gateway", "nightly"]);
  assert.equal(code, 1);
  assert.match(errors, /MANGAVERSE_GATEWAY_TOKEN/);
  assert.throws(() => parseCommand(["a", "--gateway", "http://x.example"]), /https/);
  assert.throws(
    () => parseCommand(["a", "--gateway-digest", "not-hex", "--gateway", "nightly"]),
    /64-character/,
  );
  assert.throws(() => parseCommand(["a", "--image", "--parity"]), /Use one or the other/);
});

test("--gateway forwards method, body and contentType for a Madara POST chapters operation", async (t) => {
  process.env.MANGAVERSE_GATEWAY_TOKEN = "secret-token";
  t.after(() => delete process.env.MANGAVERSE_GATEWAY_TOKEN);
  const dir = await mkdtemp(path.join(tmpdir(), "recipe-post-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const madaraRecipe = {
    schemaVersion: 2,
    id: "mangasushi",
    name: "MangaSushi",
    version: "1.0.0",
    source: "https://mangasushi.org",
    domains: ["mangasushi.org"],
    languages: ["en"],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ["search", "chapters"],
    operations: {
      search: {
        response: "html",
        request: {
          method: "GET",
          url: "https://mangasushi.org/?s={query}&post_type=wp-manga",
          params: { query: { type: "string", required: false, default: "one" } },
        },
        items: ".card",
        map: {
          mangaId: { selector: "a", attr: "data-id" },
          title: { selector: "a", transform: "trim" },
        },
      },
      chapters: {
        response: "html",
        request: {
          method: "POST",
          url: "https://mangasushi.org/manga/{mangaId}/ajax/chapters/",
          params: { mangaId: { type: "string", minLength: 1, maxLength: 120 } },
          headers: { "x-requested-with": "XMLHttpRequest" },
          body: { kind: "form", fields: { action: "manga_get_chapters" } },
        },
        items: "li.wp-manga-chapter",
        map: {
          chapterId: { selector: "a", attr: "data-id" },
          title: { selector: "a", transform: "trim" },
          index: { selector: "a", transform: "number" },
        },
      },
    },
  };
  const recipePath = path.join(dir, "mangasushi.recipe.json");
  await writeFile(recipePath, JSON.stringify(madaraRecipe));

  const seen = [];
  const { code, output } = await command(
    [recipePath, "--gateway", "https://gateway.example.com"],
    {
      fetchImpl: async (_url, init) => {
        seen.push(Object.fromEntries(init.body));
        const op = init.body.get("operation");
        const html =
          op === "search"
            ? '<div class="card"><a data-id="solo-leveling">Solo Leveling</a></div>'
            : '<ul><li class="wp-manga-chapter"><a data-id="ch-1">Chapter 1</a></li></ul>';
        return new Response(html, { headers: { "content-type": "text/html" } });
      },
    },
  );
  assert.equal(code, 0, output);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].operation, "search");
  assert.equal(seen[0].method, undefined);
  assert.deepEqual(seen[1], {
    provider: "mangasushi",
    operation: "chapters",
    method: "POST",
    body: "action=manga_get_chapters",
    contentType: "application/x-www-form-urlencoded",
    url: "https://mangasushi.org/manga/solo-leveling/ajax/chapters/",
  });
});

test("a clientFilter static-index search recipe filters results and fetches the catalog once", async () => {
  const dir = await mkdtemp(path.join(folder, "client-filter-"));
  const staticRecipe = {
    schemaVersion: 2,
    id: "olympus-demo",
    name: "Olympus Demo",
    version: "1.0.0",
    source: "https://olympus.example",
    domains: ["api.olympus.example"],
    languages: ["es"],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ["search"],
    operations: {
      search: {
        response: "json",
        request: {
          method: "GET",
          url: "https://api.olympus.example/api/series",
        },
        clientFilter: {
          fields: ["title", "altTitles"],
          match: "tokens",
          cacheTtlMs: 300_000,
        },
        items: "json.data[]",
        map: {
          mangaId: "slug",
          title: "name",
          altTitles: "alts[]",
        },
      },
    },
  };
  const recipePath = path.join(dir, "olympus.recipe.json");
  await writeFile(recipePath, JSON.stringify(staticRecipe));

  const body = Buffer.from(
    JSON.stringify({
      data: [
        { slug: "accion-total", name: "Acción Total", alts: ["Total Action"] },
        { slug: "solo-leveling", name: "Solo Leveling", alts: ["Na Honjaman Level Up"] },
        { slug: "tower-of-god", name: "Tower of God", alts: ["Sinui Tap"] },
      ],
    }),
  );
  const { code, output, hops } = await command([recipePath, "--query", "accion", "--json"], {
    hop: () => ({
      kind: "response",
      status: 200,
      headers: { "content-type": "application/json" },
      body,
      finalUrl: "",
    }),
  });
  assert.equal(code, 0, output);
  assert.equal(hops.length, 1);
  assert.equal(String(hops[0].url), "https://api.olympus.example/api/series");
  const report = JSON.parse(output);
  assert.equal(report.outcome, "pass");
  assert.equal(report.operations[0].count, 1);
  assert.deepEqual(report.operations[0].results, [
    { providerMangaId: "accion-total", title: "Acción Total" },
  ]);
  assert.deepEqual(report.operations[0].problems, []);
});
