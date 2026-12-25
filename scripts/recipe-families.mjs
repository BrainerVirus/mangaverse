/**
 * Templates for sites made with the same software. A template looks at a site's own pages to
 * fill in what changes between sites (paths, picture attributes, picture hosts), then writes
 * the recipe. It only proposes: the parity check of recipe-test.mjs decides if the recipe works.
 */
import { parseHtml } from "../packages/extensions-sdk/dist/parse-html.js";

/** A reason to stop, written for the person who runs the command. */
export class SiteStop extends Error {}

const NO_SERIES = "The search page lists no series, or its layout is different.";

const PAGE = { type: "integer", min: 1, max: 10_000, default: 1 };
const QUERY = { type: "string", required: false, default: "", maxLength: 200 };
const ID = { type: "string", minLength: 1, maxLength: 400 };
const PAGED = { pagination: { mode: "page", pageParam: "page" } };

/** Where a picture's address can be, the lazy-loading places first. */
const IMAGE_ATTRIBUTES = ["data-src", "data-lazy-src", "data-lzl-src", "data-original", "src"];

export function readHtml(text) {
  const parsed = parseHtml(text);
  if (!parsed.ok) throw new SiteStop("The site answered with a page that cannot be read.");
  return parsed.value;
}

const operation = (url, params, items, map, extra = {}) => ({
  response: "html",
  request: { method: "GET", url, params },
  language: { mode: "none" },
  items,
  map,
  ...extra,
});
const segment = (selector, index) => ({
  selector,
  attr: "href",
  transform: { name: "path-segment", index },
});
const text = (selector) => ({ selector, transform: "strip-html" });
const picture = (selector, attr) => ({
  ...(selector !== undefined ? { selector } : {}),
  attr,
  transform: "absolute-url",
});

const segmentsOf = (url) => new URL(url).pathname.split("/").filter(Boolean);
const isPicture = (value, base) => {
  if (value === undefined) return false;
  const trimmed = value.trim();
  if (!URL.canParse(trimmed, base)) return false;
  const { protocol } = new URL(trimmed, base);
  return protocol === "https:" || protocol === "http:";
};

function readJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new SiteStop("The site answered with chapter data that cannot be read.");
  }
}

/** The attribute most of the pictures use, and the hosts they come from. */
function readPictures(images, base, what) {
  const attr = IMAGE_ATTRIBUTES.find((name) => {
    const usable = images.filter((image) => isPicture(image.getAttribute(name), base));
    return usable.length > 0 && usable.length * 2 >= images.length;
  });
  if (attr === undefined) throw new SiteStop(`No ${what} pictures were found in the page.`);
  const urls = images
    .map((image) => image.getAttribute(attr))
    .filter((value) => isPicture(value, base))
    .map((value) => new URL(value.trim(), base).href);
  return { attr, urls };
}

/** The first series of a list. Its path tells where the series id is. */
function firstSeries(root, cards, link, base) {
  const links = root
    .querySelectorAll(cards)
    .map((card) => card.querySelector(link)?.getAttribute("href"))
    .filter((href) => href !== undefined && URL.canParse(href, base))
    .map((href) => new URL(href, base))
    .filter((target) => target.origin === base)
    .map((target) => target.href);
  const prefixOf = (url) => segmentsOf(url).slice(0, -1).join("/");
  const counts = new Map();
  for (const url of links) counts.set(prefixOf(url), (counts.get(prefixOf(url)) ?? 0) + 1);
  const [prefix] = [...counts].sort(([, a], [, b]) => b - a)[0] ?? [];
  if (!prefix) throw new SiteStop(NO_SERIES);
  const notes =
    counts.size > 1
      ? [`Series are in several folders (${[...counts.keys()].join(", ")}). Only ${prefix} works.`]
      : [];
  return { prefix, url: links.find((url) => prefixOf(url) === prefix), notes };
}

/** The two card layouts of the theme: the item, and the link with its title. */
const MADARA_CARDS = [
  { cards: ".c-tabs-item__content", link: "h3 > a" },
  { cards: ".manga__item", link: ".post-title a" },
];

