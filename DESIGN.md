# MangaVerse design system

This is the design authority for MangaVerse: tokens, composition, layout, accessibility and motion.
[Design spec 9](docs/overhaul/09-design.md) sets the product requirements. The
[approved concepts](docs/overhaul/concepts/README.md) show the direction for Library, Manga detail and
Reader; their exact type sizes and control geometry are illustrative. The running
[`/design-system`](apps/web/app/routes/design-system.tsx) page shows what is implemented.

Amended 2026-12-12 per the UX redesign proposal (owner-approved decisions O1–O8): §4 phone gutters
and section headings, §5 motion, §6 screen classes, §7.4 field height, overlays and all-fail errors,
§7.6 reader sheet and phone chrome. Rules marked _(additive, not yet shipped)_ name tokens or
components that land with their implementation slice; until then, use the nearest shipped one.

## 1. Direction

Adapt Apple's liquid glass to feel playful and welcoming. Warm neutrals give cover art room; one
vivid accent draws the eye to what matters. Generous corners, pill controls and quick, spring-like
settling give the shell its personality. Use that energy for browsing and feedback, not reading.
Glass belongs on floating controls when it preserves real context behind them. Cards, forms, lists
and the reading stage remain solid.

The shared foundation ships a coral primary, a soft colour wash behind shell controls, generous
box and glass corners, and pill buttons. The Library slice applies coral to unread counts and
reading progress and pills the search and segmented controls; the Manga detail slice stands the
title on art that fades into the canvas. Reader chrome and settings remain
restyle targets. Use the shipped tokens for functional repairs and the approved concepts before
redesigning a screen.
The app ships seven built-in manga themes (§2.6), each with a light and a dark set; Hanko Pop is
the default. The earlier presets (Minimal and the rest) remain selectable. Do not add
displacement-filter effects.

## 2. Material and depth

### 2.1. Glass tiers

The shared [stylesheet](packages/design-system/src/styles/globals.css) owns the exact fills and
effects. Use `GlassSurface`, or `GlassPanel` when it needs panel padding. Never recreate glass with
`backdrop-*` or translucent white/black fills in a feature.

Alphas below are the legacy (Minimal) values. Each theme sets its own glass tint and the alpha of
the three app tiers (§2.6); the stage tier is never themed.

| Level / fill token            | Light / dark alpha  | Blur / saturation | Use                                                                              |
| ----------------------------- | ------------------- | ----------------- | -------------------------------------------------------------------------------- |
| `thin` / `--glass-thin`       | .55 / .55           | 12px / 140%       | Local tint, such as a segment trough over a known surface. No text over imagery. |
| `regular` / `--glass-regular` | .68 / .66           | 20px / 160%       | Floating controls such as a toolbar over scrolling content.                      |
| `thick` / `--glass-thick`     | .82 / .78           | 32px / 180%       | Foreground controls such as a sheet, dialog, palette or floating navigation.     |
| `stage` / `--glass-stage`     | .78 in either theme | 24px / 120%       | Dark reader chrome over artwork, with plates under the control rows.             |

The shared 55% black / 8px `glass-scrim` is the only non-tier blur and is for modal backdrops.
An overlay without meaningful content behind it should use a solid raised surface.

### 2.2. Light and backdrop

`GlassSurface` owns the hairline (`--glass-edge`), sheen, specular top light and inner shadow through
`RefractionLayer`. Do not use `--border` on glass. Set `--glass-plate` behind text or controls that sit
over artwork; a gradient alone is not a legibility guarantee. These decorative layers are
`aria-hidden`, ignore pointer events and never cover interactive content.

### 2.3. Ambient backdrop

The shell mounts at most one non-interactive `AmbientBackdrop` (a pinned `canvas-strip` bar may hold a
second, clipped to its own box, so the wash runs through the bar unbroken); it stays behind the shell, never
inside the reader. The four radial washes sit over `--background` (dark wash opacity `.95`):

| Stop       | Light     | Dark      |
| ---------- | --------- | --------- |
| `--wash-a` | `#ffd6c2` | `#5a2b3f` |
| `--wash-b` | `#d9cffd` | `#2a2f7a` |
| `--wash-c` | `#c9ecd9` | `#1d4a52` |
| `--wash-d` | `#ffe9b8` | `#5b3a1a` |

The wash is hidden when the glass profile is not full or transparency is reduced, and it ships
with the Minimal palette (`default`) only: a built-in or custom theme paints its own canvas and keeps
its own text and focus contrast until it defines a wash of its own. It gives floating controls
context, not a reason to make content translucent. Neither wash nor cover lighting should tint the
page being read.

### 2.4. Shadows

| Utility     | Token           | Role                                     |
| ----------- | --------------- | ---------------------------------------- |
| `shadow-sm` | `--elevation-1` | Quiet solid cards and panels             |
| `shadow-md` | `--elevation-2` | Floating controls and sticky toolbars    |
| `shadow-lg` | `--elevation-3` | Popovers and lifted interactive surfaces |
| `shadow-xl` | `--elevation-4` | Modal sheets and foreground overlays     |

Use whitespace before a hairline or elevation. Do not add an off-scale shadow or use shadow as a
substitute for a visible control boundary. The four steps are the only scale; each theme paints its
own values for them (§2.6), so a hard ink offset (Hanko Pop, Gekiga) or a tinted glow (Shōjo Bloom,
Neon Yatai) is a scale value, never a one-off shadow.

### 2.5. Blur budget and fallbacks

- Blur the chrome, never a scroller or a large scrolling content surface. Never nest tiers that blur
  imagery; a `thin` tint over a known flat composite is the exception.
- Plan for at most two blur layers in the normal shell and one in steady reader chrome. Cap every
  view at four, counting temporary overlays and the modal scrim.
- `GlassSurface` and root preferences own fallback resolution. No blur support, the low-end profile
  (`data-glass="cheap"`), OS reduced transparency or the in-app setting (`data-transparency="solid"`)
  must preserve hierarchy and legibility without blur. Thin and regular resolve to `--surface`,
  thick to `--surface-raised`; the solid mode must remove backdrop-dependent tint and decoration.
  The current stage fallback in CSS is black at .88 alpha without blur, not fully opaque. Preserve
  contrast with chrome plates now; the restyle must verify the spec's solid fallback over bright pages.
- Animate opacity or transform on the whole layer, not its blur, fill alpha or shadow. No blanket
  `will-change`.

### 2.6. Themes: geometry, material and texture

A built-in theme is a `ThemeDefinition` (`apps/web/app/features/theme/presets.ts`) with light and
dark colour seeds and pins, one **geometry** (radius scale, edge width, texture id) and a
**material** per appearance (surfaces, primary tint, edge colour, glass tint and tier alphas, the
four elevation steps). The theme layer paints them on the root; `globals.css` holds the default
theme's values for the first paint. A custom or restored theme without geometry or material
inherits its `basedOn` built-in's, else the legacy shape below, so its look does not change.

| Theme (`id`)                                   | box / control / btn / badge / glass               | Edge  | Texture    | Glass (thin / regular / thick)         | Elevation        |
| ---------------------------------------------- | ------------------------------------------------- | ----- | ---------- | -------------------------------------- | ---------------- |
| Hanko Pop (`hanko-pop`, default)               | 1.25rem / 0.875rem / 0.875rem / 9999px / 1.5rem   | 2px   | `burst`    | opaque                                 | hard ink offset  |
| Sumi & Tone (`sumi-tone`)                      | 0.375rem / 0.25rem / 0.25rem / 0.1875rem / 0.5rem | 1.5px | `tone`     | opaque                                 | soft             |
| Sumi Glass (`sumi-glass`)                      | 1.5rem / 0.875rem / 9999px / 9999px / 1.75rem     | 1px   | `tone`     | .72 / .86 / .92                        | soft             |
| Gekiga (`gekiga`)                              | 1.125rem / 0.75rem / 9999px / 9999px / 1.375rem   | 2px   | `hatch`    | opaque                                 | hard ink offset  |
| Shōjo Bloom (`shojo-bloom`)                    | 1.125rem / 0.75rem / 9999px / 9999px / 1.375rem   | 1.5px | `sparkle`  | .72 / .86 / .92                        | rose-tinted soft |
| Neon Yatai (`neon-yatai`)                      | 1.125rem / 0.75rem / 9999px / 9999px / 1.375rem   | 1.5px | `scanline` | .72 / .86 / .92                        | magenta glow     |
| Mecha Draft (`mecha-draft`)                    | 1.125rem / 0.75rem / 9999px / 9999px / 1.375rem   | 1.5px | `grid`     | .72 / .86 / .92                        | flat rule        |
| Legacy presets, stored themes without geometry | 1.125rem / 0.75rem / 9999px / 9999px / 1.5rem     | 1px   | `none`     | .55 / .68 / .82 (dark .55 / .66 / .78) | soft             |

A test pins this table to the shipped presets. Rules every theme keeps:

- **Contrast.** Every theme, light and dark, clears §3.5 on its own tokens: 4.5:1 for text pairs
  (including status text on its regular glass, and primary and secondary ink on its glass over
  black and white imagery) and 3:1 for `--ring` and `--edge`. `theme-contrast.test.ts` enforces it.
- **Pale accents** (pink, magenta, amber, coral) are fills with dark ink, never text on paper; the
  `--edge` carries the boundary where the fill alone is under 3:1.
- **Glass.** A frosted theme holds at least .86 on the regular tier; a flat theme paints its tiers
  opaque. Solid fallbacks (§2.5) still resolve to `--surface` / `--surface-raised`.
- **Edge.** `--edge` / `--edge-width` (the `edge` utility, `border-edge`) mark control boundaries;
  `--border` stays the quiet hairline.
- **Texture.** `data-texture` on the root selects one stylesheet pattern that fills the `hero`,
  `canvas` and `cover` slots (`texture-hero`, `texture-canvas`, `texture-cover`) from the theme's
  ink. Textures are decorative, never under text, never on the reader stage, and drop out under
  `prefers-contrast: more` and forced colours. Themes carry an id, never an image or gradient.
- **Reader stage.** Themes never paint `--glass-stage`, `--stage-*` or the stage depth ladder, and
  every manga theme keeps the calm `--reader-background` (`#faf8f5` / `#0c0b0a`).

## 3. Semantic colour and contrast

| Role                           | Tokens                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| Canvas / primary text          | `--background`, `--foreground`                                                      |
| Content / raised overlays      | `--surface` / `--card`, `--surface-raised` / `--popover`, with their foregrounds    |
| Quiet fills / supporting text  | `--muted`, `--secondary`, `--muted-foreground`                                      |
| Main action / on-action / tint | `--primary`, `--primary-foreground`, `--primary-soft`                               |
| Subtle hover / selection       | `--accent`, `--accent-foreground`                                                   |
| Solid lines / focus            | `--border`, `--input`, `--ring`                                                     |
| Status                         | `--success`, `--warning`, `--destructive` and the corresponding `-glass` text roles |
| Glass ink and edges            | `--foreground`, `--glass-muted-foreground`, `--glass-edge`, `--glass-plate`         |
| Shell and stage                | `--sidebar-*`, `--wash-a` through `--wash-d`, `--reader-background`, `--stage-*`    |

Hanko Pop prints in two inks. Stamp red marks what to press and what is chosen; sunflower
(`#ffd23f`, an ochre `#4a3a10` in dark) fills the navigation rail in light and, paler, secondary
buttons and quiet tracks, always under dark ink and never as text. Its page is a neutral paper (`#f7f4ed`), so a
white card stands out without an outline.

The default theme's `--primary` is stamp red `#c8261b` with `#fffaf0` ink in light and `#ff5a47`
with `#141110` ink in dark; Minimal's coral is `#ff5a3c` / `#ff7a5c` with `#1a0d09`. Every theme's
primary pair clears 4.5:1 for normal text. `--primary-soft` is the theme's primary at `.12`–`.2`
opacity. Do not use coral as standalone text or
as a substitute for `--ring`. Do not make every subtle `--accent` hover fill coral or confuse
the brand with destructive state. Themes may change colours and the geometry and material tokens of
§2.6, not motion safety or control semantics. Use the stylesheet's `:root` / `.light` and `.dark` tokens and expose new roles
through Tailwind's theme mapping, not raw colours, arbitrary values, inline styles or private
feature scales.

### 3.5. Contrast on glass and imagery

- Meet **WCAG 2.2 AA** in both themes: **4.5:1** for normal text, **3:1** for large text (24px regular
  or about 19px bold), and **3:1** for meaningful graphics, control boundaries and focus indicators
  against adjacent colours. Status always includes text or a named icon, not just colour.
- Measure the _composited_ surface over both white and black imagery and over the actual wash.
  Measure intended coral foreground/background pairs, including their active and focus states;
  the concept's swatch does not certify white text on coral.
