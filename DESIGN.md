# MangaVerse design system

This is the design authority for MangaVerse: tokens, composition, layout, accessibility and motion.
[Design spec 9](docs/overhaul/09-design.md) sets the product requirements. The
[approved concepts](docs/overhaul/concepts/README.md) show the direction for Library, Manga detail and
Reader; their exact type sizes and control geometry are illustrative. The running
[`/design-system`](apps/web/app/routes/design-system.tsx) page shows what is implemented.

## 1. Direction

Adapt Apple's liquid glass to feel playful and welcoming. Warm neutrals give cover art room; one
vivid accent draws the eye to what matters. Generous corners, pill controls and quick, spring-like
settling give the shell its personality. Use that energy for browsing and feedback, not reading.
Glass belongs on floating controls when it preserves real context behind them. Cards, forms, lists
and the reading stage remain solid.

The shared foundation ships a coral primary, a soft colour wash behind shell controls, generous
box and glass corners, and pill buttons. The Library slice applies coral to unread counts and
reading progress and pills the search and segmented controls; the Manga detail slice adds the
cover-derived glow behind its header. Reader chrome and settings remain restyle targets. Use the
shipped tokens for functional repairs and the approved concepts before redesigning a screen.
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

The shell mounts at most one non-interactive `AmbientBackdrop`; it stays behind the shell, never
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
| Hanko Pop (`hanko-pop`, default)               | 1.25rem / 0.875rem / 0.875rem / 9999px / 1.5rem   | 3px   | `burst`    | opaque                                 | hard ink offset  |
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

The default theme's `--primary` is stamp red `#c8261b` with `#fffaf0` ink in light and `#ff5a47`
with `#16110e` ink in dark; Minimal's coral is `#ff5a3c` / `#ff7a5c` with `#1a0d09`. Every theme's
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

Use Inter for UI and display, JetBrains Mono for diagnostics; the shared stylesheet bundles the
Latin variable faces with system fallbacks. Use `tabular-nums` for progress, page/chapter counts and
storage. Use headings with semantic levels and the shared `type-*` utility for their visual role.

| Role                      | Shipped utility / size                                                               |
| ------------------------- | ------------------------------------------------------------------------------------ |
| Display heroes            | `type-display-xl` 34–48px, `type-display-lg` 28–36px                                 |
| Titles / section headings | `type-title` 24px, `type-heading` 18px                                               |
| Reading and UI body       | `type-body-lg` 16px, `type-body` or component `text-sm` 14px                         |
| Labels                    | `type-label` 14px, medium                                                            |
| Supporting text           | `type-meta` 12px; `type-micro` 11px for compact hints, not essential text on imagery |
| Code and diagnostics      | `type-code` 13px, mono                                                               |

The root inherits browser font size; body line-height is 1.55. Keep glass text at least 12px for
supporting copy and never lighter than regular weight. Avoid microscopic labels as a density fix.

- Page padding: `px-6 py-6`, `lg:px-8 lg:py-8`; shared card interiors use `p-6`. Use `gap-4` or `gap-6`
  for stacks, `gap-1.5` or `gap-2` between a heading and its description.
- Use flex/grid `gap-*`, not `space-x-*` or `space-y-*`. Set `self-start` when an inline control
  should not stretch. Use `size-*` when width and height are equal.
- Let long titles wrap. A heading and its actions stack when their container narrows, not only at a
  viewport breakpoint.

## 5. Motion ownership

Use CSS and `tailwind-animations` for single-control micro-animation. The package is the unscoped
MIT Tailwind v4 release, not the deprecated `@midudev/tailwind-animations`. The existing
`tw-animate-css` import stays for shadcn's `animate-in` / `animate-out` presence classes; do not use
both libraries for the same state. `tailwind-animations` redefines Tailwind's `pulse` identically, so
the shared skeleton animation is unchanged. Use GSAP through `@app/design-system/motion` for
coordinated sequences, route continuity and reader-safe imperative motion. CSS and GSAP must not
drive the same property on the same element.

Reuse the shipped [durations](packages/design-system/src/motion/tokens/duration.ts):
instant 0ms, micro 90ms, quick 140ms, standard 220ms, expressive 360ms and cinematic 520ms. Use
shared [easings](packages/design-system/src/motion/tokens/easing.ts): `standardOut` for exits,
`standardInOut` for state changes, and `emphasizedOut` (`expo.out`) for settling. Make feedback
quick and gently damped; do not bounce touch targets away from a pointer or animate focus.

- Prefer transform and opacity. Don't animate shadow, filters, blur or layout properties. A shared
  primitive that must reflow (such as `ExpandableText`) owns its own measured transition.
- Scope `useGSAP()` or `gsap.context()` and use `contextSafe()` or a shared helper for event-created
  tweens. Register plugins once, clean up on unmount and never run GSAP during SSR.