const madara = {
  id: "madara",
  name: "Madara",
  matches: (html) => /themes\/madara|Powered by Madara/i.test(html),
  async probe(origin, ask) {
    let search;
    let layout;
    let query;
    // A small site may have nothing for the first word.
    for (query of ["one", "a"]) {
      search = readHtml(await ask(`${origin}/page/1/?s=${query}&post_type=wp-manga`));
      layout = MADARA_CARDS.find(({ cards }) => search.querySelector(cards) !== null);
      if (layout !== undefined) break;
    }
    if (layout === undefined) throw new SiteStop(NO_SERIES);
    const { cards, link } = layout;
    const series = firstSeries(search, cards, link, origin);
    const covers = readPictures(search.querySelectorAll(`${cards} img`), origin, "cover");
    const detail = readHtml(await ask(series.url));
    const detailCover = readPictures(
      detail.querySelectorAll(".summary_image img"),
      origin,
      "cover",
    );

    const hasChapters = (page) => page.querySelectorAll("li.wp-manga-chapter").length > 0;
    const isInPage = hasChapters(detail);
    const chaptersUrl = `${series.url.replace(/\/?$/, "/")}ajax/chapters/`;
    const list = isInPage ? detail : readHtml(await ask(chaptersUrl, { method: "POST" }));
    // The last one of the list: the newest can be locked.
    const chapter = list.querySelectorAll("li.wp-manga-chapter a[href]").at(-1);
    const chapterHref = chapter?.getAttribute("href");
    if (chapterHref === undefined || !URL.canParse(chapterHref, origin)) {
      throw new SiteStop("The series page lists no chapters.");
    }
    const reader = readHtml(await ask(new URL(chapterHref, origin).href));
    const pages = readPictures(
      reader.querySelectorAll(".reading-content img.wp-manga-chapter-img"),
      origin,
      "chapter",
    );
    return {
      query,
      settings: {
        seriesPath: series.prefix,
        cards,
        link,
        coverAttr: covers.attr,
        detailCoverAttr: detailCover.attr,
        pageAttr: pages.attr,
        chapters: isInPage ? "page" : "ajax",
      },
      pictures: [...covers.urls, ...detailCover.urls, ...pages.urls],
      notes: [
        ...series.notes,
        ...(isInPage
          ? []
          : [
              "The chapter list needs a POST request, which the web app cannot send: desktop only.",
            ]),
      ],
    };
  },
  operations(origin, { seriesPath, cards, link, coverAttr, detailCoverAttr, pageAttr, chapters }) {
    const at = seriesPath.split("/").length;
    const series = `${origin}/${seriesPath}/{mangaId}/`;
    const list = (path, params) =>
      operation(
        `${origin}/page/{page}/?${path}`,
        { ...params, page: PAGE },
        cards,
        {
          mangaId: segment(link, at),
          title: text(link),
          coverUrl: picture("img", coverAttr),
        },
        PAGED,
      );
    const chapterList = operation(
      chapters === "page" ? series : `${series}ajax/chapters/`,
      { mangaId: ID },
      "li.wp-manga-chapter",
      {
        chapterId: segment("a", at + 1),
        title: { selector: "a", transform: "trim" },
        index: { selector: "a", transform: { name: "split", separator: " ", index: 1 } },
        publishedAt: { selector: ".chapter-release-date", transform: "date-iso" },
      },
    );
    if (chapters === "ajax") {
      chapterList.request = {
        ...chapterList.request,
        method: "POST",
        body: { kind: "form", fields: { action: "manga_get_chapters" } },
      };
    }
    return {
      search: list("s={query}&post_type=wp-manga", { query: QUERY }),
      browseLatest: list("s=&post_type=wp-manga&m_orderby=latest", {}),
      browsePopular: list("s=&post_type=wp-manga&m_orderby=views", {}),
      detail: operation(series, { mangaId: ID }, "body", {
        mangaId: segment(".summary_image > a", at),
        title: text(".post-title > h1"),
        description: text(".description-summary"),
        coverUrl: picture(".summary_image > a > img", detailCoverAttr),
        tags: { selector: ".genres-content > a", transform: "trim" },
      }),
      chapters: chapterList,
      pages: operation(
        `${origin}/${seriesPath}/{mangaId}/{chapterId}/`,
        { mangaId: ID, chapterId: ID },
        ".reading-content img.wp-manga-chapter-img",
        { imageUrl: picture(undefined, pageAttr) },
      ),
    };
  },
};