- Thin glass cannot carry text over imagery. Start with regular glass and a plate for primary ink,
  thick glass and a plate for secondary ink. Use `--glass-muted-foreground` on app glass, not
  `--muted-foreground`. Increase the plate or go solid if contrast is uncertain; never add text shadow.
- Reader controls use `--stage-foreground` and `--stage-muted-foreground`, on stage glass and a plate.
  Keep at least .78 stage alpha for the translucent stage metadata token; focus, labels and icons
  must stay legible even with bright artwork and with blur off.

## 4. Shape, typography and spacing

The radius scale is `rounded-box`, `rounded-control`, `rounded-btn`, `rounded-badge` and
`rounded-glass`; each theme sets its values (§2.6), and the legacy scale is 18px, 12px, pill, pill
and 24px. `rounded-control-sm` is the small control corner (the checkbox): the theme's control
radius capped at 6px, so a 20px box never reads as a radio. Apply shape changes at the shared token or variant level, not by overriding radius at
individual call sites.

Body, UI text, labels, controls and the reader stage use **Inter** in every theme; JetBrains Mono
is for diagnostics and the Mecha Draft display face. The shared stylesheet bundles the Latin
variable faces with system fallbacks. Use `tabular-nums` for progress, page/chapter counts and
storage. Use headings with semantic levels and the shared `type-*` utility for their visual role.
Never put a heading inside a `button`: a collapsible section uses the disclosure pattern, a heading
wrapping its toggle (`<h2><button aria-expanded>…</button></h2>`), so heading navigation still works.

### 4.1 Display typography per theme (owner-approved redesign)

Each theme gets its own self-hosted display face for the wordmark (`type-wordmark`), page/section
and dialog headings (`type-display-xl`, `type-display-lg`, `type-title`, `type-heading`) and theme
names. No external/CDN font URL is ever used (desktop CSP is `font-src 'self'`; offline-first).
Only the active theme's fontsource CSS is lazily imported (`loadDisplayFont`, module-cached,
`font-display: swap`, CJK `unicode-range` chunks), and the loader also requests the face
(`document.fonts.load`, 2.5s cap) so the fetch starts with the CSS rather than at first use. The
saved theme's loader starts when the theme provider module evaluates, not after hydration, and
`public/theme-boot.js` preloads that theme's latin file from the head (a JSON map the root head
embeds: local hashed assets, the same in the web and Electron shells, no external URL). The base
stylesheet also declares each display face's latin `@font-face`, so the preloaded file can back the
first paint instead of waiting for the lazy CSS chunk; the browser still fetches a family only when
the active theme uses it. The same manifest supplies the family, weight, tracking and scale
synchronously, before hydration, and `theme-boot.js` applies the saved theme's edge width from the
paint snapshot alongside the canvas, so bordered controls, cards and badges keep their first-frame
size through hydration. The stacked landing also reserves headline space so a late face does not
push the action card down. A face that swaps in under painted text
re-wraps and moves it, and loading-shell asserts zero layout shift across the tour; the shell's
rule is therefore "ready before paint", not a metric-matched fallback (a `size-adjust` face cannot
match per-glyph widths, and measured zero shift under 4x CPU throttle made it unnecessary). The
fallback stack renders only while a face is genuinely missing. The theme layer paints `--font-display`, `--font-display-weight`,
`--font-display-tracking`, `--font-wordmark-tracking`, `--font-wordmark-case`,
`--font-display-scale` and `--font-eyebrow` on the root; classic/custom themes use Inter. 11px
eyebrows (`type-eyebrow`) use Inter in Gekiga and Neon Yatai and JetBrains Mono in Mecha Draft.
Only Neon Yatai dark mode adds a soft primary glow (`h1` / wordmark, root `data-display-glow="on"`).

| Theme       | Package (self-hosted)                            | Weights      | Display fallback stack                                       |
| ----------- | ------------------------------------------------ | ------------ | ------------------------------------------------------------ |
| Hanko Pop   | `@fontsource/dela-gothic-one`                    | 400          | `"Arial Black", Inter, system-ui, sans-serif`                |
| Sumi & Tone | `@fontsource/shippori-mincho`                    | 600, 800     | `"Hiragino Mincho ProN", "Yu Mincho", Georgia, serif`        |
| Sumi Glass  | `@fontsource-variable/cormorant-garamond`        | wght 500–700 | `"Iowan Old Style", Georgia, serif`                          |
| Gekiga      | `@fontsource/anton`                              | 400          | `Impact, "Arial Narrow Bold", sans-serif`                    |
| Shōjo Bloom | `@fontsource/zen-maru-gothic`                    | 500, 700     | `"Hiragino Maru Gothic ProN", ui-rounded, Inter, sans-serif` |
| Neon Yatai  | `@fontsource/chakra-petch`                       | 600, 700     | `Bahnschrift, "DIN Condensed", "Arial Narrow", sans-serif`   |
| Mecha Draft | `@fontsource-variable/jetbrains-mono` (existing) | wght 600–800 | `ui-monospace, SFMono-Regular, Menlo, monospace`             |

Display faces apply only at heading sizes (18px and up) and names; running text and controls stay
Inter. Keep fallback stacks (size-adjust faces only if measured CLS requires them; not fitted yet).

| Role                      | Shipped utility / size                                                               |
| ------------------------- | ------------------------------------------------------------------------------------ |
| Display heroes            | `type-display-xl` 34–48px, `type-display-lg` 28–36px                                 |
| Titles / section headings | `type-title` 24px, `type-heading` 18px                                               |
| Reading and UI body       | `type-body-lg` 16px, `type-body` or component `text-sm` 14px                         |
| Labels                    | `type-label` 14px, medium, 1.25 line height so descenders are not cut                |
| Supporting text           | `type-meta` 12px; `type-micro` 11px for compact hints, not essential text on imagery |
| Wordmark                  | `type-wordmark` display face + theme case/tracking                                   |
| Eyebrows                  | `type-eyebrow` 11px bold uppercase (Inter; JetBrains Mono in Mecha Draft)            |
| Code and diagnostics      | `type-code` 13px, mono                                                               |

The root inherits browser font size; body line-height is 1.55. Keep glass text at least 12px for
supporting copy and never lighter than regular weight. Avoid microscopic labels as a density fix.

- Page padding: `px-4 py-4` on phones (below 600px, §6), `px-6 py-6` from 600px through
  the tablet class (to 1099px), `px-8 py-8` from the desktop class (1100px) — paddings follow
  the §6 screen classes, not Tailwind's `lg:` breakpoint; shared card interiors use `p-6`. Use `gap-4` or `gap-6`
  for stacks, `gap-1.5` or `gap-2` between a heading and its description.
- Use flex/grid `gap-*`, not `space-x-*` or `space-y-*`. Set `self-start` when an inline control
  should not stretch. Use `size-*` when width and height are equal.
- Let long titles wrap. A heading and its actions stack when their container narrows, not only at a
  viewport breakpoint. The actions themselves keep their own width and wrap; they never stretch
  into a stack of full-width buttons in a `PageHeader`.

## 5. Motion ownership

Use CSS and `tailwind-animations` for single-control micro-animation. The package is the unscoped
MIT Tailwind v4 release, not the deprecated `@midudev/tailwind-animations`. The existing
`tw-animate-css` import stays for shadcn's `animate-in` / `animate-out` presence classes; do not use
both libraries for the same state. `tailwind-animations` redefines Tailwind's `pulse` identically, so
the shared skeleton animation is unchanged. Use GSAP through `@app/design-system/motion` for
coordinated sequences, route continuity and reader-safe imperative motion. CSS and GSAP must not
drive the same property on the same element.

| Engine                                                                  | Owns                                                                                                                                                                                                             | Rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CSS / Tailwind, with UI SDK `data-starting-style` / `data-ending-style` | Every single-element state change (press, toggle, indicator, success check) and every popup presence: Dialog, Sheet, Select, Menu, Popover, Tooltip                                                              | One element, at most two named properties (never `transition-all`), no sequencing beyond `delay`; durations and easings come from the tokens' CSS twins.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GSAP, only through `@app/design-system/motion`                          | Coordinated and measured motion: bounded list/grid reflow (Flip), result-set reveal, route enter/exit, the palette, ActionBar _(additive, not yet shipped)_ choreography, phone drawer drag, the reader-safe set | Features call the module's helpers and hooks, never `gsap`. Plugins are registered once; the additions are Flip and CustomEase, with Draggable and InertiaPlugin loaded lazily _(additive, not yet shipped)_.                                                                                                                                                                                                                                                                                                                                                                                             |
| View Transitions, with WAAPI on their pseudo-elements                   | One thing: the cover that travels between a card, its title page and the reader, both ways (`withCoverTravel` in `@app/design-system/motion`, run by the router)                                                 | Only the outgoing cover is lifted, never the page or a control: whatever takes part in a view transition hears no press until it ends. The new page is live from its first frame. 360ms `inkOut`, carrying the cover's own image, and the title page's larger one as soon as it is there, always cropped as the page crops it. It follows its target until it lands; the real cover shows from two thirds on, when the two lie on each other. Back to a scrolled list, it waits up to 200ms for its card. No API, reduced motion, or a cover the new page does not show on screen: the page just changes. |
| CSS `spring()`                                                          | Nothing                                                                                                                                                                                                          | Springs are expressed as cubic-bezier twins and CustomEase curves.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Each animated property on an element has one owner: CSS, GSAP or the UI SDK presence lifecycle.

Reuse the shipped [durations](packages/design-system/src/motion/tokens/duration.ts):
instant 0ms, micro 90ms, quick 140ms, standard 220ms, expressive 360ms and cinematic 520ms, plus
`press` 60ms for press-in _(additive, not yet shipped)_. Micro covers press release and toggles, except the switch, which slides over standard;
quick covers hover, tooltip and menu entry, route settle and number swaps; standard covers dialog,
sheet and popover entry, indicators, reflow and step changes; expressive covers the cover
travel and a drawer settling after a throw; cinematic is for once-per-lifetime moments only. Exits
run about 0.65× their entry (a standard 220ms entry exits in 140ms). Use shared
[easings](packages/design-system/src/motion/tokens/easing.ts): `standardOut` for exits,
`standardInOut` for state changes, and `emphasizedOut` (`expo.out`) for settling. Make feedback
quick and gently damped; do not bounce touch targets away from a pointer or animate focus.

The easing tokens below are additive, not yet shipped; each has a CSS twin so CSS and GSAP feel
identical. Once they ship, exits use `decisive` instead of `standardOut`.

| Token        | GSAP                                                      | CSS twin                           | Use                                         |
| ------------ | --------------------------------------------------------- | ---------------------------------- | ------------------------------------------- |
| `settle`     | `expo.out` (= `emphasizedOut`)                            | `cubic-bezier(0.16, 1, 0.3, 1)`    | Arrivals, sheet entry                       |
| `inkOut`     | `power3.out`                                              | `cubic-bezier(0.22, 1, 0.36, 1)`   | Indicators, hover, route settle             |
| `decisive`   | `power2.in`                                               | `cubic-bezier(0.55, 0, 1, 0.45)`   | Exits                                       |
| `stamp`      | CustomEase `M0,0 C0.3,1.4 0.6,1 1,1` (about 6% overshoot) | `cubic-bezier(0.34, 1.4, 0.64, 1)` | Small tokens only: badge, check, count chip |
| `springSoft` | CustomEase fit of a critically damped spring              | `cubic-bezier(0.2, 0.9, 0.25, 1)`  | Drawer and Quick Look settle                |

- Animate transform and opacity only. Don't animate width, height, position, shadow, filters, blur,
  background or other layout properties; swap shadow steps instantly. The named exceptions are
  `stroke-dashoffset` on icons of 24px or less and shared primitives that must reflow (such as
  `ExpandableText`), which own their own measured transition. Determinate progress steps without a
  width transition.
- **Overshoot:** surfaces wider than 120px, buttons and cards never overshoot; badges, checks and
  count chips may overshoot by up to 6%. **Stagger:** 30ms per item, at most 8 animated items (the
  rest arrive with the eighth), 300ms total, and only for a new result set, never on scroll or
  virtual recycling. **Travel:** 1–2px or scale .98 for micro feedback, 8px or scale .96–.98 for
  presence and routes, nothing beyond 24px except the cover travel and drawers.
- **Budget:** at most 12 elements animate at once, with one focal motion plus one companion (such
  as a scrim) per viewport, and no more than 4ms of motion work per frame on the low-end profile.
  Flip batches every read before any write; no layout reads or React/Zustand writes per frame.
- Every tween is interruptible: a second input wins. Navigation, focus moves and input never wait
  for motion, and exits overlap the next view. A dialog panel may rise 8px and scale from .97; an
  alertdialog uses opacity only.
- Scope `useGSAP()` or `gsap.context()` and use `contextSafe()` or a shared helper for event-created
  tweens. Register plugins once, clean up on unmount and never run GSAP during SSR.
