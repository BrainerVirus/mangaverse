import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { availableParallelism, cpus, platform, release, totalmem } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

/* oxlint-disable eslint/no-await-in-loop -- The benchmark isolates requests and sizes; concurrent work would contaminate the samples. */

// Resolve the existing web dependencies without adding root dependencies.
const web = new URL("../../apps/web/", import.meta.url);
const webRequire = createRequire(new URL("package.json", web));
const { chromium } = webRequire("@playwright/test");
const { build } = await import(pathToFileURL(webRequire.resolve("vite")).href);
const { migrateDatabaseToLatest } = await import(
  pathToFileURL(webRequire.resolve("@app/db/node")).href
);
const SQL = await webRequire("sql.js")();
const targets = [10_000_000, 50_000_000, 100_000_000];
const samples = 10;
const chaptersPerTitle = 100;
const pagesPerTitle = 60;

function sqliteScalar(db, query) {
  return db.exec(query)[0].values[0][0];
}

function seed(targetBytes) {
  const db = new SQL.Database();
  const pageSize = sqliteScalar(db, "PRAGMA page_size");
  let titles = 0;
  try {
    db.run("PRAGMA foreign_keys = ON");
    migrateDatabaseToLatest(db);
    // Grow actual title, chapter, progress and page-metadata tables in batches.
    // No padding table, deleted rows, or page-image bytes.
    db.run(`
      CREATE TEMP TABLE seq (n INTEGER PRIMARY KEY);
      INSERT INTO seq WITH RECURSIVE numbers(n) AS (
        VALUES(1) UNION ALL SELECT n+1 FROM numbers WHERE n < ${chaptersPerTitle}
      ) SELECT n FROM numbers;
    `);

    while (sqliteScalar(db, "PRAGMA page_count") * pageSize < targetBytes) {
      db.run(`
        BEGIN;
        CREATE TEMP TABLE batch AS SELECT n + ${titles} AS n FROM seq WHERE n <= 10;

        INSERT INTO manga_identities
          (id, canonical_title, status, content_rating, language, description, default_provider_mapping_id)
        SELECT printf('manga-%06d', n), 'Fixture serial ' || n, 'ongoing', 'safe', 'en',
          'An apprentice returns home and discovers the family bookshop has a second door.',
          printf('mapping-%06d', n) FROM batch;

        INSERT INTO manga_provider_mappings
          (id, manga_id, provider_id, provider_manga_id, provider_url)
        SELECT printf('mapping-%06d', n), printf('manga-%06d', n), 'perf-fixture',
          printf('remote-manga-%06d', n), printf('https://provider.example/title/%06d', n)
        FROM batch;

        INSERT INTO library_entries (id, manga_id, status, active_provider_mapping_id, unread_count)
        SELECT printf('library-%06d', n), printf('manga-%06d', n), 'reading',
          printf('mapping-%06d', n), ${chaptersPerTitle - 8} FROM batch;

        INSERT INTO chapters
          (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, title, chapter_index, published_at)
        SELECT printf('chapter-%06d-%03d', b.n, c.n), printf('manga-%06d', b.n),
          printf('mapping-%06d', b.n), 'perf-fixture', printf('remote-%06d-%03d', b.n, c.n),
          'Chapter ' || c.n, c.n, '2026-01-01T00:00:00.000Z'
        FROM batch b CROSS JOIN seq c;

        INSERT INTO chapter_pages (id, chapter_id, page_index, image_url, width, height)
        SELECT printf('page-%06d-%03d-%02d', b.n, c.n, p.n), printf('chapter-%06d-%03d', b.n, c.n),
          p.n-1, printf('https://images.provider.example/serial/%06d/chapter/%03d/%02d.jpg', b.n, c.n, p.n),
          1200, 1800
        FROM batch b CROSS JOIN seq c CROSS JOIN seq p WHERE c.n <= 3 AND p.n <= ${pagesPerTitle / 3};

        INSERT INTO chapter_read_state
          (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed, started_at, updated_at)
        SELECT printf('chapter-%06d-%03d', b.n, c.n), printf('manga-%06d', b.n),
          printf('mapping-%06d', b.n), 5, 0, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
        FROM batch b CROSS JOIN seq c WHERE c.n <= 8;

        DROP TABLE batch;
        COMMIT;
      `);
      titles += 10;
    }
    return { snapshot: db.export(), titles };
  } finally {
    db.close();
  }
}

