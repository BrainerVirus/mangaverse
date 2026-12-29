// Paints the saved theme's canvas before the first frame. Loaded as a blocking classic
// script from the document head (same-origin, so it passes `script-src 'self'`).
//
// Reads the `appearance|background|foreground` snapshot that `applyThemeToRoot` writes and
// sets only the `dark` class and `--background`/`--foreground` on the root; the real theme
// apply follows and owns the rest. The key and format mirror
// `app/features/theme/paint-snapshot.ts`; `paint-snapshot.test.ts` pins the two together.
// The executor runs synchronously; only handling a storage exception is deferred.
//
// It also preloads the saved theme's display face, from the id -> file map the root head embeds
// as `<script type="application/json" id="display-font-preloads">`: the file then downloads
// beside the app bundle instead of after the lazy face CSS parses (a late face swaps in under
// the first heading and moves it). Same-origin only, so `font-src 'self'` covers it.
(function () {
  function isCanvasColor(value) {
    // Reject contextual values: the snapshot has to stand on its own before hydration.
    if (
      !value ||
      /^(?:inherit|initial|unset|revert(?:-layer)?|currentcolor|transparent)$|\b(?:var|env|attr)\(/i.test(
        value.trim(),
      )
    ) {
      return false;
    }
    return typeof CSS === "undefined"
      ? /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(value)
      : CSS.supports("color", value);
  }

  function isEdgeWidth(value) {
    return typeof value === "string" && /^(?:0|[0-9]*\.?[0-9]+)(?:px|rem|em)$/.test(value);
  }

  new Promise(function (resolve) {
    resolve(paint());

    function paint() {
      var raw = localStorage.getItem("mangaverse.theme.paint");
      if (typeof raw !== "string") return;
      var parts = raw.split("|");
      var appearance = parts[0];
      var background = parts[1];
      var foreground = parts[2];
      var edgeWidth = parts[3];
      if (
        (parts.length !== 3 && parts.length !== 4) ||
        (appearance !== "light" && appearance !== "dark") ||
        !isCanvasColor(background) ||
        !isCanvasColor(foreground) ||
        (parts.length === 4 && !isEdgeWidth(edgeWidth))
      ) {
        return;
      }
      var root = document.documentElement;
      root.classList.toggle("dark", appearance === "dark");
      root.style.setProperty("--background", background);
      root.style.setProperty("--foreground", foreground);
      if (parts.length === 4) root.style.setProperty("--edge-width", edgeWidth);
      // The installed app's status bar. Browsers use the first theme-color meta, so this goes in
      // front of the static default; `app/features/theme/theme-color.ts` updates it later.
      var meta = document.createElement("meta");
      meta.id = "app-theme-color";
      meta.name = "theme-color";
      meta.content = background;
      document.head.prepend(meta);
    }
  }).catch(function () {});

  // Restores the saved theme's logo pet and brand colours before first paint so the
  // prerendered landing mark does not flash the default pet before hydration (#800).
  new Promise(function (resolve) {
    resolve(paintBrand());

    function paintBrand() {
      var raw = localStorage.getItem("mangaverse.theme.brand");
      if (typeof raw !== "string") return;
      var parts = raw.split("|");
      if (parts.length !== 5) return;
      var pet = parts[0];
      var tile = parts[1];
      var ink = parts[2];
      var paper = parts[3];
      var radius = parts[4];
      if (
        !/^(?:sumi|pon|kiri|onimaru|momo|kon|kiko)$/.test(pet) ||
        !isCanvasColor(tile) ||
        !isCanvasColor(ink) ||
        !isCanvasColor(paper) ||
        !isEdgeWidth(radius)
      ) {
        return;
      }
      var root = document.documentElement;
      root.dataset.pet = pet;
      root.style.setProperty("--brand-tile", tile);
      root.style.setProperty("--brand-ink", ink);
      root.style.setProperty("--brand-paper", paper);
      root.style.setProperty("--brand-radius", radius);
    }
  }).catch(function () {});
})();

// Marks a browser that has finished setup, from the routing cookie the app writes
// (`app/lib/onboarding-cookie.ts`). The prerendered `/` holds the landing page, so without this
// a signed-in reader sees it flash at every launch until the database answers.
new Promise(function (resolve) {
  resolve(markReturning());

  function markReturning() {
    if (/(?:^|;\s*)mangaverse_onboarding=done(?:;|$)/.test(document.cookie)) {
      document.documentElement.dataset.returning = "";
    }
  }
}).catch(function () {});

// The tab icon in the saved theme's colours, from `app/features/theme/tab-icon.ts`. Browsers use
// the last icon link, and Safari reads it once, when the page finishes loading.
new Promise(function (resolve) {
  resolve(paintTabIcon());

  function paintTabIcon() {
    var icon = localStorage.getItem("mangaverse.theme.tab-icon");
    if (typeof icon !== "string" || !icon.startsWith("data:image/svg+xml,")) return;
    var link = document.createElement("link");
    link.id = "app-tab-icon";
    link.rel = "icon";
    link.type = "image/svg+xml";
    link.href = icon;
    document.head.appendChild(link);
  }
}).catch(function () {});

new Promise(function (resolve) {
  resolve(preloadDisplayFont());

  function preloadDisplayFont() {
    var themeId = localStorage.getItem("themeId") || "hanko-pop";
    var data = document.getElementById("display-font-preloads");
    if (!data) return;
    var map = JSON.parse(data.textContent || "{}");
    var face = map && typeof map === "object" ? map[themeId] : undefined;
    // A cached document may still have the URL-only manifest.
    var href = typeof face === "string" ? face : face?.href;
    if (typeof href !== "string" || href === "") return;
    if (typeof face === "object") {
      var root = document.documentElement;
      root.dataset.displayFont = face.id;
      root.style.setProperty("--font-display", face.family);
      root.style.setProperty("--font-display-scale", String(face.scale));
      root.style.setProperty("--font-display-weight", String(face.weight));
      root.style.setProperty("--font-display-tracking", face.tracking);
    }
    var link = document.createElement("link");
    link.rel = "preload";
    link.as = "font";
    link.type = "font/woff2";
    link.crossOrigin = "anonymous";
    link.href = href;
    document.head.appendChild(link);
  }
}).catch(function () {});