- Reduced motion wins if either the OS or the in-app preference requests it. Every motion has a
  reduced equivalent: render the end state immediately (a sheet still opens, focus is immediate);
  no travel, stagger, overshoot, parallax, scrub, drag inertia or looping decoration. Reduced
  transparency is independently respected; the in-app setting covers browsers without the media
  query. Full in-app settings cannot override OS reduction. Do not flash more than three times per second.
- **Small touches**, each answering something the person did, never playing on arrival. A heart is
  squeezed by the tap and fills from its middle (`HeartMark` with `togglePop`). A button whose words
  change with the tap raises the new ones (`labelArrive`). A number that changes in place rolls only
  the digits that differ (`RollingText`). A slider's thumb stays under the finger between two steps and
  settles on its step when let go (`sliderFollow`, inside `Slider`); its value moves by steps all along.
  A switch's thumb passes its end by a pixel and comes back (`ease-stamp`).
- **Transition craft (60–120fps):**
  - Never animate layout geometry (`width`, `height`, `top`, `left`, `right`, `bottom`, `margin`,
    `padding`) in CSS transitions; `lint/css-conventions.mjs` rejects layout-property transitions
    outside the documented `width-transition` and `expandable-box` primitives.
  - Morph shared indicators (line tabs, nav pills) smoothly across both position and width using
    GPU-composited `transform` (`translate3d` + `scaleX`) rather than snapping width abruptly.
  - Incoming tab panels, route outlets, and internal mobile sheet pages settle softly from near-full
    opacity (`>= 0.85`) with subtle GPU travel (`4–12px`) over `quick`–`standard` (`140–220ms`),
    while outgoing panels leave layout immediately so scroll position never collapses or blocks input.
  - Never poll `getBoundingClientRect()` or `getComputedStyle()` inside a per-frame
    `requestAnimationFrame` loop; measure once before writes or observe via `ResizeObserver` and
    passive scroll listeners.
  - On phones (`< 600px`), detail overlays and multi-step modals present as iOS-style bottom sheets
    (`side="auto"` / `presentation="auto"`) with interactive swipe-down dismissal and internal
    push/pop navigation where stacked, never as full-screen side drawers sliding from the right.
- The reader stage never moves except through its page-layer turn; reader chrome follows §7.6.

## 6. Access, layout and platform

- Keep keyboard focus visible immediately, with a 2px `--ring` and 2px offset or an equivalent
  contrast-checked fill where the composite widget calls for one. Don't obscure focus with sticky
  headers, bottom bars or overlays. Keep keyboard and assistive-tech order aligned with visual order.
- Aim for 44×44 CSS px touch targets on primary controls, with 8px between neighbours; use at least
  24×24 CSS px. Label icon-only buttons, expose form labels and errors, and keep menus and the
  command palette keyboard-operable. Gestures are a shortcut, never the only path.
- Use `PageContainer` and `PageHeader` outside the reader. On desktop put actions near the title; on
  phones keep frequent actions in thumb reach. Virtualized grids keep skeleton and final geometry
  aligned.