- Reduced motion wins if either the OS or the in-app preference requests it. Render the end state
  immediately (a sheet still opens); no stagger, parallax, scrub or looping decoration. Reduced
  transparency is independently respected; the in-app setting covers browsers without the media
  query. Full in-app settings cannot override OS reduction. Do not flash more than three times per second.

## 6. Access, layout and platform

- Keep keyboard focus visible immediately, with a 2px `--ring` and 2px offset or an equivalent
  contrast-checked fill where the composite widget calls for one. Don't obscure focus with sticky
  headers, bottom bars or overlays. Keep keyboard and assistive-tech order aligned with visual order.
- Aim for 44×44 CSS px touch targets on primary controls, with 8px between neighbours; use at least
  24×24 CSS px. Label icon-only buttons, expose form labels and errors, and keep menus and the
  command palette keyboard-operable. Gestures are a shortcut, never the only path.
- Use `PageContainer` and `PageHeader` outside the reader. `wide` (1600px) suits grids and lists;
  `read` (768px) suits settings and forms. On desktop put actions near the title; on phones keep
  frequent actions in thumb reach. Virtualized grids keep skeleton and final geometry aligned.
- **Phones:** touch-first bottom navigation below `md`, respecting safe-area insets. Use a sheet
  or full-screen flow for dense controls, never hover-only actions. Tablets can use split views.
- **Desktop:** use a persistent or collapsible rail, visible shortcut hints and a native-feeling
  command palette. Prefer hover under `(hover: hover) and (pointer: fine)` and pair it with visible
  focus and pressed feedback. Keep the rail toggle and shortcuts usable without hover.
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
- One resting outline per grouping; don't stack a border and ring. Use `DividedList` or plain
  `ListRow` inside settings, and plain/muted rows rather than outlined rows inside cards. Stateful
  warning rows are distinct. Use the row's tones and paddings instead of restyling it.
- Library uses the cover grid for browsing and list/compact modes for management; keep search
  discoverable and bulk mode distinct. Give covers priority; keep titles, source, unread count and
  progress legible. Identify multi-source and content warnings without relying on colour or hover.

### 7.4. Controls, overlays and feedback

- Use `Button` variants: one clear primary action, secondary/ghost for supporting actions,
  destructive with a direct label and confirmation for data loss. The shipped default control is
  40px (`sm` 36px; 44px `lg` for touch). Use `data-icon` for button icons.
- Use associated labels and structured fields; error text names the problem and a recovery step.
  Align inputs and selects on the control scale. Put `TabsTrigger` in `TabsList`; group options
  inside their select/menu group. Use segmented controls for a small set of peer choices.
- Use dialogs for focused decisions and sheets for contextual settings or filters. Give every
  modal a title, trap focus, restore focus to its trigger, support Escape and don't surprise users
  by dismissing a destructive decision. Use the primitive's overlay and stacking behavior.
- Use `Alert` for warnings, `Badge` for statuses, `Separator` for dividers and the shared toast host
  for brief feedback. Empty, loading and errors use `StateFrame`: explain the next action, use
  shape-matched `Skeleton`s or progress, and make failures specific and recoverable.
- Attribute provider results and partial failures and offer provider-level retry without replacing
  the whole page. Use progressive disclosure in settings, identify inherited versus per-title
  settings and separate dangerous resets from ordinary controls.

### 7.6. Reader

**When nobody is interacting, nothing moves.** Fullscreen reading hides global navigation. Keep the
stage independent of the app theme and page art untouched; use dark stage glass only where the
controls need it, with plates under the top and bottom control rows. Never add ambient wash, parallax,
looping animation or ScrollTrigger to the reading surface.

- Chrome appears on demand (tap, keyboard or appropriate pointer action). Hidden chrome is inert;
  give an always-reachable way to reopen or exit. Keep a readable page counter and progress when
  chrome is open. Label the toolbar and controls; the progress slider announces page values.
- Visible controls outrank tap zones. Reuse the reader's gesture thresholds and safe insets; never
  move tap zones, chrome insets or the zoom layer during a page transition. Keep width/original pages
  reachable from the top/leading edge without clipping and base strip geometry on real image dimensions.
- Limit motion to cheap chrome show/hide, explicit feedback, settings and safe paged transitions.
  Animate only the page layer on a page turn; a second navigation cancels the tween. No page
  transition in continuous scroll. No animation may delay navigation, zoom, scroll or preloading.
- Give reader errors Retry, Skip or Back as appropriate; chapter completion offers available
  chapter actions and an explicit final state, not a dead end.

## 8. Source registry and proof

The [shadcn source registry](registry.json) points to the actual, vendored component files in
`packages/design-system`; app code still imports its package, not registry payloads. No separate
component catalog or public registry service. Add source URL, version and license notices as
described in the [registry guide](registry/README.md); run `pnpm registry:check`.

Use `/design-system` to check contrast over light/dark imagery, keyboard states, solid glass
fallbacks, reduced motion and overflow at narrow and wide widths. Update shared tokens, variants,
examples and this document together when the system changes. Static mockups are direction, not
verification of the running app.