const yiimadara = {
  id: "yiimadara",
  name: "YiiMadara",
  matches: (html) => /class="[^"]*page-item-detail/.test(html) && !/wp-content/.test(html),
  async probe(origin, ask) {
    const cards = ".page-item-detail";
    const search = readHtml(await ask(`${origin}/search/?s=one`));
    const series = firstSeries(search, cards, ".item-title a", origin);
    const covers = readPictures(
      search.querySelectorAll(`${cards} .item-thumb img`),
      origin,
      "cover",
    );
    const detail = readHtml(await ask(series.url));
    const chapter = detail.querySelectorAll(".row-content-chapter a.chapter-name").at(-1);
    const chapterHref = chapter?.getAttribute("href");
    if (chapterHref === undefined || !URL.canParse(chapterHref, origin)) {
      throw new SiteStop("The series page lists no chapters.");
    }
    const reader = readHtml(await ask(new URL(chapterHref, origin).href));
    const pages = readPictures(reader.querySelectorAll(".read-content img"), origin, "chapter");
    const prefixSegments = segmentsOf(series.url).slice(0, -1);
    const wantedList = [...prefixSegments.slice(0, -1), `${prefixSegments.at(-1)}s`];
    const listSegments = readHtml(await ask(`${origin}/`))
      .querySelectorAll("a[href]")
      .map((link) => link.getAttribute("href"))
      .filter((href) => href !== undefined && URL.canParse(href, origin))
      .map((href) => new URL(href, origin))
      .filter((target) => target.origin === origin)
      .map((target) => segmentsOf(target.href))
      .find(
        (segments) =>
          segments.length >= wantedList.length &&
          wantedList.every(
            (part, index) => segments[segments.length - wantedList.length + index] === part,
          ),
      );
    return {
      settings: {
        seriesPath: series.prefix,
        listPath: listSegments === undefined ? `${series.prefix}s` : listSegments.join("/"),
        coverAttr: covers.attr,
        pageAttr: pages.attr,
      },
      pictures: [...covers.urls, ...pages.urls],
      notes: series.notes,
    };
  },
  operations(origin, { seriesPath, listPath, coverAttr, pageAttr }) {
    const at = seriesPath.split("/").length;
    const series = `${origin}/${seriesPath}/{mangaId}/`;
    const list = (url, params, extra) =>
      operation(
        `${origin}/${url}`,
        params,
        ".page-item-detail",
        {
          mangaId: segment(".item-title a", at),
          title: { selector: ".item-title a", transform: "trim" },
          coverUrl: picture(".item-thumb img", coverAttr),
        },
        extra,
      );
    return {
      search: list("search/?s={query}", { query: QUERY }),
      browseLatest: list(`${listPath}/page/{page}/?orderby=latest`, { page: PAGE }, PAGED),
      browsePopular: list(`${listPath}/page/{page}/?orderby=trending`, { page: PAGE }, PAGED),
      detail: operation(series, { mangaId: ID }, "html", {
        mangaId: segment('link[rel="canonical"]', at),
        title: { selector: ".post-title h1", transform: "trim" },
        description: text(".entry-content"),
        coverUrl: picture(".summary_image img", "src"),
      }),
      chapters: operation(series, { mangaId: ID }, ".row-content-chapter li", {
        chapterId: segment("a.chapter-name", at + 1),
        title: { selector: "a.chapter-name", transform: "trim" },
        index: {
          selector: "a.chapter-name",
          transform: { name: "split", separator: " ", index: 1 },
        },
        publishedAt: { selector: "span.chapter-time", transform: "date-iso" },
      }),
      pages: operation(
        `${origin}/${seriesPath}/{mangaId}/{chapterId}/`,
        { mangaId: ID, chapterId: ID },
        ".read-content img",
        { imageUrl: picture(undefined, pageAttr) },
      ),
    };
  },
};