- **A page uses the whole window until its content is 2400px wide** (owner's choice, #840), so a 2560px
  window is full. Past that the content stays at that size, centred beside the sidebar: a very large
  screen must stay easy to cross. The cap is one token, `--container-page`, and `page-frame` (inside
  `PageContainer`) applies it; no page adds its own. Art and backgrounds run on
  to the edges with `page-bleed`, never with a negative margin of their own. The reader's page is not
  capped; its bars' controls are (`max-w-page`). What needs a short line limits that line
  (`max-w-prose`), never the page. More room means more columns, more items in a row and slightly larger
  sizes, never a stretched phone:
  - **A page is only as wide as the columns it has** (owner's choice, #840). Rows never stretch to fill a
    window. `PageContainer variant="read"` takes `columns`, the number the page has at its widest: `1` (the
    default) keeps the compact 704px of a page with a few rows, one card or an empty list (Advanced, an
    empty Updates, Activity, Smart shelves, a failed page); `2` stops at 800px a column (Backup, Migration,
    Theme, the theme editor, app and reader settings); `3` uses the whole page (Storage, Diagnostics, Updates
    with chapters in it). The page keeps the start edge of every other page and the far side stays blank. A
    loading frame gives the same number as its page. A list or a message inside a wide page stops at
    `max-w-compact` (a title's sources, `EmptyNote`).
  - Cards of settings, tools and status go in `PageColumns` with one `PageColumn` per group: one
    column until 896px of room, two from there, three from 1536px when there are three groups. The
    groups are fixed, so folding a card moves no other one, and the reading order is the phone's.
  - Rows of cards (updates, failures, the library's list) are a grid that adds columns.
  - A short column beside a long one stays in view while the long one scrolls (`column-sticky`).
  - Sizes that grow are `clamp()`s on the page's own room whose lower end is the phone's size
    (`row-cover`, `rail-cover-*`, `continue-cover`, `type-shelf`, `type-news`, `genre-tile`), so a phone and
    a tablet look the same as before.
  - An empty, failed or status page fills its left half with its art and its right half with its words and
    actions; both grow with the window. An empty list inside a one-column page keeps its art above its words.
  - Setup is two columns wide (1624px) and centred: the heading on the left and the controls, up to 800px,
    on the right (`setup-step`).
- **Screen classes:** phone below 600px, tablet from 600px to 1099px, desktop from 1100px.
  Landscape phones 600px or wider use the tablet class. Grid column counts read container width,
  not the screen class.
- **Phones:** touch-first bottom navigation below 600px, respecting safe-area insets. Use a sheet
  or full-screen flow for dense controls, never hover-only actions.
- **Phone search bar:** the query field is a 48px pill across the whole content width with its own
  clear button, and Filters and Save search sit on a row below it. That row is always there (Save
  search is disabled until there is a query) and the page title keeps room for the result count
  (`PageHeader countReserve`), so nothing moves while typing or when results arrive. At large text
  the actions wrap to further rows and their labels wrap rather than clip. From 600px the field,
  Filters and Save search share one row. At every width the bar stays pinned on a solid strip of the canvas
  (`canvas-strip`, §2.3) that reaches past the content, never in a glass box: a field with its own edge
  inside one reads as three outlines. The controls below keep its height as scroll margin so focus never stops under it, and
  the phone title has no description line.
- **Tablets:** an 84px compact rail (icon over a `type-micro` label) and no bottom bar. Its expand
  control opens the full navigation as an overlay sheet that never pushes content. Split views
  (such as Settings, Extensions or a two-column detail) start at an 840px container width.
- **Navigation — Ink Spine (all classes):** the rail paints the theme canvas texture; the active
  item is a raised paper tab with the theme edge and elevation, a primary icon seal and a 5px
  primary spine on the window edge (on phones the active item uses the primary pill/seal). Primary
  destinations are Discover, Library, Search and History (the phone bottom bar tabs, plus More; the
  Browse group on tablet/desktop); Manage holds Store and Settings on tablet/desktop, while on
  phones Store opens from the More sheet alongside Settings and secondary tools. The
  expanded desktop sidebar carries the logo and wordmark (§7.7), a `Jump to…` command field (Ctrl/⌘K), small
  caps section labels with a hairline rule (`sidebar-foreground` at 25%: the border token is lost on most
  light rails), a theme row with name-over-mode taking the 7-theme
  menu plus appearance control, a Collapse control with the Ctrl/⌘\\ hint, and the local-library
  line. The sidebar and the rail are always as tall as the window: a page never stretches them, and
  in a short window only their destinations scroll. Collapsed and tablet rails keep the logo, seal and icon treatment with tooltips; the phone More
  sheet repeats the theme row, which turns the sheet to its Theme page (§7.4). Library counts show
  only the existing local unseen count above 0;
  source-attention dots appear only from a cheap existing local signal. Today none exists in the
  shell: a source's health lives in the installed-extensions table, and reading it would add a
  query to every mounted nav, so the Extensions item carries no dot. Add one only when an
  already-mounted selector exposes unhealthy sources, never with a new query or subscription.
- **Desktop:** use a persistent or collapsible rail, visible shortcut hints and a native-feeling
  command palette. Prefer hover under `(hover: hover) and (pointer: fine)` and pair it with visible
  focus and pressed feedback. Keep the rail toggle and shortcuts usable without hover. Shortcut
  hints use `Kbd` (platform-aware ⌘/Ctrl). From 1280px, Library,
  Search and expanded Discover may dock Quick Look as a 360px non-modal right pane; below that it
  opens as a sheet _(additive, not yet shipped)_. Click and Enter still open the full detail route.
- **Electron:** preserve platform window controls and their hit regions (native traffic lights on
  macOS; platform-appropriate minimize, maximize and close elsewhere). Keep draggable title-bar
  space clear of interactive controls. Use platform file dialogs and identify links leaving the app.

## 7. Components and screen patterns

Compose the checked-in `@app/design-system` primitives. Features own product logic and layout, not
replacement styles for the same control. Use variants and slots, static classes, `cn()` for
composition and `cva` for shared variants. Don't override a primitive's fill, typography, radius
or padding with `className`. Document any real exception under the [UI pattern rules](AGENTS.md#ui-pattern-rules).
Do not add a one-off inline style, raw colour, arbitrary value or lint-baseline entry.
UI SDK is the core behavior engine inside `@app/design-system` ([ADR 0004](docs/overhaul/adr/0004-ui-sdk-core.md));
its props and classes must not become a feature-level styling API — features compose design-system
components and variants, never `@ui-sdk/*` parts or `data-*` state selectors directly.

### 7.3. Cards and lists

- Cards are content, not layout. Compose `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`
  and `CardFooter` as needed; never nest `Card` or `SettingsSection`. Separate sections with a
  heading and space. A preview frame is flat and borderless and contains at most one sample card.
- **Settings are a quiet list of names and answers.** A `SettingsSection` is a heading over its rows
  on the page itself on a phone: no fill, border or shadow, and 32px between groups. From the tablet
  class up each group stands on a soft surface without an outline (`surface-wide`), a hairline parts two
  rows (`row-rules`), and the groups fill two columns where they fit (`PageColumns snug`), so a wide page
  is neither blank nor boxed in. A row is 52px:
  the name at inline-start and the answer at inline-end (a switch, or the value and a chevron from
  `SelectTrigger variant="quiet"`). The name must say what the setting is, so its description is for
  screen readers only (`hideDescription`); obscure reader options under Advanced keep it in sight. A
  line shows under a row only as a `note`: what the choice in force costs ("Screens change at once,
  without movement."). A switch reads as what you get: Motion and Transparency are on by default.
  The hub shows an answer only where there is one (theme, language, reading mode, storage), and
  beside an open page it is a sidebar: names alone in 40px rows (44px for a finger) without
  chevrons, held in view, with one line between it and the page. A row that does nothing on this
  device is left out (Updates shows only in the desktop app).
- **A list of choices suits the device.** `Select` opens a small popup on a pointer device and a
  bottom sheet with 52px rows on a small touch screen, dragged down or tapped away to close. The chosen
  row has its check at inline-end, here and in every menu and combobox. The same holds for every
  popup the design system ships (Select, Combobox, Menu, Popover, `md`+ Dialog): the sheet is the
  default, not a prop a caller can forget, and `phone-popups.test.tsx` fails for one without it.
  A combobox's typing field moves into the sheet. Do not build a second sheet for one.
- One resting outline per grouping; don't stack a border and ring. Use `DividedList` or plain
  `ListRow` inside settings, and plain/muted rows rather than outlined rows inside cards. Stateful
  warning rows are distinct. Use the row's tones and paddings instead of restyling it.
- Library uses the cover grid for browsing and list/compact modes for management; keep search
  discoverable and bulk mode distinct. Give covers priority; keep titles, source, unread count and
  progress legible. Identify multi-source and content warnings without relying on colour or hover.
- **Library opens on what to read, with one layout at every width.** The title's line ends in Search
  and Filters (`titleActions`, 44px, never wrapping); the filter sheet also holds order, layout, Save
  view, Select titles, Updates and Activity. Checking for updates takes no row of its own. A phone
  pulls the page down (`createPullToRefresh`: touch only, transforms only), and the page rests below
  the progress while the check runs. From the tablet class up it is an icon before Search, which turns
  and opens the progress while a check runs, and carries a dot when the last one had problems. A toast
  says how a check ended. The filter sheet says when titles were last checked, leads to any problems
  and, on a phone, has a button for the check, so the gesture is never the only way. Then, in order:
  one card to continue, New chapters rows, and All saved. New chapters shows three rows; from 920px of
  page it stands beside the card (7 parts to 5) and from 1400px it shows six in two columns. Alone,
  either shelf takes the whole width. An empty shelf does not render
  and the title in progress is never repeated in New chapters. With nothing in progress the card
  starts an unread title and has no heading. A library of one title is that card alone, with titles to
  try below. Shelves, saved views and the last report are read before the first rows paint, so
  nothing lands late above a cover. Holding or right-clicking a title
  opens its actions, with Select titles on a saved cover. The first card and the New chapters rows
  show a menu button only with keyboard focus, never on hover.
- **A cover card is a poster.** The 2:3 cover is the whole card (`rounded-box`, no frame, nothing
  under it), and everything it says sits inside: unread at top start, and the offline and content
  rating badges, a two-line title, a line for the shop and the reader's own status, a line for
  whether it is finished and its numbers, and progress on `poster-fade`. No word is cut to fit a
  neighbour. That ink is fixed, not themed, so white text clears 4.5:1 over any art. Text is
  absolute, so late data never changes the box, and a virtualized row is exactly `width × 1.5` (`getCoverGridRowHeight`).
  Covers sit 8px apart on phones and 16px from the tablet class. All saved is a denser wall
  (`cover-grid-wall`: 3 columns on phones, then 120px covers 12px apart, at most 8, then 10 from
  1400px of page and 14 from 2000px). A wall poster
  keeps the unread count, offline mark, heart, title and content rating; its source, reading status
  and progress are left out. On a cover this small the offline and rating badges are their glyph alone
  (`size="glyph"`), the words still spoken, and the fade is never shorter than its text. List and compact stay framed rows.
- **A source's own numbers sit in the last of those lines** (`PosterNumbers`): the readers' score
  as a star with one decimal, 0 to 10, then the chapter count. A missing number leaves nothing behind. When a
  source sends scores after its lists, the line is held open from the start and the numbers come last
  in it, so a late one moves nothing. Discover leaves the source's name off; its tab says it.
- **Whether a title is finished is a shape and a word** (`TitleStatus`): Ongoing, Completed, Hiatus
  or Cancelled, each with its own shape so colour never carries it alone, and nothing when the shop
  does not say. On a poster it stands before the score and replaces the chapter count. Search has
  the first three as chips above the results of every query, and a chosen one keeps only titles
  known to have it. A library card shows the reader's own status instead.
- **The heart means "in my library", everywhere.** It is a 30px solid disc (`poster-disc`, or
  `primary` when saved; never blurred) in a 44px target at the poster's top right, and it never opens
  the title. It changes in the frame of the tap, offers Undo for 8 seconds, and turns back with a
  reason if the save fails. Undo or a second tap after a removal restores the whole entry. Holding
  it peeks and never toggles. _Favorite_ is a star. A list or compact row stacks the same heart
  above its menu button in a column the title never enters; with no art behind it, it has no disc and
  wears `progress-fill`, which clears 3:1 on `card` in every theme.
- **History is a plain list a finger works.** Rows have no frame, fill or gap of their own;
  chapters of one title read one after another share a row ("Chapters 140–142"). A tap goes on
  reading. On touch, `createSwipeRows` moves the row 1:1: left uncovers a 92px _Delete_ that stays
  after a short swipe and runs past 45% of the row or on a flick, right past 76px opens the title
  page, and the uncovered icon grows once letting go would act. Deleting never asks; it offers Undo
  for 8 seconds, and the list closes the gap. A hold, right-click, Shift+F10 or the menu key lists
  every action, the Delete key deletes, and a hovering pointer gets both actions in the row. The
  content stands on the page's edge like the headings; from the tablet class the hover fill and the
  focus ring reach 12px past it on both sides with control corners, and focus rings the whole row.
  From that class up hairlines part the rows (`row-rules`), and each day and the week stand on a `surface-wide`: a soft fill, no outline. A hold ends the
  swipe, and a swipe that turned back never deletes. The
  title's line holds Incognito (filled while on), search and "…"; from the desktop class the last
  seven days stand beside the list as bars. Reduced motion snaps every settle.
- **Hold a cover to peek.** `createLongPress` (420ms; 10px of travel or any scroll cancels it) opens
  the card's actions as a sheet with the art large, its synopsis when one is saved and four quick
  actions above the rest. Right-click, the menu key and Shift+F10 open the same actions. A fine
  pointer also sees the menu button on hover or focus; on touch the art stays clear, and the button
  remains for screen readers and appears with keyboard focus.

### 7.3.1. Store shops

A shop in the store is drawn as a shop front (`Shop`, `apps/web/app/features/store/components/shop`), as
inline SVG from the source's own data. Never use hosted artwork, logos or HTML from the catalogue.
User-facing UI copy across the app (navigation, Onboarding, Discover, Search, Library, Manga Detail,
Migration, Settings, Store, empty states and toasts) refers to the catalog place as the **Store** and
individual installed or cataloged sources as **Shop / Shops** — never technical terms like "provider"
or inconsistent "source". Technical terms (`providerId`, `recipe`, `manifest`) stay limited to
Developer mode, Diagnostics and internal code identifiers.

- **Colour exception.** The building (walls, roof, awning, window, name board, language sign,
  scaffolding, workbench) takes the source's five catalogue colours (sky, glow, light, mid, ink), or a
  set derived from its id. They go only in SVG `fill` and `stroke` attributes, never in a class or
  inline style. Everything the app says uses theme tokens: signs, shutter, parcel, +18 badge, pet and
  the space around the shop. The one other place is `SourceMark`, the 48px
  awning with an initial that stands for the shop in a list row; it follows the same rules.
- **Contrast.** `inkOn` picks the source's ink, its light, black or white, whichever first reads at
  4.5:1 on the name board and language sign. Signs are `card` with `card-foreground`. An `edge` outline
  keeps a dark shop visible on a dark page.
- **State is never colour alone.** Lights on and the theme pet at the door mean it works here. A parcel
  with a version is an update, and a "!" seal means it asks for something new. A shutter carries "Not
  responding" with its date, or "Paused" with the reason. A door sign says why it cannot be used.
  Drafts wear scaffolding, the reader's own recipe a workbench, adult sources a curtain with +18.
- **One button, one name.** The button's name says the source, type, languages and state; the drawing
  is `aria-hidden`. A pause reason is cut on the sign but whole in the name, so the view around the
  shop must also show it.
- **Fixed box.** Every state and `ShopPlaceholder` share one 350:440 view box and fill the width they
  are given. Give a shop at least 240px, where its smallest text is about 10px; the dock and the
  details repeat it at normal sizes. Signs shrink, wrap and then cut; they never grow the box.
- **Still.** The pet at the door does not loop, because many shops share the screen. The only motion
  is the `press-poster` scale, which reduced motion removes.
- **List.** The directory (`StoreDirectory`) is the complete equivalent of the street, as plain lines
  with no boxes: a heading "In Spanish" on a line of the theme's edge, then rows of `SourceMark`, name,
  codes · type and at most one badge (`SourceBadges`). A badge that does not fit beside the name goes
  under it; nothing is cut. The row is one link to the details and has no buttons of its own.
- **Badges say one thing each.** "Verified publisher" shows only when MangaVerse vouches for
  the publisher and its signature was checked. "Not responding" wins over an update.
- **Details.** A right `Sheet`, full width under 600px, with the shop on its stage, the badges, three
  content tiles (a "Yes" has the warning outline and its word), and the facts as term and value pairs.
  A source that does not respond offers the way to others in its language.
- **Review.** A `Dialog` that becomes a bottom drawer on a phone: whose shop it is, one line on what a
  source is, then the facts. An update shows only what it adds, marked "+", and "Nothing new" for the
  rest. Its status is spoken; only a problem takes a line. The details and the review are never up together.
- **Whole-page messages** follow the sources that already work, so their arrival moves none of them.

### 7.3.2. Store street

The store opens on a street (`StreetView`, `apps/web/app/features/store/components/street`): sky, two rows
of far roofs, a pavement and the shops, all in theme tokens, from edge to edge of the page
(`PageContainer variant="bleed"`) under a one-line header (`PageHeader inline`).

- **The street gives way, the dock never does.** From 600px the scene has a fixed height. On a phone it
  is the page's `data-page-fill` part: it takes the height the header, the notices, the dock and the
  bottom bar leave, and shops, lamps and roofs scale with it (`cqh`) at one ratio. So every
  button of the dock and the street chips are over the bottom bar without scrolling.

- **The reader moves it.** The street is a native horizontal scroller, never pinned or tied to the page
  scroll. On a phone it stops at one shop in the middle, with its neighbours peeking in; from 600px it
  scrolls freely.
- **The sign walks along.** Each street, or each type of a long one, has a sign with its name and its
  number of shops. It hangs over the first shop, stays at the left edge while its shops pass, and the end
  of its street takes it away as the next sign arrives. So the first shop stands in the middle of a phone
  with its sign in full view. A sign is never wider than what is left of a phone's screen with its first
  or last shop in the middle (`street-place-sign`): it drops the number first, then the language of a
  type. It takes no height, so on a very short street it hangs before the roof and every shop still
  stands on the pavement. It is `position: sticky`: only the browser moves it.
- **One tab stop.** Every shop is a button with its full name, in a list named after its street. Arrows,
  Home and End walk with the focus, Enter opens the details, Space takes a quick look.
- **The dock says and does everything.** Under the street, the shop the reader is at has its name with
  a badge, facts, notice or pitch, main action and Enter. It has no previous and next buttons: a swipe,
  a wheel, the arrow keys, a tab stop and the list already walk. Chips under it go to each street and to
  the list. Each line of the dock has a fixed place, so walking moves nothing.
- **A gesture is only ever a shortcut.** A hold, a right-click or Space opens the quick look
  (`DialogContent surface="none"`): the shop lifted off the street beside its menu, with no panel around
  them. Hiding a source is there alone, never for one the reader has, and comes with an undo and a
  button at the end of the list that brings all of them back.
- **No connection is written on the pavement.** One line under the shops, so it moves nothing when it
  comes or goes and hides no sign and no shop. On a phone the crossed-out Wi-Fi icon stands for "No
  connection" (a screen reader still says it).
- **Only what is near is drawn.** The visible shops and three on each side have their drawing. The others
  keep their button, name and exact box with `ShopPlaceholder still`.
- **Motion.** Only the far roofs (`createParallaxLayer`), the selected shop (`street-shop`) and the roof
  sign (`street-sign`) move, on transform, scale and opacity. Reduced motion has no parallax and arrives
  at once.
- **Details stand beside it.** From 1100px the details are a panel without a scrim over the right side.
  The road and the list end at the panel, so no shop or row is under it; the dock keeps its width, and its
  buttons under the panel are inert, because the panel has the same ones. Walking changes the details, and one
  Back or Escape closes them. Smaller windows have the ordinary sheet. A review always takes the screen
  alone.
- **The list stays one tap away.** A phone shows the street or the list, with a chip and the search
  button to switch; from 600px the list also follows the street. Without a catalogue there is only the list.

### 7.4. Controls, overlays and feedback

- Use `Button` variants: one clear primary action, secondary/ghost for supporting actions,
  destructive with a direct label and confirmation for data loss. The shipped default control is
  40px (`sm` 36px; 44px `lg` for touch). Use `data-icon` for button icons.
- Use associated labels and structured fields; error text names the problem and a recovery step.
  Align inputs and selects on the control scale: text inputs, select and combobox triggers are 40px
  on a fine pointer and at least 44px on a coarse pointer (`pointer-coarse:min-h-11`, the Button
  mechanism). Put `TabsTrigger` in `TabsList`; group options inside their select/menu group. Use
  segmented controls for a small set of peer choices.
- Use dialogs for focused decisions and sheets for contextual settings or filters. Give every
  modal a title, trap focus, restore focus to its trigger, support Escape and don't surprise users
  by dismissing a destructive decision. Use the primitive's overlay and stacking behavior.
- Dialogs take a size, not a per-callsite width _(additive, not yet shipped)_: `sm` 400px for
  confirmations, `md` 512px (the default) for small forms, `lg` 672px and `xl` 896px for longer
  flows. `lg` and `xl` scroll their body with a sticky header and footer; the body owns the scroll,
  never the content panel. `DialogFooter` places Cancel at inline-start and the action at
  inline-end; the base gap sets its spacing. Every non-destructive dialog has a close button at
  top-end (44px on a coarse pointer) and dismisses on Escape or an outside press.
- Below 600px, `md` and larger dialogs present as a bottom drawer _(additive, not yet shipped)_:
  full width, up to 92svh, a drag handle and a sticky footer above the safe inset; drag-down
  dismisses. `sm` dialogs and alertdialogs stay centred. A side
  `Sheet` does the same: `side` defaults to `auto`, a panel at the right that is a bottom sheet below
  600px. Name `side="right"` only for a panel that fills the phone (the shop details). Sheets always have a title and description and an explicitly scrolling body.
- **A sheet for several choices has its own way out.** It stays open after a choice, so a `multiple`
  Combobox shows a Done button beside its search field, in view at every height of the sheet. When a
  sheet closes, the focus goes back to the field that opened it.
- **A sheet never carries a popover.** On phones (below 600px, §6) a menu reached from a bottom sheet
  is a second page of that same sheet: it replaces the sheet's content under a 44px back arrow and
  its own title, pins that row (`layout="fixed"` + `SheetBody`) and scrolls the rest. The in-sheet
  back arrow, Escape and the system or browser Back step to the first page and return focus to the
  row that opened the second; a further Back closes the sheet. Close and an outside press leave
  both pages, and the sheet always reopens on its first page. More → Theme is the reference: the
  light/dark/system control on its own full-width 44px row, then the seven themes (plain names that
  wrap rather than truncate, no Default badge) as two columns of 52px tiles, each a swatch and the
  name in the body face, the current one with a 2px primary outline over `--primary-soft`; then the
  Theme editor row.
- **Bottom sheets are solid**, not glass: `--surface-raised` with no edge, texture or shadow, the
  theme's glass radius at the top, a small decorative handle (left out over a peek's art), a 44px
  title row in `type-heading` with a 44px Close, a 16px inset, and the page dimmed but not blurred
  behind. Plain lists in them use `sheetRowClass`: 52px rows, a 20px icon and body text between
  full-width hairlines; action menus use the same rows. The More, Theme and View rows take the
  set's icons (§7.8), and the mode control's checked option is a plain fill
  (`SegmentedControl soft`). A visible description sits 16px above the content. At most 86svh tall,
  unless the caller sets a lower `max-h-*`. Side sheets and dialogs keep the thick glass.
- From 600px the same menu is a popover beside its trigger. A popover whose content can outgrow a
  short window takes `PopoverContent scrollable`: at most 32rem and never more than the room beside
  its trigger, scrolling inside.
- A destructive confirmation is an `sm` alertdialog with a title, a description and no close
  button. Escape cancels; an outside press and drag do nothing. Focus starts on Cancel and the
  action names verb and object ("Remove 3 titles"). While the action runs, the dialog stays open
  with the action pending and Cancel disabled; success closes it (with Undo in a toast where the
  data allows), failure keeps it open with an inline `Alert` and Retry. The alertdialog primitive
  applies the dismissal and focus defaults (Escape cancels, outside press/drag do nothing, focus
  starts on Cancel) _(additive, not yet shipped)_; pending, success and failure handling is the
  caller's behaviour as described above.
- Use `Alert` for warnings, `Badge` for statuses, `Separator` for dividers and the shared toast host
  for brief feedback. Empty, loading and errors use `StateFrame`: explain the next action, use
  shape-matched `Skeleton`s or progress, and make failures specific and recoverable.
- A toast never covers the main action: while an `ActionBar` is open, toasts rise above it
  (`--toast-lift`).
- Attribute provider results and partial failures and offer provider-level retry without replacing
  the whole page. When every Discover section of the active provider fails, show one page-level
  `ErrorState` (provider, shared cause when the errors match, Retry all) instead of repeated section
  errors. Use progressive disclosure in settings, identify inherited versus per-title
  settings and separate dangerous resets from ordinary controls.

### 7.4.1. Status pages, offline and Discover loading

- **Status pages (Sumi & the Theme Pets):** a status page is `StatusPage` (`@app/design-system`),
  never a hand-built centered column: art slot (the active theme's `ThemePet` at 280/340/380px),
  code eyebrow, one heading (h1; `headingLevel={2}` + `size="compact"` for an empty state inside a
  page that has its own header), the plain-words reason, recovery actions (primary, secondary; full
  width with 44px targets under 600px, a centred row above; from a 1280px window, or 896px of room for
  `compact`, the art fills the left half up to the screen's height, and the right half holds the text,
  whose heading grows from 36 to 88px, and the actions, which share its width up to 512px each), an optional quiet tertiary link and
  optional technical details. The app wraps it as `ThemedStatusPage` (`scene`: `error`, `crash`,
  `notfound`, `empty`, `noresults`, `invite`) so the pet follows the root `data-pet` attribute
  (theme or the Appearance override) and also renders on the root crash page, which has no
  providers.
  - Route error (500): inside the shell, polite live region, no `role="alert"`; the h1 takes focus
    once. Retry reloads the loaders first and then clears the boundary; Back to library.
  - Root crash: chromeless, `role="alert"`, hard reload for Retry and Back to library (the shell and
    providers are gone, so only a fresh document recovers). Details show the error type and path,
    never the thrown text.
  - 404: inside the shell; library search field, Back to library, Go to Discover.
  - Empty library and no results: the calm pet (decorative, no live region) at the same
    280/340/380px art sizes as whole status pages, actions that lead outward; the first-run library
    offers Go to Discover (primary, compass glyph) and Restore a backup.
  - No search results: heading names the typed query ("No matches for “…”"), the reason checks
    spelling or widens to every shop when filtered, a "Did you mean" chip offers a near recent
    search when one exists, Search all shops / Reset filters widens scope and Clear search is
    the quiet second path (shop-scoped and filtered library emptiness keep their reset action).
  - Invite (`/invite`): chromeless (wordmark over a rule, no app shell or navigation) and centred in
    the height left, with the art and the words side by side on a wide window like any status page. A working link wears the content pet alone (`alone` scene, no burst or props),
    with one full-width button (400px at most) and its expiry below. A dead link wears the worried
    `invite` scene and offers one action, Sign in with my email.
  - The pet is never required to understand or act, motion is transform and opacity only, static
    under reduced motion and the in-app Static setting, paused offscreen (`data-paused`, set by an
    `IntersectionObserver` attached through the ref, no effect).
  - **Illustration style and animation (Settings → Theme → Status pages):** the error pages (500,
    crash, 404, expired invite) take one of three styles, `statusStyle`: Sumi & the Theme Pets
    (`theme-pets`, default), **Broken Koma** (`broken-koma`: a manga page with a cracked, missing or
    knocked-loose panel and a close-up eye panel; the layout aligns text to the start and, from
    840px, puts the art left and the copy right) or **Hanko-kun Seal** (`hanko-kun`: a primary seal
    with a face stamped with the code over halftone and a brush stroke; the eyebrow becomes a
    primary badge, the h1 is larger and the theme's hero texture fades in behind the art). Empty
    states (empty library, no results), onboarding Welcome/Ready and the standalone pet **always
    keep the active theme's pet**, and a `compact` page looks the same whatever the style.
    The app reads the choice from the root `data-status-style` and `data-status-animation`
    attributes (written by `applyThemeToRoot`, so the provider-less root crash page honours it).
    Three animation concepts, `statusAnimation`, drive the same role hooks (`il-fig`, `il-eye`,
    `il-balloon`, `il-drop`, `il-panel`, `il-stamp`, `il-lines`) on every style: **Peek & Blink**
    (`peek-blink`, default: the figure bobs, eyes blink, balloon pops, drops drift), **Panel Slide**
    (`panel-slide`: panels slide in one by one, burst lines sweep, balloon and seal pop, eyes blink
    once) and **Stamp Impact** (`stamp-impact`: the seal lands, burst lines flash, the figure
    squashes, balloon pops). The art stays inside its art box (viewBox clip; rays are clipped to
    the box) and the Broken Koma ghost sheet is inset so the bob never leaves it.
- **Offline is never a page.** Local surfaces (Library, Reader with downloaded chapters, Settings,
  Backup) never block or change layout offline. The only global cue is a quiet "Offline" chip
  beside the page title (`PageHeaderAccessoryProvider`, so it shares the title's own flex line) and
  a line in the sidebar footer; a single polite `role="status"` region announces what still works.
  Connectivity is debounced (~3s, so a flapping network shows nothing); a return with queued work
  (queries paused behind the connection) shows "Syncing N…" briefly, then the cue disappears and the
  queued work runs by itself; a return with nothing queued is confirmed once, quietly. Messages
  appear only where a network action fails (Discover: cached content stays, one in-place note,
  Open library), at most one connectivity message on screen. Motion is 140ms opacity + 8px
  translate (`--transition-duration-quick`), instant under reduced motion. A fully saved chapter
  read offline names its state in the reader chrome metadata ("Downloaded · Offline"); a partial
  chapter keeps the missing-pages note. Never add an offline page, takeover or redirect.
- **Transient failures stay quiet.** A rate limit, timeout or server error keeps the slot's exact
  placeholder while the app retries. Only when those retries run out does the placeholder stop
  pulsing and carry one calm note with Retry, pinned at the top of Discover: no countdown,
  no alert, no layout shift. Loaded titles never leave the screen because a refresh failed.
  Discover and Search also keep their last titles on the device: a reload paints them at once and
  refreshes behind them with no pending mark, for up to 24 hours while a source fails. Past that
  the placeholder returns. No label shows their age. A
  cover that replaces its placeholder fades in with `motion-safe:image-arrive`. Failures the user
  must act on (DNS, TLS, a blocked or refused source) keep the error surfaces above.
- **A failed cover becomes a coloured card with the title's initial** (`CoverInitial`), in the exact
  box of the cover: one of five fixed tones (`--cover-tone-1` to `-5`, picked from the title, the
  same in every theme), the letter in the theme's display face at 44% of the cover's width. Where the
  title fades over the art, `cover-initial-rise-*` lifts the letter clear of the fade. It is
  not an error: no icon, no words. When the images work again the cover fades in over the card.
  `@app/cache` checks a failed host with at most three covers, after 2 seconds and then less and
  less often (every 5 minutes at the slowest), on coming back online or to the app, and never before
  the time a rate limit names; the rest follow once one loads. A title that has no cover at all
  keeps the `texture-cover` placeholder, and an image this device cannot show keeps its message.
- **Discover loading is the real grid.** A section skeleton is the browse grid itself
  (`BROWSE_PREVIEW_GRID_CLASSES`, the same tracks as loaded cards: 140px phone / 168px tablet and
  desktop minimum, so 2 columns at 390, 3 at 834 and 6 at 1440; never shrink cards to force a
  fourth column) filled with `MangaCardSkeleton` cards (the poster's own 2:3 box), clamped to exactly two rows so loading and loaded heights match.
  Provider and section titles are real immediately (a still-loading section keeps its real
  heading while its grid shows the loading cards); skeletons are `aria-hidden`; one polite
  "Loading Discover from …" status per page, suppressed while the in-context offline note is the
  page's live region; the pulse is opacity only (1.6s), static under reduced motion. Previews ask
  for two rows at the widest column count (16 titles). Reserve both equal-height rows even
  for a single result. The Spotlight
  draws from Trending, else from the first section that loads with titles; it is absent when none
  does. Before
  provider metadata arrives reserve the seven default sections, then use the provider's section list.
  A section with no titles is left out, heading included; when a source has none at all the page
  says "Nothing here yet." once.

- **The Spotlight is a poster** (`DiscoverPosterHero`): up to five covers, edge to edge from the top
  of the page, one per screen in a native snap scroller. On a phone the art is behind the top and the
  text under it; from the tablet class the art takes the right 80% and the text stands on the left.
  - **Height comes from the screen** (`poster-hero-height`: 600px at 390x844, never under 24rem; 480px
    from the tablet class, never under 20rem, growing to 640px at a 2560px window), not from the cover or the text, and the loading frame
    is the same box, so nothing moves. The title paints without waiting for its art.
  - **Text keeps the theme's own contrast over any cover.** On a phone the cover fades into the solid
    page colour, where the text stands; wider, `poster-hero-fade` is solid page colour for the first fifth and clear from 64%, and
    `poster-hero-text` adds a soft ground as wide as the text, so a long title reads over the art. In order: the section's name, a title of at most two lines (it opens the title page), one line
    of facts (status, score, chapter count; the line is kept while they are missing), then "Read ch. 1"
    or "Continue" and the library heart, 48px each. The button fills the row on a phone.
  - **A source whose lists give no chapter count is asked for the poster on screen**, once the
    lists and their scores have settled: the title's own chapter request, kept on the device, so "Read ch. 1" opens at once.
    It is an extra: it never joins the refresh queue, stops when the page is left, waits briefly,
    and after a refusal leaves the source alone. A tap on a title always asks the source afresh.
  - **The page's gutter is 48px at desktop** (`PageContainer variant="poster"`), for the poster's text
    and every section under it, so they share one edge.
  - **"Read ch. 1" goes straight to the reader.** Chapters not on the device yet are asked for once,
    with a spinner in place of the play mark; with no chapter to open, the title page opens and says
    why.
  - **The header lies over the art** (`PageHeader overArt`): the title and a search button on round,
    see-through dark discs in every theme (`art-disc`), 44px high, 20px from the top; the count and the description step aside. Offline,
    settings and DNS notes go under the poster and never push it down; the calm outage note is
    pinned at the top of Discover, so Retry stays on the first screen as sections recover.
  - **The swipe belongs to the browser.** There are no touch handlers, a 16px strip at the start edge
    stays outside the scroller for the system Back swipe, and the position bars across the top (3px
    lines in 44px targets) and Tab reach every slide. Reduced motion makes the bars jump. The bars
    are white on a phone; from the tablet class up, where some stand on the page colour, the current
    one is ink with a page-colour edge and the others are faint.
  - **Large art is an extra.** The card's cover shows first; the source's larger size
    (`largeCoverUrl`, 512px on MangaDex) then loads over it, for the slides seen and the next one
    only. It has its own place in the cover cache, so it never evicts the card's cover.

- **Each kind of section has its own shape** (`DiscoverShapedSections`), in the same order at every
  width, so the page has a rhythm and a reader knows where they are without reading headings. The
  side margin is the page's: 16px on a phone, 24px on a tablet, 48px at desktop.

  | Section      | Shape                                                    | Side margin | Between items | Space after |
  | ------------ | -------------------------------------------------------- | ----------- | ------------- | ----------- |
  | Spotlight    | the poster                                               | 0           | none          | 16px        |
  | New chapters | news: rows with a 44px cover, title, chapter, +n badge   | page        | hairline      | 36px        |
  | Most read    | chart: `chart-rank` numbers 1 to 5 beside 112px covers   | page        | 6px           | 40px        |
  | Genres       | six flat `genre-tile` plates, two columns, one tone each | page        | 8px           | 44px        |
  | Finished     | wall: four columns, two rows of bare covers              | page        | 4px           | 28px        |
  | Any other    | the usual rail of covers, after the shaped ones          | page        | 12px          | 32px        |
  - A shape shows a fixed number of titles and its full list holds the rest: "See all" beside the
    heading of every section but the genres. The rail alone loads more in place. Its loading frame is the same box, and a short answer keeps the empty slots, so no
    heading moves.
  - **A full list has no dead end.** The next titles load two screens ahead. When the shop's list ends,
    the shop's paged list goes on under "More from <shop>", without the titles already shown.
  - **New chapters are grouped by when they came out** when the shop gives dates: Last hour, Today,
    Yesterday, the weekday, Last week, the month, the year. A row of chips on glass jumps between them; it
    stays under the floating title and follows the list. A card
    then says the newest chapter and how long ago ("Ch. 241", "2 hr. ago") instead of the count.
  - Wider screens show more, by the room the page has. The loading frame and the loaded section hold
    the same places, and CSS hides the ones there is no room for:

    | Page width  | News              | Chart               | Genres                   | Wall       |
    | ----------- | ----------------- | ------------------- | ------------------------ | ---------- |
    | phone       | 3 rows            | 5, scrolls sideways | 6 in 2 columns           | 8, 4 a row |
    | tablet      | 3 rows            | 5, scrolls sideways | 6 in 3 columns           | 8 in a row |
    | from 920px  | 6 rows, 2 columns | 5 across the page   | 3 columns, 6 from 1040px | 8 in a row |
    | from 1400px | 9 rows, 3 columns | 7                   | 8                        | 10         |
    | from 2000px | 9 rows, 3 columns | 9                   | 8, then 12 from 2400px   | 14         |

  - A bare cover wears `cover-frame` (the theme's edge, shadow and a tighter corner) in the news and
    the chart, and none on the wall. It has no caption and no heart: its name is there for screen
    readers, and holding it, Shift+F10 or its actions button opens the peek sheet with Save.
  - Chart numbers are ink outlines in the theme's display face, decorative; the list says "1." to
    screen readers. The rail arrows step aside on a phone, where they would cut the heading.
  - A genre tile needs no image and no request; its tone fades out before it reaches the name.
  - Show only what the source supplies: no genres, wall, chapter line or badge without the data.

### 7.4.2. The floating picker

- **`DockPicker`** is one choice of the whole page as a pill near the thumb; Discover's shop switcher
  is the only one. 48px high, at least 170px wide, centred in the page column: 28px above the tab bar
  on a phone, 24px from the bottom from the tablet class. It is the page's last block, `sticky`, so
  the end of the page always has room for it and the last row is never under it.
- It wears the theme's colour: a 1px ring in `--progress-fill` (3:1) and a soft glow of the primary.
- "More in the store" is written in `--accent-text`: `--progress-fill` where it reads at 4.5:1, else
  the same hue at the nearest lightness that does.
- The list opens upward (280px, 52px rows, 10px above the pill) over a dimmed page. The current choice
  has a filled initial and a check. When more than one choice exists, an optional house toggle left of
  each option marks which one opens by default (filled = home). "More in the store" is the last row
  and never scrolls away.
- **Above five choices** a search field joins at the bottom and the list scrolls above it. A mouse
  focuses it on open; touch waits for a tap, and the list then moves above the keyboard. Enter takes
  the first match, which is marked.
- **Motion:** a wisp of light is drawn once behind and around the outside of the list as it rises
  (`dock-rise`, `wisp-draw`), then rests, never crossing over the list items. Reduced motion is one
  plain fade; a cheap glass profile drops the wisp's blurred halo.
- Modal like a sheet: focus stays inside, Escape and a press outside close it, focus returns.

### 7.5. Redesign primitives and theme pets

- **Tabs** add `variant="line"`: a trackless `h-11` list (`gap-6`, bottom rule), `px-0 py-3`
  triggers with a translate-only `h-0.75` foreground indicator at the bottom (reduced motion
  instant). Its row always scrolls inside itself with the shared edge fades and brings the
  selected or focused tab into view, so a long translation never widens the page. Keep the
  default pill variant for grouped panels.
- **SegmentedControl** options take a `count` (tabular figures after the label, part of the name),
  and `scroll` fills the row in equal columns that never get narrower than their labels: past that
  the trough scrolls sideways with the shared edge fade.
- **ActionMenu** entries take `checked` (one choice of the group: menu radio items, or pressed sheet
  rows with a check), and a separator takes a `label`, the heading of the group after it.
- **SegmentedControl** adds `tone="stage"`: separate 44px tiles on `bg-stage-tile` (white 7%),
  4px gap, `rounded-stage-tile` (12px), `type-stage-label` (13/600), no trough and no moving
  indicator; the checked tile inverts to `bg-stage-selected` with black text, and a disabled group
  dims as one (`opacity-40`), checked tile included. Keyboard focus is a white 2px ring with a
  dark 2px offset (`ring-offset-black/90`) so it stays visible on the checked white tile. `fill`
  spans equal columns; an option with an `icon` renders an 18px icon beside the label. **RadioCard**
  drops the resting radio circle: a default card shows the checked state as a soft primary tint,
  a 2px primary ring and shadow, with a bare corner badge carrying the check glyph (the card owns
  the focus ring); `tone="stage"` is the Fit tile (`type-meta font-semibold`, `min-h-17`,
  `rounded-stage-tile`, `bg-stage-tile`, 24px icon over the label, inverted checked fill, white
  focus ring with dark offset). Below 240px card width a container query stacks a horizontal
  icon+text child vertically. **NavRow** starts its text column with `text-start` so button rows
  are not centred. **Separator** adds `tone="stage"` (`bg-glass-edge`).
- **ThemeOption (Inner Seal) & AppearanceSelector (Option C radio rows):** `ThemeOption` shows
  selection inside the tile — `theme-option-selected` (8% primary tint on `--surface` plus an
  inset 1.5px primary hairline) and a 22px `option-seal` primary check seal at 6px inside the
  preview's top-right corner — so the tile box never changes (no outer ring or offset; only
  keyboard focus draws the focus-visible ring, and unselected hover is a soft tint). `AppearanceSelector`
  renders one panel of three radio rows (`role="radiogroup"` / `role="radio"`, `aria-checked`,
  `aria-describedby`) with a 42/44px theme swatch (light, dark, or diagonal split with a monitor
  seal), name, one-line description and a right radio seal; arrow keys/Home/End move and choose
  with a roving tabindex. Swatch utilities (`swatch-*`) read the active theme's light/dark preview
  definitions and never raw colours.
- **Scroll fades:** `scroll-fade-overlay-y` paints both edges as 24px neutral black cast shadows
  on every screen class in light and dark (`--scroll-fade-top-color` /
  `--scroll-fade-bottom-color`, 20% / 40%, eased through a four-stop falloff: full stop, 64% at
  25%, 24% at 58%, transparent at 100%), never the page background. The page column's
  `data-app-nav-offset` padding-bottom clears the phone bottom bar, so the sticky bottom overlay
  clamps above the bar without reserving its height again; both opacity ramps stay scroll-linked
  and vanish at their edges. `data-no-bottom-fade` hides the bottom overlay on sticky-footer pages
  such as onboarding, and `data-no-top-fade` the top one, at every width, where a bar is pinned
  there: Search, a title, an opened Discover list while its pill shows, and a notice from the tablet
  class up. Every fading list in a popup, sheet or dialog (Select, Combobox, Command, the
  reader's diagnostics) uses the same utility; a list with padding adds `scroll-fade-inset-N` so
  the shadow reaches its edges. A vertical scroller is never faded with a mask: its content would
  dissolve into the surface, a white smear on a light popup. `ui-conventions/no-vertical-fade-mask`
  and `lint/css-conventions.mjs` fail on it.
- **Stage tokens** are fixed, never the theme's: `--radius-stage-sheet` (20px inset side sheet),
  `--radius-stage-sheet-top` (22px phone sheet top), `--radius-stage-plate` (24px plates),
  `--radius-stage-tile` (12px sheet tiles) and `--radius-stage-key` (7px keycaps);
  `--stage-tile` is white 7% and `stage-sheet-fill` is the reader sheet's own
  `rgb(16 16 18 / .94)` fill, solid with no blur or sheen under solid transparency or reduced
  motion. `stage-popup` gives reader tooltips and dialogs a 1px white/10 hairline and the single
  `0 8px 30px rgb(0 0 0 / .4)` shadow instead of the theme's edge and elevation.
- **SelectTrigger** adds `size="sm"` (36px fine pointer, 44px coarse); default stays 40/44px.
  **CoverPlaceholder** is the decorative 2:3 cover stand-in, matching the approved book's ratio
  shared by every cover frame: `aspect-2/3 rounded-box edge bg-muted texture-cover` with a centred
  BookOpen (`size-8 text-muted-foreground`, `aria-hidden`). Manga cards, detail covers and their
  skeleton/halo, Discover cards and skeletons, Quick Look and Library/Discover loading skeletons
  all use `aspect-2/3`.
- **DialogFooter** uses `flex shrink-0 flex-col-reverse gap-2 contain-inline-size *:min-w-0
  sm:flex-row sm:flex-wrap sm:justify-end`; buttons shrink (`min-w-0 max-w-full`) and wrap their
  labels on phones (primary on top), keeping long labels inset and never overflowing.
- **OTPInput** uses a container query: the root is a `@container` and `w-full`, each group is an
  equal-column grid (`auto-cols-fr`) with `gap-1 @xs:gap-1.5 @sm:gap-2`, and every slot is fluid
  (`aspect-5/6 max-h-16 min-w-0`, type `text-lg @xs:text-xl @sm:text-2xl`); six slots share one row
  and never wrap even inside a narrow (~280px) card. Rejected codes mark every slot destructive
  with `aria-invalid`, overriding the filled, active and complete slot borders so a typed code
  stays visibly wrong.
- **Badge** adds `soft` (`bg-primary-soft`, transparent edge, foreground text) for quiet preview
  labels and statuses such as the landing's "Invite-only preview", the page-header count badge
  (including Library's "0 titles") and the Offline badge, instead of a heavy ink border.
- **ActionBar** adds `reserveNav` (default true); chromeless layouts pass `false` to drop the phone
  bottom-nav spacer while keeping the safe-inset spacer.
- **Sheet** header keeps end padding (`pr-14`) for the close button; `layout="fixed"` with
  `SheetBody` (explicit scrolling body) and sticky `SheetHeader` / `SheetFooter` for the reader
  settings sheet; existing scroll layout stays unchanged.
- **Popup presence** (Select, Combobox, Menu, Popover): ~120ms open / ~80ms exit, opacity + small
  side-aware translate from the trigger edge, no zoom/blur/filter/shadow animation, anchored
  positions, reduced motion instant; popup state stays local (opening never re-renders the parent).
- **Onboarding (Option B, Step-local masthead):** there is no sticky header bar, texture band or
  duplicate step text. Each step opens in the scroll content with an in-flow ruled masthead
  (`BrandLogo` + wordmark; compact 24px logo) and a single step label once in the body
  ("Step 2 of 6 · Appearance") above the h1. Setup is required (no Skip button or skip action).
  A sticky full-bleed footer (`data-onboarding-footer`, safe-area bottom, `data-no-bottom-fade`)
  carries the six-segment progress rule across its top edge (completed 55% primary, current
  primary, upcoming `--border`; `role="progressbar"` with `aria-valuemin/max/now` and the
  "Onboarding progress" name when a step is loaded), Back on the left and Continue primary on
  the right; Ready puts Go to Discover + Open Library on the right. The step list stays a
  screen-reader nav with `aria-current="step"`, Enter continues outside fields, focus moves to
  the new h1 and the footer never covers content at the scroll end. Welcome pairs a static volume
  fan with the active pet. Appearance uses the shared `AppearanceSelector` radio rows (Light /
  Dark / System swatches from the active theme, one-line explanations, radio seal; see §7.5)
  and the seven compact light-paper theme tiles with the Inner Seal. Reading shows Auto and
  three page diagrams; Ready shows a non-interactive phone diagram and label/value summary.
  Languages is a flat step: content-language options and chips show each language's native name
  beside its localized name, and the searchable list has a "Matches for …" count header (a
  removal button keeps the localized name).
- **Landing & sign-in (Option A, Hero + Action Card):** top-aligned and never vertically centred,
  so the hero stays put through email/code/error/resize/keyboard changes. The theme's hero texture
  is a decorative top band (max 300px, faded before text), the logo and `type-display-xl`
  promise lead, the decorative cover strip is five illustrated inline-SVG covers (blade, moon, burst,
  wave and sun, each with its title; fixed `--art-*` palette, the blade stripe and burst taking the
  theme primary, the theme's `texture-cover` halftone over all five, `aria-hidden`), and the three
  highlight lines show from the desktop class. From there the pitch and the card share the whole window
  (`landing-frame`), and the headline, the covers and the card grow with it. The head boot applies the saved display face and
  edge width before the first frame, and the phone/tablet headline reserves two lines, so the
  hero, cover strip and action card hold still through hydration and the font swap. One action `Card` (from 440px beside the hero at desktop, stacked and centred at
  tablet/phone) holds every state: the hosted web gate opens straight into `SignInGate` (no dead
  local-reading button); local-first builds show local reading + invited sign-in and a Continue
  without an account escape hatch with Back to welcome; a sync-unconfigured build explains itself
  without a dead sign-in. Email step: Email `Input` (`type=email`, `inputMode=email`,
  `enterKeyHint=send`, focused only when the visitor opens the panel), inline format `FieldError`,
  titled destructive `Alert` and a retry icon with “Try again” on service failure, full-width `lg` primary ("Email me a code" /
  "Sending…", `aria-busy`; it stays full-colour at rest and an empty or malformed submit shows
  the inline error rather than a disabled button). The gate's email field is 44px (`h-11`) with a
  leading Mail icon and the `you@example.com` placeholder; Settings keeps "Send code". Code step: step heading + neutral `<output>`, labelled six-slot OTP
  (`autoFocus` moved by step entry via ref) with destructive borders overriding filled, active and
  complete states and a linked error, helper "It expires
  in 10 minutes.", full-width `lg` Verify first, then a `@container` recovery row (secondary Use a
  different email + ghost Resend code, two-up from `@sm` and stacked on phones); paste/full commit
  submits once through the single-flight guard, Enter submits, and focusing returns to a selected
  email when editing. Settings keeps its compact shared `SignInForm` intro and the shared
  `useSignInFlow` hook drives both surfaces. Loading paints a form-shaped `Skeleton` with a
  screen-reader `<output>`; a load error or failed local database shows a destructive `Alert` +
  Retry; a signed-in session only says "Signed in. Opening MangaVerse…". The upload preview keeps
  `DialogFooter`'s wrap/shrink contract, puts Cancel at inline-start with the action group at
  inline-end, reverses to primary-on-top on phones, uses secondary Keep local only / Keep unsynced,
  destructive Remove local data for a second account, and the short "Upload library" action while
  the long account address wraps in the description (`wrap-anywhere`); errors are a destructive
  `Alert`.
- **Pets:** `ThemePet` (`mood`: worried | dizzy | curious | content; `scene`: `pet`, `error`,
  `crash`, `notfound`, `empty`, `noresults`, `invite`, `welcome`, `ready`) picks the active theme's
  pet (Pon, Sumi, Kiri, Onimaru, Momo, Kon, Kiko; Sumi fallback for classic/custom and pinned with
  `appearance.pet`). Inline SVG only with theme tokens (repaints light/dark), shared bounding box
  x −55…55 / y −80…62 and face system, pet left at ×0.88 scale, props right from x 180 (≥24px gap),
  balloon tail above the head. Sizes 280/340/380 via `size`; labelled `role="img"` or
  `aria-hidden` when decorative (onboarding). Animation concept 1 (Peek & Blink: `il-fig`,
  `il-eye`, `il-balloon`, `il-drop` role hooks) uses transform/opacity only and is static under
  reduced motion; consumers pause it offscreen by setting `data-paused="true"` on the SVG (the
  stylesheet pauses all child animations). Never overlap a face with a prop.
- **Theme settings model:** optional `appearance?: 'light' | 'dark' | 'system'` (system follows
  `prefers-color-scheme`; `setTheme` clears it) and `pet?: 'auto' | PetId` (`auto` follows the
  theme; unknown falls back to `auto`/Sumi). Optional in backups so old files stay valid. Both
  persist in `theme_preferences` (nullable `appearance` and `pet` columns, migration 0017), so they
  survive reload, export/restore and sync; an unknown stored value reads as unset / `auto`.
- **Settings → Theme appearance controls:** the Appearance section holds the shared
  `AppearanceSelector` Color mode panel (Option C radio rows, `framed={false}` flat inside the
  Settings card): Light / Dark / System rows with the theme's live light/dark palette swatch,
  one-line explanation and radio seal, 62–66px single-line rows (taller when text wraps on narrow
  phones), roving focus with arrow keys, Home/End,
  `aria-describedby` help and disabled for the fixed-mode legacy presets; there is no duplicate
  Dark mode switch. The same control is used in onboarding Appearance. Below it the Theme pet section is a
  `RadioGroup` of `RadioCard`s: Follow theme (previews the pet the theme resolves to) and the seven
  pets, each a decorative still `ThemePet` (`scene="pet"`, 64px wrapper) named in its theme's name.
  Choosing a pet pins `pet`; Follow theme writes `auto`. Pet and theme names are proper nouns and
  stay untranslated. Below it the Status pages section picks the illustration style (three
  `RadioCard`s, each a decorative still 404 in that style) and the animation concept (three
  `RadioCard`s), over a live bounded preview of a 404 page with a 44px Replay animation button; the
  choices persist as nullable `status_style` and `status_animation` columns (migration 0018), travel
  in backups and sync, and an unknown stored value reads as the default. Style and concept names are
  proper nouns and stay untranslated. Setup picks content languages with `ContentLanguagesPicker` (All / Only
  choices and a chip combobox). Settings → App has one field instead (`ContentLanguagesField`): the
  languages are tags, no tag means every language, and the likely ones are one tap away. The app's
  language lists each one in its own name (`LanguageSelect`), the space for covers and pages is a slider over real
  sizes with what is in use under it (`CoverSpaceField`), and Reader settings open with a small live
  page (`ReaderPreview`) that shows every choice and what Auto comes to on this screen. A
  `SettingRow` keeps its switch or other control inline at inline-end beside the label from phones
  up, wrapping under only when a wider control cannot fit, and its rows keep 44px targets. The
  phone More sheet is one divided list of bottom-sheet rows with straight hairlines (the row's square
  wrapper draws them, not the rounded row) and the theme's name as a single-line right-hand value.
- **Manga detail — art fades into the page (Title header A), at every width:** the cover is art behind the
  title and the actions, bled to the page's edges, with no edge, radius, shadow or halo. The title block
  stands on the art's foot, so nothing under it moves as the art, source name or badges arrive, and
  the art's height (`detail-art-rows`) is set by the screen, never by the cover or the text.
  - **Phone:** the art fills the width, `min(30rem, 57svh)` tall. `detail-art-fade` is clear above 62% of
    its height and the solid canvas from 24% down.
  - **From 600px:** as tall as Discover's poster, with the art on the right four fifths and the same
    fade (`poster-hero-fade`, the owner's pick B), so the text on the left stands on the canvas. The
    text takes at most 58% of the page.
  - `detail-title-fade` keeps the canvas behind every line of the title however tall it is, so text and
    controls keep the theme's own contrast over any cover. The source's larger cover, when it has one,
    fades in over the small one the cards keep.
  - The title (`type-detail-title`, 26px, up to 36px on a wide window) takes at most three lines; a cut
    title is its own disclosure and unfolds upward over the art. Then one line
    (`type-detail-facts`) that says who made it and whether it is finished: the author (the shop when
    unknown, truncated), the status and, for an ongoing title, how often a chapter comes out, worked out
    from the chapter dates and left out when they show no rhythm. Next, one action row at 48px: the reading action and the library heart,
    filled when the title is saved, the title in unboxed
    numbers (year started, score, followers; only those the shop gives, the row held open when it sends
    them late) and two lines of synopsis that unfold on a tap. The content rating,
    audience, last chapter, other titles, tags and reading facts (with the time left at this reader's own
    speed) are in the About tab, in columns on a wide page. While chapters load
    a placeholder holds the reading action's place. Title, reading action and tabs fit the first screen
    at 390x844.
  - Back, Share and the overflow menu float over the art on `poster-disc`s 20px from the top; once the
    title has scrolled under them they rise into a solid 56px canvas bar that fades in with the title on
    one line (`aria-hidden`, the h1 keeps the name) and the tabs stick below it on the same solid
    canvas, with the chapter controls from 600px on a window at least 480px tall. The reading action
    comes back as the floating `ActionBar` once it has scrolled off. A page with that bar marks it
    `data-no-top-fade`.
- **Saved downloads never hold up a title, at any width:** they are a read of their own, so the title
  shows without them and their late answer moves nothing. The offline badge sits out of flow on the
  art's end edge, under the buttons, on a solid canvas backing; the "Offline" fact
  keeps the room of its longest value while hidden; a chapter's
  download badge ends its title line and always stays on one line: on a phone it is an icon with a
  short word or the page count, cut with an ellipsis if it must be, and its full text is the row's
  description.
- **Manga detail tabs and chapter tools:** section tabs use `Tabs variant="line"`, underlined in the primary colour
  (`data-stuck` sentinel); the bar is transparent at rest and fades in its solid canvas only while
  stuck. The chapters toolbar is matched 36px (44px coarse)
  controls with no repeated "Chapters" heading: one non-wrapping tool row (language, then Sort and
  Download at the end) and the filter under it, or beside it from 36em. Its container queries are
  in em, so text size counts as much as width; under 12em (large text on a phone) Sort and Download
  fold into one overflow `ActionMenu` with a heading per group. The filter is a
  `SegmentedControl size="sm" scroll` with the unread count in its Unread option; there is no
  summary line (the state is announced in a visually hidden live region) and no last-read text,
  which the Continue button already says. The language is a short code and the number of rows
  (`ES 72`, `EN, ES +2`, `All 138`), with the full name for screen readers. It is a chip (`tonal` `Button size="sm"`) only when the title has a language choice, else plain text of the same height
  in the same place, so a choice that arrives late turns the text into the button and nothing
  moves: never reserve a blank line for it. It opens a bottom `Sheet` on a coarse pointer or below
  600px and a `Popover` elsewhere; one list of the languages this title has (never all the source publishes in), each
  with its short code, its own name and its count once saved, then All languages, then, once the title
  has its own choice, the way back to the settings. Offline it lists the saved ones, with a note. While a language loads the chip is `aria-busy` with a
  spinner and never shows another language's rows. The loading skeleton reuses the loaded hero grid.
- **Chapter rows:** one row per chapter number, whatever its languages and releases, newest first.
  Rows stand side by side where each gets at least 448px: two from 896px of list, up to four, read from
  left to right, then down. Tab follows that order; the arrow keys move by a line and by a chapter.
  The title is "Chapter 12" in the app's language, then the chapter's own name; under it one quiet
  line, `ES · EN · 3 d` (relative under 30 days, then the date). Unread is a dot and read a check,
  said in words in the row's description. A row opens the release already
  started, else one saved on this device, else the reader's first language. At its end one 20px icon
  shows the download across all the row's releases (arrow, clock, spinner, check, warning): it
  downloads or cancels at once, and a saved or stopped one opens a menu with Remove, since that
  cannot be undone. A running or stopped download also leads the quiet line in words. Everything
  else (other languages and releases, read state) opens by holding the row, right-click, Shift+F10
  or the menu key; as on a cover, the "⋯" button shows on hover or focus with a fine pointer and
  stays for screen readers and keyboard focus on touch. Offline, unread and language counts are all
  in rows.

### 7.6. Reader

**When nobody is interacting, nothing moves.** Fullscreen reading hides global navigation. Keep the
stage independent of the app theme and page art untouched; use dark stage glass only where the
controls need it, with plates under the top and bottom control rows. Never add ambient wash, parallax,
looping animation or ScrollTrigger to the reading surface.

- Chrome appears on demand (tap, keyboard or appropriate pointer action). Hidden chrome is inert;
  give an always-reachable way to reopen or exit. Keep a readable page counter and progress when
  chrome is open, and a quiet aria-hidden page count at the bottom-right while hidden. Label the
  toolbar and controls; the progress slider announces page values.
- Split Plates, from `md` (768px) up: one stage plate per bar, never fused. The top plate sits under
  the title bar with a plain title control (series over `Ch. N · p / total · Source`), a flat view
  toggle (Single / Double / Strip, borderless icon buttons whose pressed item is a brighter stage
  plate fill with `aria-pressed`, never a trough or morphing highlight), a hairline, then settings,
  chapters (a list icon; opens the chapter sheet, never an exit), more and fullscreen. A separate bottom plate sits at the bottom edge (safe
  inset kept), as wide as the top one from the desktop class, with previous and next chapter/page steps around the page slider and its end counters.
  The bottom plate bleeds 4px past its row so hover and pressed fills never touch its rounded edge;
  the top plate starts 12px from the stage top and stands 6px clear of its controls on all four
  sides, its title is 15/600, and the divider
  between the view toggle and actions is white at 18%. The stage between them stays clear and the
  toolbar passes pointers through it. No gradient band sits under the plates.
- **Chapter sheet:** titled Chapters, it holds the chapter wheel; the title's language chips stay on
  the title page. When the title has, or can load, chapters in more than one of the reader's content
  languages, each language is a solid wheel on one drum that turns around its vertical axis: the
  rows lie on the curved tread and two plain discs close the sides, with no text. Above it one
  segmented rail names the languages (equal columns, 44px tabs, the row scrolls sideways): a white
  pill follows the same progress as the turn, and a name takes the pill's ink where the pill covers
  it. Tabs answer taps, clicks and Left / Right; on touch a sideways drag turns the drum 1:1, gives
  at both ends and settles at the finger's speed. The axis locks after 10px, so a vertical drag only
  scrolls chapters and a sideways one only turns. Right-to-left mirrors the drum and the rail. Only
  transform and opacity move per frame, and the 3D solid exists only while turning: at rest the live
  wheel shows. Reduced motion changes sides with no solid and no travel. Rows never name their
  language. One language means no rail and no gesture. A language opens at the number being read, or
  the closest. Turning saves nothing; opening a chapter from a language outside those in effect sets
  the title's chapter language, so Next and Previous stay in it. A language with no saved chapters
  loads when turned to, with loading, failure with Retry and offline states in place that keep the
  sheet's height.
- Visible controls outrank tap zones. Reuse the reader's gesture thresholds and safe insets; never
  move tap zones, chrome insets or the zoom layer during a page transition. Keep width/original pages
  reachable from the top/leading edge without clipping and base strip geometry on real image dimensions.
- The reader quick-settings sheet uses the stage tier (`data-glass-tone="reader"`,
  `--stage-foreground` ink, stage title and form controls), not app glass, display fonts or the
  app primary, so it does not change with the app theme. Its own `stage-sheet-fill` is near-solid
  `rgb(16 16 18 / .94)` with no sheen (solid and unblurred in reduced motion or solid
  transparency), and its boundary is a 1px stage hairline (`border-stage-foreground/10`) on every
  side, never the theme's edge. Corner radii are fixed stage tokens: 20px on the inset side sheet
  (inset 12px, at most `max-w-md`), 22px on the phone bottom sheet (at most `85svh`, drag handle),
  never the theme's `--radius-glass`; the top/bottom stage plates are 24px. Open and close fade
  opacity only (no slide); top chrome fades opacity only, while the bottom deck enters and exits
  with a calm 20px GPU-composited `transform`/`opacity` slide (within §5's 24px cap; instant snap
  with zero travel under `prefers-reduced-motion`). The
  header is one flex row with the title and a 44px close button, followed by the full-width scope
  segmented control (This title / All titles) with two lines of help reserved so switching scope
  never resizes the sheet; header, body and footer share a 20px inset with full-bleed hairlines.
  The body scrolls between fixed header and footer (Reset title settings in title scope only,
  Done). Section headings use the spaced caps heading (700, .08em) over a full-bleed hairline with
  14px rhythm, no separate Separator. Reading mode and Layout are separate stage tiles (short
  Auto / Single / Double labels; 18px icons on the four reading modes), and in the strip Layout
  dims as one disabled group with its reason. Page fit is a three-column grid of 68px icon tiles
  with 24px icons and 6px gaps. Strip gap shows only while the strip shows, as a slider with the
  value on its heading row. Background is one radio swatch group: 34px dots in a 6-column grid,
  the checked dot outlined 2px with a 3px offset, labels 11/600, and the hidden native custom colour
  input is a radio of that same group. Keyboard lists the configured bindings as >=36px hint rows
  with the label left and 24px `Kbd` keycaps right, ending in an "All shortcuts" row that opens the
  `?` help; "More settings" is its own full-width outlined stage row at the bottom. Focus rings on
  selected tiles, segments and swatches are white with a dark offset so they stay visible on white
  fills; swatch tiles are positioned so keyboard focus scrolls them into view. On phones it is a
  bottom sheet; from `md` up it is an inset right-hand sheet. The full Reader Settings page stays
  app-themed.
- **Settings open directly:** the reader's gear (phone deck and top plate) opens the quick
  settings above at every width, on the stage tier whatever the reader background or app theme;
  focus moves to the scope and closing returns it to the gear. There is no View page before it and
  no tap zone action: the zones are drawn by the first-open hint only (#892).
- Phones (below `md`) pair the persistent top-left morphing back pill with the bottom thumb deck:
  one 24px-radius stage plate at the bottom, safe inset kept. The top-left `ReaderBackPill` stays
  mounted in place across chapter open, hidden chrome and open chrome — starting expanded during
  the brief chapter-open peek, collapsing to the 44px round exit button while reading, and smoothly
  expanding back to `< Title / Chapter` on center-tap chrome toggle so it complements the bottom
  timeline without duplicating the title or exit control. In the thumb deck, row one holds the
  chapter language badge (when known) beside chapters and settings; row two is the filmstrip; row
  three is previous chapter, the page count and next chapter. Buttons are 44px. The filmstrip
  replaces the page slider: numbered frames, the current one marked with `aria-current` and a 3px
  outline in the theme's own primary (`outline-app-primary`; white while focused), thumbnails only
  for pages already saved on the device (it never downloads). The strip is one tab stop, on the
  current page; arrow keys, Home and End move between frames, and only the frames near the visible
  stretch are mounted. The deck overlays the page: page fit and tap zones keep the 112px phone
  inset, so showing it moves nothing. With Reader chrome set to Always visible it can never be
  tapped away, so the page is fitted and centred above the deck's measured height and the tap zones
  end there. The loading stage measures the same height, so the page does not move when it loads.
  Mouse page-turn buttons and the view toggle stay at `md` up.
- Every action has one place. Phones have no More menu: Maximize and the chapter actions are
  sections of the full settings sheet, which hides its Keyboard section there. The persistent
  top-left `ReaderBackPill` stays mounted first in keyboard Tab order at every width, morphing
  between the round exit (while chrome is hidden) and the expanded title/chapter pill (during the
  intro peek and whenever chrome is open), adding the device's safe-area insets to its offsets
  alongside the hidden page count.
- The tap hint draws the zones from the same `calculateTapZones` result that hit testing reads,
  never from a second drawing. It takes no pointers, so the first tap both acts and dismisses it; it
  otherwise leaves after 4 seconds, and waits while a dialog is open. It shows once per reading
  mode, direction and layout. Each word (Previous, Next,
  Controls) appears once, on the lowest zone; the strip shows one caption instead. Every tap layout
  keeps a zone that opens the controls.
- Limit motion to cheap chrome show/hide, explicit feedback, settings and safe paged transitions.
  Animate only the page layer on a page turn; a second navigation cancels the tween. No page
  transition in continuous scroll. No animation may delay navigation, zoom, scroll or preloading.
- The stage, page art, tap zones, zoom layer and insets never move except through that page-layer
  turn. No Flip, morph or stagger on pages. Chrome buttons press with a colour change or
  `scale .96` only, never a translate, so tap geometry never shifts. Top chrome, the settings
  sheet and reader dialogs fade opacity only, while the bottom deck enters and exits with a calm
  20px GPU-composited `transform`/`opacity` slide (within §5's 24px cap; instant snap under
  `prefers-reduced-motion`); reader tooltips and
  dialogs wear the stage hairline and fixed shadow, never the theme's edge.
- Transient reader feedback is an always-mounted polite live region above the phone band when the
  chrome is open; it clears on a timeout, a chapter change or unmount.
- Chapter errors, page failures, loading placeholders and chapter completion are stage-tier
  surfaces, never app-themed. The chapter error is a dark stage panel whose warning glyph aligns
  with its 15/600 title line and whose Retry is the white stage primary. A failed page is a stage
  panel in the page's place with the loading sketch's torn-panel/halftone art, a warning glyph,
  "Page N didn't load" (15/600) and a one-line reason, then Retry (white), Skip page (outlined)
  and Back (text) as 44px targets with 8px gaps. Loading and hydrating placeholders share the same
  halftone panel sketch; pending, hydrating and error headers use the same two-line
  series-over-chapter back pill as the chrome title. Chapter actions is a section of
  the phone settings sheet and, from `md` up, a 380px stage popover anchored
  under the More button: 48px progress rows (20px icon, 12px gap, left 14/500 label) and
  collapsible Diagnostics, no Cancel, and nothing the bars already hold. The end-of-chapter
  card is a 400px stage card with eyebrow "CHAPTER N COMPLETE" (`type-stage-heading`), the next
  chapter's title in `type-stage-title`, a 48×68 cover thumbnail with "N pages · read", a
  full-width white `Read Ch. N` 44px primary, a two-column outlined Back to chapter / Mark read &
  close row and a Close reader text button, with no extra Previous chapter button; the caught-up
  state keeps its stamp-style seal and "You're caught up" with no primary. Errors keep Retry, Skip
  or Back as appropriate and chapter completion offers an explicit final state, not a dead end.

### 7.7. Logo

The logo is **Peek** (#787): a theme pet peeking over an open book whose top edge draws an M. Its
geometry lives only in `packages/design-system/src/components/brand-art.ts`; never redraw or copy it. The
eyes and the book never move. Only the head and the colours change.

- **Brand version:** Sumi on Hanko Pop's stamp red. The favicon, installed and desktop icons,
  README and docs always use it. `pnpm brand:build` regenerates them, and
  `scripts/brand/brand.test.mjs` fails when an SVG is stale.
- **In the app:** `BrandLogo` (24, 32 or 36px, and 96px at launch) wears the active theme's pet (or the pinned one) and
  paints `--brand-tile`, `--brand-ink`, `--brand-paper` and `--brand-radius`, which the theme layer
  sets per theme and `theme-boot.js` restores before first paint. Classic and custom themes wear the
  brand version. The logo is decorative; the name beside it keeps the theme's display face.
- **Launch (web):** until the app knows who is reading, a phone shows the 96px `BrandLogo` centred on
  the theme's canvas and nothing else; from the tablet class up it shows the plain canvas. A returning
  reader never sees the landing page while the app starts. It has no animation or spinner, and
  stays until the first page can be drawn whole, so an empty shell never shows between them. Whoever
  signs in on the landing or with an invite keeps seeing that page until then, without a splash
  between. Only a wait of over 8 seconds, counted from the first frame, adds a quiet line and a
  Reload link at the bottom; Reload keeps the address.
- **Browser tab:** the icon keeps Sumi and takes the applied theme's light colours, one per theme.
  It changes only when a theme is applied, with no timer or animation. `theme-boot.js` restores it
  while the page loads. Safari may show a change only after a reload.
- **Small sizes (icon files):** for 16–32px icon files (such as the browser tab icon and small
  `.ico` entries), the pupils and page lines are dropped and the mark fills more of the tile; the
  in-app `BrandLogo` keeps pupils and page lines at 24 and 32px. Icons that a platform crops
  (maskable, Apple touch) are opaque, square and inside the 80% safe circle.

### 7.8. Icons

- **Own set:** every icon comes from `@app/design-system/icons`. An icon library is not used, and an
  `svg` drawn inside a feature is only for illustration.
- **Hand:** a 24px grid, a line with round ends and one filled dab of ink (`ink`) on the part that
  means something, such as the needle of Discover. The theme sets how thick the pen is
  (`--icon-line`). An icon must read at 16px, so two strokes stay at least 3px apart.
- **Move:** an icon moves once, for at most 700ms, when a mouse comes over its control or the control
  is pressed. The move says what the control does: the bin opens its lid, the arrow leans its way.
  `installIconPlay` starts it for every icon of the page, so a feature adds nothing. Icons outside a
  control, on a disabled one or with reduced motion stay still, and none moves by itself.
- **Name:** an icon is decorative; its control carries the label. Give `aria-label` to an icon that
  stands alone.

## 8. Source registry and proof

The [shadcn source registry](registry.json) points to the actual, vendored component files in
`packages/design-system`; app code still imports its package, not registry payloads. No separate
component catalog or public registry service. Add source URL, version and license notices as
described in the [registry guide](registry/README.md); run `pnpm registry:check`.

Use `/design-system` to check contrast over light/dark imagery, keyboard states, solid glass
fallbacks, reduced motion and overflow at narrow and wide widths. Update shared tokens, variants,
examples and this document together when the system changes. Static mockups are direction, not
verification of the running app.
