// The "How MangaVerse works" page. build-tour.mjs bundles this file with the logo's geometry and
// replaces PALETTES with the app's own theme colours.
import { brandMark } from "../../packages/design-system/src/components/brand-art.ts";

/* global PALETTES */
const BRAND_THEME = "hanko-pop";
const PAGES = 12;
const dark = matchMedia("(prefers-color-scheme: dark)");
const byId = (id) => document.getElementById(id);
const state = { offline: false, page: 1, open: true, theme: BRAND_THEME };

const mode = () => (dark.matches ? "dark" : "light");
const mark = (p, gap = p.bg, pet = "sumi") =>
  brandMark(
    { head: p.ink, book: p.accent, eye: dark.matches ? p.bg : p.surface, line: p.onAccent, gap },
    pet,
  );
const scene = (label, body) =>
  `<svg viewBox="0 0 600 270" role="img" aria-label="${label}">${body}</svg>`;
const label = (x, y, text, fill, size = 17) =>
  `<text x="${x}" y="${y}" text-anchor="middle" font-weight="700" font-size="${size}" fill="${fill}">${text}</text>`;

function libraryArt(p, covers) {
  const books = covers.map((fill, i) => {
    const x = 48 + i * 42;
    const y = i % 2 ? 84 : 72;
    return `<rect x="${x}" y="${y}" width="36" height="${184 - y}" rx="4" fill="${fill}" stroke="${p.edge}" stroke-width="3"/><path d="M${x + 8} ${y + 16}H${x + 28}" stroke="#121010" stroke-width="3" opacity=".6"/>`;
  });
  const cut = state.offline
    ? `<path d="M390 126H444" stroke="${p.muted}" stroke-width="5" stroke-dasharray="4 10"/><path d="M406 112L428 140M428 112L406 140" stroke="${p.accent}" stroke-width="6" stroke-linecap="round"/>`
    : `<path d="M390 126H444" stroke="${p.accent}" stroke-width="5"/>`;
  return scene(
    state.offline
      ? "Your library on your device, cut off from a source outside it"
      : "Your library on your device, connected to a source outside it",
    `<rect width="600" height="270" fill="${p.bg}"/><rect x="24" y="40" width="360" height="200" rx="18" fill="${p.surface}" stroke="${p.edge}" stroke-width="3"/>${books.join("")}<path d="M40 186H262" stroke="${p.edge}" stroke-width="5"/>${label(150, 220, "Your library", p.ink)}<g transform="translate(274 86) scale(1.4)">${mark(p, p.surface)}</g><g opacity="${state.offline ? 0.4 : 1}"><rect x="450" y="78" width="126" height="96" rx="14" fill="${p.surface}" stroke="${p.edge}" stroke-width="3"${state.offline ? ' stroke-dasharray="8 7"' : ""}/>${label(513, 132, "A source", p.ink)}</g>${cut}`,
  );
}

function placeArt(p, covers) {
  const sheet = (i) => {
    const x = 150 + i * 155;
    const drop = ((state.page + i) % 3) * 24;
    return `<rect x="${x}" y="18" width="145" height="200" fill="${p.surface}" stroke="${p.edge}" stroke-width="3"/><rect x="${x + 10}" y="28" width="125" height="${60 + drop}" fill="${covers[(state.page + i) % 5]}"/><rect x="${x + 10}" y="${96 + drop}" width="58" height="${112 - drop}" fill="${p.rule}"/><rect x="${x + 76}" y="${96 + drop}" width="59" height="${112 - drop}" fill="${p.ink}"/>`;
  };
  const body = state.open
    ? sheet(0) + sheet(1)
    : `<g transform="translate(236 44) scale(2)">${mark(p)}</g>`;
  return scene(
    state.open
      ? `A reader showing page ${state.page} of ${PAGES}`
      : `The closed reader, with page ${state.page} of ${PAGES} remembered`,
    `<rect width="600" height="270" fill="${p.bg}"/>${body}<rect x="150" y="236" width="300" height="10" rx="5" fill="${p.rule}"/><rect x="150" y="236" width="${(300 / PAGES) * state.page}" height="10" rx="5" fill="${p.accent}"/>`,
  );
}

function themeArt(p) {
  const name = (p.upper ? p.name.toUpperCase() : p.name).replace("&", "&amp;");
  const font = p.font.replaceAll('"', "'");
  return scene(
    `${p.name.replace("&", "&amp;")} theme`,
    `<rect width="600" height="270" fill="${p.bg}"/><g transform="translate(58 58) scale(2.3)">${mark(p, p.bg, p.pet)}</g><text x="250" y="132" font-family="${font}" font-weight="${p.weight}" font-size="42" fill="${p.ink}">${name}</text><rect x="250" y="158" width="150" height="44" rx="${p.radius}" fill="${p.accent}" stroke="${p.edge}" stroke-width="${p.edgeWidth}"/>${label(325, 186, "Read", p.onAccent)}`,
  );
}

function render() {
  const themes = PALETTES[mode()];
  const p = themes[BRAND_THEME];
  const covers = [BRAND_THEME, "mecha-draft", "shojo-bloom", "neon-yatai", BRAND_THEME].map(
    (id) => themes[id].accent,
  );
  const root = document.documentElement.style;
  root.colorScheme = mode();
  for (const key of ["bg", "surface", "ink", "muted", "edge", "rule", "accent"]) {
    root.setProperty(`--${key}`, p[key]);
  }
  root.setProperty("--on-accent", p.onAccent);
  root.setProperty("--shadow", dark.matches ? "#000" : p.ink);

  byId("hero-mark").innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true">${mark(p)}</svg>`;
  byId("library-art").innerHTML = libraryArt(p, covers);
  byId("network").textContent = state.offline ? "Go online" : "Go offline";
  byId("library-status").textContent = state.offline
    ? "Offline: the shelf is still here."
    : "Online: the source can send new chapters.";
  byId("place-art").innerHTML = placeArt(p, covers);
  byId("turn").hidden = !state.open;
  byId("toggle").textContent = state.open ? "Close" : "Open again";
  byId("place-status").textContent = state.open
    ? `Page ${state.page} of ${PAGES}`
    : `Closed. Page ${state.page} is remembered.`;
  byId("theme-art").innerHTML = themeArt(themes[state.theme]);
  for (const button of byId("themes").children) {
    button.setAttribute("aria-pressed", String(button.dataset.theme === state.theme));
  }
}

const update = (change) => () => {
  change();
  render();
};
for (const [id, { name }] of Object.entries(PALETTES.light)) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.theme = id;
  button.textContent = name;
  button.addEventListener(
    "click",
    update(() => (state.theme = id)),
  );
  byId("themes").append(button);
}
byId("network").addEventListener(
  "click",
  update(() => (state.offline = !state.offline)),
);
byId("turn").addEventListener(
  "click",
  update(() => (state.page = (state.page % PAGES) + 1)),
);
byId("toggle").addEventListener(
  "click",
  update(() => (state.open = !state.open)),
);
dark.addEventListener("change", render);
render();