async function measure(sampleCount) {
  const worker = new Worker("/worker.js", { type: "module" });
  const channel = new MessageChannel();
  worker.postMessage({ kind: "attach" }, [channel.port2]);

  // Wait for the matching host reply, not the resync event preceding it.
  const receive = (source, send, matches) =>
    new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        source.removeEventListener("message", listener);
        worker.removeEventListener("error", onError);
      };
      const listener = ({ data }) => {
        if (!matches(data)) return;
        cleanup();
        resolve(data);
      };
      const onError = ({ message }) => {
        cleanup();
        reject(new Error(message));
      };
      const timeout = setTimeout(() => onError({ message: "Worker reply timed out" }), 30_000);
      source.addEventListener("message", listener);
      worker.addEventListener("error", onError);
      send();
    });
  channel.port1.start();
  let id = 0;
  const post = (request) => {
    const requestId = ++id;
    return receive(
      channel.port1,
      () => channel.port1.postMessage({ ...request, id: requestId }),
      (data) => data.id === requestId,
    );
  };
  const stats = () =>
    receive(
      worker,
      () => worker.postMessage("opfs-io"),
      () => true,
    );
  const requireOk = (result) => {
    if (!result?.ok) throw new Error(JSON.stringify(result));
    return result.value;
  };

  const response = await fetch("/seed");
  if (!response.ok) throw new Error("Could not fetch fixture");
  const snapshot = new Uint8Array(await response.arrayBuffer());
  requireOk((await post({ kind: "open", snapshot })).result);
  const status = requireOk((await post({ kind: "status" })).result);
  if (!status.nativeExists || !status.open) throw new Error("OPFS host did not open the seed");
  await stats(); // exclude import and startup I/O

  const runs = [];
  const chapterId = "chapter-000001-001";
  for (let index = 0; index <= sampleCount; index += 1) {
    const progress = {
      readPercent: (index + 2) * 5,
      lastPageIndex: index + 1,
      completed: false,
      startedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: new Date(Date.UTC(2026, 0, 2, 0, 0, index)).toISOString(),
    };
    const request = {
      kind: "call",
      method: "upsertChapterReadState",
      args: [{ chapterId, mangaId: "manga-000001", providerMappingId: "mapping-000001", progress }],
    };
    const start = performance.now();
    const reply = await post(request);
    const elapsed = performance.now() - start;
    if (!reply.flushed) throw new Error(`Expected a durable write: ${JSON.stringify(reply)}`);
    requireOk(requireOk(reply.result));
    runs.push({ ms: elapsed, ...(await stats()) });
    const actual = requireOk(
      (await post({ kind: "call", method: "getChapterReadState", args: [chapterId] })).result,
    );
    if (actual?.progress.lastPageIndex !== progress.lastPageIndex) {
      throw new Error(`Progress did not advance: ${JSON.stringify({ actual, progress, runs })}`);
    }
  }

  const root = await navigator.storage.getDirectory();
  const slots = await Promise.all(
    ["mangaverse.sqlite.0", "mangaverse.sqlite.1"].map(
      async (name) => (await (await root.getFileHandle(name)).getFile()).size,
    ),
  );
  worker.terminate();
  return { runs, slots };
}

const workerBundle = await build({
  configFile: false,
  root: fileURLToPath(web),
  publicDir: false,
  logLevel: "warn",
  build: {
    write: false,
    rolldownOptions: {
      input: fileURLToPath(new URL("opfs-rewrite-worker.mjs", import.meta.url)),
      output: { entryFileNames: "worker.js" },
    },
  },
});
const assets = new Map(workerBundle.output.map((output) => [output.fileName, output]));
let snapshot;
const server = createServer((req, res) => {
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end("<!doctype html><title>OPFS rewrite benchmark</title>");
    return;
  }
  if (req.url === "/seed") {
    res.end(snapshot);
    return;
  }
  const asset = assets.get(req.url.slice(1));
  if (!asset) {
    res.writeHead(404).end();
    return;
  }
  const wasm = asset.fileName.endsWith(".wasm");
  res.setHeader("Content-Type", wasm ? "application/wasm" : "text/javascript");
  res.end(asset.type === "chunk" ? asset.code : asset.source);
});

const emit = (data) => process.stdout.write(`${JSON.stringify(data)}\n`);
server.listen(0, "127.0.0.1");
await once(server, "listening");
await (async () => {
  const browser = await chromium.launch({ headless: true });
  await (async () => {
    const versionDb = new SQL.Database();
    emit({
      browser: `Headless Chromium ${browser.version()}`,
      playwright: webRequire("@playwright/test/package.json").version,
      node: process.version,
      sqlJs: JSON.parse(readFileSync(new URL("node_modules/sql.js/package.json", web), "utf8"))
        .version,
      sqlite: sqliteScalar(versionDb, "SELECT sqlite_version()"),
      host: `${platform()} ${release()}, ${cpus()[0].model}, ${availableParallelism()} CPUs, ${totalmem()} bytes RAM`,
      throttle: "none",
      samples,
    });
    versionDb.close();
    for (const targetBytes of targets) {
      const fixture = seed(targetBytes);
      snapshot = fixture.snapshot;
      assert.ok(snapshot.byteLength <= targetBytes * 1.05, "seed exceeded 5% target tolerance");
      const page = await browser.newPage();
      const { runs, slots } = await (async () => {
        await page.goto(`http://127.0.0.1:${server.address().port}`);
        return page.evaluate(measure, samples);
      })().finally(() => page.context().close());
      assert.equal(runs.length, samples + 1);
      const [warmup, ...measured] = runs;
      const sorted = measured.map(({ ms }) => ms).sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      const p50 = (sorted[middle - 1] + sorted[middle]) / 2;
      const max = sorted.at(-1);
      const slotBytes = slots.reduce((sum, bytes) => sum + bytes, 0);
      emit({
        targetBytes,
        seedBytes: snapshot.byteLength,
        titles: fixture.titles,
        chapters: fixture.titles * chaptersPerTitle,
        pageRows: fixture.titles * pagesPerTitle,
        warmup,
        measured,
        p50,
        max,
        slots,
        slotBytes,
      });
      for (const run of runs) {
        assert.equal(run.payloadBytes, snapshot.byteLength);
        assert.equal(run.headerBytes, 24);
        assert.equal(run.flushes, 3);
      }
      assert.deepEqual(slots, [snapshot.byteLength + 12, snapshot.byteLength + 12]);
    }
  })().finally(() => browser.close());
})().finally(() => server.close());
