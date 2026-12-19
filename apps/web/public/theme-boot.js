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
new Promise(function (resolve) {
  resolve(paint());

  function isCanvasColor(value) {
    // Reject contextual values: the snapshot has to stand on its own before hydration.
    if (!value || /^(?:inherit|initial|unset|revert(?:-layer)?|currentcolor|transparent)$|\b(?:var|env|attr)\(/i.test(value.trim())) {
      return false;
    }
    return typeof CSS === "undefined"
      ? /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(value)
      : CSS.supports("color", value);
  }

  function paint() {
    var raw = localStorage.getItem("mangaverse.theme.paint");
    if (typeof raw !== "string") return;
    var parts = raw.split("|");
    var appearance = parts[0];
    var background = parts[1];
    var foreground = parts[2];
    if (
      parts.length !== 3 ||
      (appearance !== "light" && appearance !== "dark") ||
      !isCanvasColor(background) ||
      !isCanvasColor(foreground)
    ) {
      return;
    }
    var root = document.documentElement;
    root.classList.toggle("dark", appearance === "dark");
    root.style.setProperty("--background", background);
    root.style.setProperty("--foreground", foreground);
  }
}).catch(function () {});

new Promise(function (resolve) {
  resolve(preloadDisplayFont());

  function preloadDisplayFont() {
    var themeId = localStorage.getItem("themeId") || "hanko-pop";
    var data = document.getElementById("display-font-preloads");
    if (!data) return;
    var map = JSON.parse(data.textContent || "{}");
    var href = map && typeof map === "object" ? map[themeId] : undefined;
    if (typeof href !== "string" || href === "") return;
    var link = document.createElement("link");
    link.rel = "preload";
    link.as = "font";
    link.type = "font/woff2";
    link.crossOrigin = "anonymous";
    link.href = href;
    document.head.appendChild(link);
  }
}).catch(function () {});
