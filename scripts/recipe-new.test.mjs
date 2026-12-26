import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { declareHosts, draftPalette, main, parseCommand } from "./recipe-new.mjs";

let folder;
before(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "recipe-new-"));
});
after(() => rm(folder, { recursive: true, force: true }));

const SITE = "https://site.example";
const CDN = "https://cdn2.pictures.example";
const NUMBERS = [1, 2, 3];
const pageOf = (body, head = "") =>
  `<!doctype html><html lang="es-ES"><head><title>Sample | Leer manga</title>
  <meta name="theme-color" content="#ff8a3d">${head}</head><body>${body}</body></html>`;

/** The start and the end of a PNG of 800×1200; `mark` makes two of them different. */
function png(mark) {
  const bytes = Buffer.alloc(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.writeUInt32BE(800, 16);
  bytes.writeUInt32BE(1_200, 20);
  bytes[30] = mark;
  bytes.write("IEND", 56);
  return bytes;
}

/** A small site of each kind, as its software writes the pages. */
function madaraSite({ chapters = "page" } = {}) {
  const cards = NUMBERS.map(
    (id) => `<div class="row c-tabs-item__content"><a href="${SITE}/serie/m${id}/">
      <img src="data:image/png;base64,AA" data-src="${SITE}/covers/${id}.png"></a>
      <div class="post-title"><h3 class="h4"><a href="${SITE}/serie/m${id}/">Title ${id}</a></h3></div></div>`,
  ).join("");
  const list = [3, 2, 1]
    .map(
      (
        id,
      ) => `<li class="wp-manga-chapter"><a href="${SITE}/serie/m1/capitulo-${id}/">\n\t\tCapítulo ${id}\t</a>
      <span class="chapter-release-date"><i>2026-12-0${id}</i></span></li>`,
    )
    .join("");
  const holder = '<div id="manga-chapters-holder" data-id="7"></div>';
  return {
    "GET /": pageOf('<link href="/wp-content/themes/madara/style.css"><p>Hola</p>'),
    "GET /page/1/": pageOf(cards),
    "GET /serie/m1/": pageOf(`<div class="post-title"><h1>Title 1</h1></div>
      <div class="summary_image"><a href="${SITE}/serie/m1/"><img data-src="${SITE}/covers/1.png"></a></div>
      <div class="genres-content"><a href="/g/a">Acción</a></div>
      <ul class="version-chap">${chapters === "page" ? list : holder}</ul>`),
    "POST /serie/m1/ajax/chapters/": `<ul class="version-chap">${list}</ul>`,
    "GET /serie/m1/capitulo-1/": pageOf(
      `<div class="reading-content">${NUMBERS.map(
        (id) => `<img class="wp-manga-chapter-img" data-src=" ${CDN}/m1/${id}.png">`,
      ).join("")}</div>`,
    ),
  };
}

function yiimadaraSite() {
  const cards = NUMBERS.map(
    (
      id,
    ) => `<div class="page-item-detail"><div class="item-thumb"><img data-src="/covers/${id}.png"></div>
      <h3 class="item-title"><a href="/webtoon/m${id}/">Title ${id}</a></h3></div>`,
  ).join("");
  return {
    "GET /": pageOf(`<a href="/webtoons/">All</a>${cards}`),
    "GET /search/": pageOf(cards),
    "GET /webtoons/page/1/": pageOf(cards),
    "GET /webtoon/m1/": pageOf(
      `<div class="post-title"><h1>Title 1</h1></div><div class="summary_image"><img src="/covers/1.png"></div>
      <ul class="row-content-chapter">${[2, 1]
        .map(
          (id) => `<li><a class="chapter-name" href="/webtoon/m1/chapter-${id}/">Chapter ${id}</a>
          <span class="chapter-time">2026-12-0${id}</span></li>`,
        )
        .join("")}</ul>`,
      `<link rel="canonical" href="${SITE}/webtoon/m1/">`,
    ),
    "GET /webtoon/m1/chapter-1/": pageOf(
      `<div class="read-content">${NUMBERS.map((id) => `<img data-src="${CDN}/${id}.png">`).join("")}</div>`,
    ),
  };
}

function mangaboxSite() {
  const cards = `<div class="grid">${NUMBERS.map(
    (id) => `<div class="group"><img src="https://img.2xstorage.com/thumb/${id}.png">
      <h3><a href="/manga/m${id}">Title ${id}</a></h3></div>`,
  ).join("")}</div>`;
  const chapters = [2, 1].map((id) => ({
    chapter_name: `Chapter ${id}`,
    chapter_slug: `chapter-${id}`,
    chapter_num: id,
    updated_at: `2026-12-0${id}T00:00:00Z`,
  }));
  return {
    "GET /": pageOf(`<a href="/manga-list/hot-manga">Hot</a>${cards}`),
    "GET /search": pageOf(cards),
    "GET /manga-list/latest-manga": pageOf(cards),
    "GET /manga-list/hot-manga": pageOf(cards),
    "GET /manga/m1": pageOf(`<h1>Title 1</h1><a href="/manga/m1/chapter-1">Read</a>
      <img class="bg-stone-800" src="https://img.2xstorage.com/thumb/1.png">`),
    "GET /api/manga/m1/chapters": JSON.stringify({
      data: { chapters, pagination: { total: chapters.length } },
    }),
    "GET /manga/m1/chapter-1": pageOf(
      NUMBERS.map(
        (id) => `<div data-page="${id}"><img src="https://img.2xstorage.com/m1/${id}.png"></div>`,
      ).join(""),
    ),
  };
}

let runs = 0;
async function draft(site, { answer, args = [], address = SITE } = {}) {
  runs += 1;
  const out = path.join(folder, `draft-${runs}`);
  const lines = [];
  const asked = [];
  let pictures = 0;
  const code = await main([address, "--out", out, ...args], {
    print: (line) => lines.push(line),
    printError: (line) => lines.push(line),
    transport: {
      paceMs: 0,
      resolveHostAddresses: async () => ["93.184.216.34"],
      requestHop: async ({ url, method = "GET", headers }) => {
        const { pathname, href } = new URL(url);
        asked.push({ method, href, headers });
        const custom = answer?.({ method, pathname });
        if (custom !== undefined) return custom;
        const isPicture = pathname.endsWith(".png");
        pictures += isPicture ? 1 : 0;
        const body = isPicture ? png(pictures) : site[`${method} ${pathname}`];
        return {
          kind: "response",
          status: body === undefined ? 404 : 200,
          headers: { "content-type": isPicture ? "image/png" : "text/html" },
          body: Buffer.from(body ?? "missing"),
          finalUrl: href,
        };
      },
    },
  });
  const read = async (name) => JSON.parse(await readFile(path.join(out, name), "utf8"));
  return { code, output: lines.join("\n"), asked, out, read };
}

for (const [name, site] of Object.entries({
  Madara: madaraSite(),
  "Madara with a separate chapter list": madaraSite({ chapters: "ajax" }),
  YiiMadara: yiimadaraSite(),
  MangaBox: mangaboxSite(),
})) {
  test(`drafts a ${name} site that passes the parity check`, async () => {
    const { code, output, out, read } = await draft(site);
    assert.equal(code, 0, output);
    assert.match(output, /^PASS$/m);
    const recipe = await read("site.recipe.json");
    assert.equal(recipe.id, "site");
    assert.equal(recipe.name, "Sample");
    assert.deepEqual(recipe.languages, ["es"]);
    assert.equal(recipe.contentFlags.nsfw, true);
    assert.equal(recipe.imageReferer, "origin");
    const listing = await read("site.source.json");
    assert.equal(listing.channels.nightly.status, "draft");
    assert.equal(listing.channels.stable, undefined);
    assert.equal(listing.pitch.es, "Manga en español");
    assert.equal(listing.palette.glow, "#ff8a3d");
    assert.ok((await readdir(path.join(out, "pictures"))).length >= 4);
  });
}

test("fills in what is different in this site", async () => {
  const { read, output, asked } = await draft(madaraSite({ chapters: "ajax" }));
  const { domains, operations } = await read("site.recipe.json");
  assert.deepEqual(domains, ["site.example", "*.pictures.example"]);
  assert.equal(operations.detail.request.url, `${SITE}/serie/{mangaId}/`);
  assert.equal(operations.search.map.coverUrl.attr, "data-src");
  assert.equal(operations.chapters.request.method, "POST");
  assert.match(output, /desktop only/);
  // The pictures are asked for as the app does.
  const page = asked.find(({ href }) => href.startsWith(CDN));
  assert.equal(page.headers.referer, `${SITE}/`);
});

test("reports a bot check, asks once and writes nothing", async () => {
  const { code, output, asked, out } = await draft(madaraSite(), {
    answer: () => ({
      kind: "response",
      status: 403,
      headers: { "content-type": "text/html" },
      body: Buffer.from("<title>Just a moment...</title>"),
      finalUrl: "",
    }),
  });
  assert.equal(code, 1);
  assert.match(output, /bot check/);
  assert.equal(asked.length, 1);
  await assert.rejects(readdir(out));
});

test("a site that is down exits 2", async () => {
  const { code } = await draft(madaraSite(), {
    answer: () => {
      throw Object.assign(new Error("refused"), { code: "network.connect-refused" });
    },
  });
  assert.equal(code, 2);
});

test("says why a site has no template", async () => {
  const themesia = await draft({
    "GET /": pageOf('<link href="/wp-content/themes/mangareader/a.css">'),
  });
  assert.equal(themesia.code, 1);
  assert.match(themesia.output, /MangaThemesia.*inside a script/);
  const unknown = await draft({ "GET /": pageOf("<p>Hello</p>") });
  assert.equal(unknown.code, 1);
  assert.match(unknown.output, /No template fits/);
});

test("a draft that does not work is kept and fails", async () => {
  const site = madaraSite();
  const { code, output, read } = await draft(site, {
    answer: ({ pathname }) =>
      pathname.startsWith("/m1/")
        ? { kind: "response", status: 403, headers: {}, body: Buffer.from("no"), finalUrl: "" }
        : undefined,
  });
  assert.equal(code, 1);
  assert.match(output, /parity pages: FAIL/);
  assert.equal((await read("site.recipe.json")).id, "site");
});

test("declares numbered picture hosts together without invalid wildcards", () => {
  assert.deepEqual(
    declareHosts(SITE, [
      `${SITE}/a`,
      "https://i1.cdn.example/a",
      "https://i2.cdn.example/b",
      "https://img.other.example/c",
      "https://d1.cloudfront.net/d.png",
      "https://cdn1.co.uk/e.png",
      "javascript:void(0)",
      "blob:https://site.example/f",
    ]),
    ["site.example", "*.cdn.example", "img.other.example", "d1.cloudfront.net", "cdn1.co.uk"],
  );
});

test("yiimadara matches list links by segments without a regex, same-origin only", async () => {
  for (const prefix of ["[bad", "(a+)+$"]) {
    const cards = NUMBERS.map(
      (id) => `<div class="page-item-detail"><div class="item-thumb">
        <img src="javascript:void(0)" data-src="/covers/${id}.png"></div>
        <h3 class="item-title"><a href="/${prefix}/m${id}/">Title ${id}</a></h3></div>`,
    ).join("");
    const encoded = encodeURI(prefix);
    const site = {
      "GET /": pageOf(
        `<a href="https://other.example/${prefix}s/">Off-site</a>` +
          `<a href="http://[::1">Broken</a>` +
          `<a href="/${prefix}s/">All</a>${cards}`,
      ),
      "GET /search/": pageOf(cards),
      [`GET /${encoded}s/page/1/`]: pageOf(cards),
      [`GET /${encoded}/m1/`]: pageOf(
        `<div class="post-title"><h1>Title 1</h1></div><div class="summary_image"><img src="/covers/1.png"></div>
        <ul class="row-content-chapter">${[2, 1]
          .map(
            (
              id,
            ) => `<li><a class="chapter-name" href="/${prefix}/m1/chapter-${id}/">Chapter ${id}</a>
            <span class="chapter-time">2026-12-0${id}</span></li>`,
          )
          .join("")}</ul>`,
        `<link rel="canonical" href="${SITE}/${prefix}/m1/">`,
      ),
      [`GET /${encoded}/m1/chapter-1/`]: pageOf(
        `<div class="read-content">${NUMBERS.map((id) => `<img data-src="${CDN}/${id}.png">`).join("")}</div>`,
      ),
    };
    const { code, output } = await draft(site);
    // Must not crash with SyntaxError or ReDoS; exits cleanly (0 or 1).
    assert.ok(code === 0 || code === 1, output);
    assert.doesNotMatch(output, /SyntaxError/);
  }
});

test("mangabox stops cleanly when the chapter list is not valid JSON", async () => {
  const site = {
    ...mangaboxSite(),
    "GET /api/manga/m1/chapters": "<html><body>not json</body></html>",
  };
  const { code, output } = await draft(site);
  assert.equal(code, 1);
  assert.match(output, /chapter data/);
});

test("picks colours only from a real colour", () => {
  assert.equal(draftPalette("#ffffff"), undefined);
  assert.equal(draftPalette(undefined), undefined);
  for (const colour of Object.values(draftPalette("#1188ee")))
    assert.match(colour, /^#[0-9a-f]{6}$/);
});

test("refuses an address it should not open", () => {
  assert.throws(() => parseCommand(["http://site.example"]), /https/);
  assert.throws(() => parseCommand(["https://user@site.example"]), /user/);
  assert.throws(() => parseCommand([SITE, "--id", "../up"]), /--id/);
});