const mangabox = {
  id: "mangabox",
  name: "MangaBox",
  // The new layout. The old one (.list-comic-item-wrap) keeps its search behind a bot check.
  matches: (html) => /manga-list\/hot-manga/.test(html) && /2xstorage\.com/.test(html),
  async probe(origin, ask) {
    const cards = "div.grid > div.group";
    const search = readHtml(await ask(`${origin}/search?q=one&page=1`));
    const series = firstSeries(search, cards, "h3 > a", origin);
    const covers = readPictures(search.querySelectorAll(`${cards} img`), origin, "cover");
    const listed = readJson(
      await ask(`${origin}/api/manga/${segmentsOf(series.url).at(-1)}/chapters?limit=100&offset=0`),
    );
    const slug = listed?.data?.chapters?.at(-1)?.chapter_slug;
    if (typeof slug !== "string") throw new SiteStop("The series lists no chapters.");
    const reader = readHtml(await ask(`${series.url.replace(/\/$/, "")}/${slug}`));
    const pages = readPictures(reader.querySelectorAll("div[data-page] > img"), origin, "chapter");
    return {
      settings: { seriesPath: series.prefix, coverAttr: covers.attr, pageAttr: pages.attr },
      pictures: [...covers.urls, ...pages.urls],
      notes: series.notes,
    };
  },
  operations(origin, { seriesPath, coverAttr, pageAttr }) {
    const at = seriesPath.split("/").length;
    const series = `${origin}/${seriesPath}/{mangaId}`;
    const list = (url, params) =>
      operation(
        `${origin}/${url}`,
        { ...params, page: PAGE },
        "div.grid > div.group",
        {
          mangaId: segment("h3 > a", at),
          title: text("h3 > a"),
          coverUrl: picture("img", coverAttr),
        },
        PAGED,
      );
    return {
      search: list("search?q={query}&page={page}", { query: QUERY }),
      browseLatest: list("manga-list/latest-manga?page={page}", {}),
      browsePopular: list("manga-list/hot-manga?page={page}", {}),
      detail: operation(series, { mangaId: ID }, "body", {
        mangaId: segment(`a[href^="/${seriesPath}/"][href*="/chapter-"]`, at),
        title: text("h1"),
        description: text(".prose-summary"),
        coverUrl: picture('img[class*="bg-stone-800"]', "src"),
        tags: { selector: 'a.max-w-full[href^="/genre/"]', transform: "trim" },
      }),
      chapters: {
        response: "json",
        request: {
          method: "GET",
          url: `${origin}/api/manga/{mangaId}/chapters?limit={limit}&offset={offset}`,
          params: {
            mangaId: ID,
            page: PAGE,
            limit: { type: "integer", min: 1, max: 100, default: 100 },
            offset: { type: "integer", min: 0, default: 0 },
          },
        },
        language: { mode: "none" },
        pagination: {
          mode: "offset",
          pageParam: "page",
          limitParam: "limit",
          offsetParam: "offset",
          totalPath: "json.data.pagination.total",
        },
        items: "json.data.chapters[]",
        map: {
          chapterId: "chapter_slug",
          title: "chapter_name",
          index: { path: "chapter_num", transform: "number" },
          publishedAt: { path: "updated_at", transform: "date-iso" },
        },
      },
      pages: operation(
        `${series}/{chapterId}`,
        { mangaId: ID, chapterId: ID },
        "div[data-page] > img",
        { imageUrl: picture(undefined, pageAttr) },
      ),
    };
  },
};

export const FAMILIES = [madara, mangabox, yiimadara];

/** Software that is recognized, with the reason no template can cover it today. */
export const UNSUPPORTED = [
  {
    name: "MangaThemesia",
    matches: (html) => /themes\/(mangareader|mangathemesia)|ts_reader/.test(html),
    reason:
      "Its chapter pages are listed inside a script, which a recipe cannot read yet. See docs/adding-a-source.md.",
  },
];
