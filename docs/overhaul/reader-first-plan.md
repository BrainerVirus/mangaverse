# Reader-first delivery plan

Status: active, 2026-12-05. Tracking issue: #398. Slice issues: A0 #399, A1 #400, A2 #224, A3 #401,
B0 #402, B1 #403, B2 #229, C #404. This plan implements milestone 5 (Reader, #223/#224) and feeds
milestone 7 (Design, #229/#230). It does not replace the other milestones in [roadmap.md](roadmap.md).
Where the two disagree on reader order, this plan wins; every other milestone keeps its order and
owner gate.

## Why this plan exists

The reader is the heart of the product, but its UI is still the least finished part:

- The engine is well tested (604 tests) but the shell is a monolith: `ReaderScreen.tsx` is 695 lines,
  `ReaderScrollView.tsx` is 795, and the route is 494.
- The reader package still imports the app database types and the app design system. `@app/cache`
  imports the design system too, so a headless reader cannot be reused without the app UI.
- Eight `ReaderScreen.*.test.tsx` files mock `@app/design-system`, so the tests cannot see the
  accessibility, focus and sheet-close bugs users hit.
- The three-level settings model is already written in [07-reader.md](07-reader.md); the code
  duplicates the option lists instead of implementing it.
- The owner wants to adopt Vercel UI SDK as the behavior layer. We adopt it through one adapter,
  one control family at a time, with Base UI as the fallback until parity.

The rule for every slice: **reproduce on the current SHA, prove with a real test, then fix.** A
passing suite is not a passing product.

## Milestones

### A0 - Truth and reader repairs (2-3 days)

Scope:

- Record the current SHA, packaged/unpackaged build, OS, fixture and profile.
- Reproduce the concrete reader defects: missing chapter, sheet close, mode-switch accessibility,
  mobile chrome fit. Extend the existing specs (`sheet-surface`, `reader-controls`,
  `reader-audit`) instead of recreating them.
- Replace the `@app/design-system` mocks in reader tests with the real components, or move the
  assertions to a DOM-level contract test that uses them.
- Record the current reader timings and long-strip memory baseline.

Exit proof:

- A failing test per reproduced defect, then green after the fix.
- `reader-performance.spec.ts` numbers recorded on this machine, with the fixture named.
- No new lint baseline entries; no new `useState` or `try/catch`.

Out of scope: package splits, settings redesign, UI SDK.

### A1 - Seams the repairs need (3-5 days)

Scope:

- Inject ports for the two database types the reader uses: `PageSource` and `ProgressStore`. Move
  `fetch-reader-page.ts` and `persist-reader-progress.ts` to the app integration layer.
- Move the product components out of the generic design system: `reader-chrome`, `reader-back-pill`,
  `reader-progress-rail`, `manga-card`, `reading-label`, `update-pill`.
- Add reader subpaths only where a consumer needs them: `@app/reader/core`, `@app/reader/react`,
  `@app/reader/ui`. Do not split `@app/cache` yet; move the three styled cache views with their
  consumers and keep resource lifecycle in cache.
- Enforce dependency direction with lint.

Exit proof:

- Core tests run in Node with no React, DOM, database or design-system imports.
- `rg "@app/design-system|@app/db" packages/reader/src/core` is empty.
- `rg "@app/design-system" packages/cache/src` is empty.
- All existing reader and app tests pass; no behavior change beyond A0.

### A2 - Reader settings and chrome (1-2 weeks)

Scope:

- Implement the three levels already specified in [07-reader.md](07-reader.md), using the existing
  `packages/shared/src/reader-settings.ts` schema. Add presentation metadata only: tier, scope,
  applicability, label and description.
- Quick panel: Mode, Layout, Fit, Gap, Background, Applies to, and one "More settings" route.
- Full settings: Reading, Navigation, Display, Behavior, Performance, Advanced (collapsed).
- Show three states separately: stored global, title override, and effective value (Auto/shape may
  outrank the stored value). Reset is per scope.
- Fix the chrome: one compact row on mobile with overflow, stable 44px targets, `aria-pressed` or a
  real toggle group for the mode switch, and a close transition that actually runs.
- Move read-modify-write and reset semantics for reader settings into the host; the renderer sends
  patches and a scope, not whole snapshots.

Exit proof:

- #224 closed against the spec's Given/When/Then lines.
- Screenshots and interaction at 390/768/1440, light/dark, reduced motion.
- A title override, a global change and an Auto shape decision each show the correct effective
  value and reset behavior.
- Independent verdict by a non-author.

### A3 - Performance and release proof (1 week)

Scope:

- Measure cached open and cached page turn on the reference laptop against the 300 ms / 50 ms
  budgets.
- Fix measured bottlenecks only: priority loading, decode cancellation, preload bounds, tall-page
  tiling, strip virtualization, display downscale.
- Long-strip memory and rapid-navigation stress.
- Packaged Electron proof; Windows install proof remains owner-gated.

Exit proof:

- Numbers from the reference machine, not a synthetic microbenchmark.
- Stress test passes with bounded mounted pages and no tab crash.
- Packaged app opens, turns, closes and resumes online and offline.

### B0 - UI SDK pilot (parallel, 1 week)

Scope:

- ADR 0002: UI SDK-first for new behavior, behind `@app/design-system/behaviors`, exact version
  pin, Base UI fallback, one control family at a time. (Superseded by ADR 0004: the pilot
  completed, every family migrated, and the package itself is now the boundary.)
- Add `@ui-sdk/react` and `@ui-sdk/core` at `0.1.0-beta.24`; import
  `@ui-sdk/core/layer.css` first in the global stylesheet.
- Pilot one reversible display control: the `Switch` used by Reader Settings. Keep the public
  `Switch` API and styling; only the behavior engine changes.
- Add a development/E2E-only agent bridge (`createAgent`) and one test that toggles a setting
  through `snapshot`/`act`.
- Measure the reader-route bundle delta.

Exit proof:

- Keyboard, screen-reader name, checked state, disabled state and focus match the current switch.
- The agent test passes in the production web build.
- Bundle delta recorded; no new runtime dependency outside `@app/design-system`.

### B1 - Expand UI SDK (after B0, 1-2 weeks)

Order, one control family per PR:

1. `ToggleGroup` for reader mode and quick-panel choices.
2. `Select`, `Input`, `Label`, `Slider`, `Tabs`, `Tooltip`.
3. `Dialog`, `Drawer`/`Sheet`, `Command` last, after nested Escape, focus return, stacking and
   scroll-lock parity are proven.

Base UI stays available behind the same public component until its replacement passes the same
suite. Remove Base UI only when no import remains.

### B2 - UI kit, registry and catalog (feeds #229/#230)

- Generic `@app/ui` (tokens, primitives, motion) vs product components under the reader or app.
- A local shadcn registry with source/license/provenance and a catalog page that lists import,
  variants, states, keyboard behavior, tokens and agent action names.
- Visual regression and axe coverage for every component in the catalog.

### C - Data rule (parallel)

- Features and routes never import `@app/db` directly; repositories are the port, feature services
  own orchestration.
- Continue the per-surface migration to host-fed collections only where freshness or duplicate
  ownership is demonstrably broken. Do not build a universal `DataClient` facade over Query,
  TanStack DB and Drizzle.
- Reader and settings writes are read-modify-write in the host; the renderer sends the smallest
  patch.

### D - Remaining features

Recipes (#217/#218, owner-gated), sync (#225-#227), web gateway/PWA (#231-#233) and tracking keep
their existing order.

## Gates

| Risk                               | Gate                                                                                                            |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Stale reproductions                | A0 records SHA, build, OS and fixture; reproduce on current code before fixing                                  |
| Lost or misleading settings writes | Two Electron windows through edit/reset/close/reopen, next chapter, write failure and reconnect                 |
| UI SDK beta churn                  | Exact pin, adapter-only imports, one-component Base UI fallback, ADR exit path                                  |
| Mixed primitive semantics          | Per-family parity proof: keyboard, name, focus return, reduced motion, nested Escape                            |
| Reader performance regression      | Measured budgets from the reference laptop; chunk-size budget per reader route                                  |
| Overbroad agent access             | Dev/E2E bridge first; default-deny; human confirmation for destructive/install/export; no production WebMCP yet |

## First slice

B0 is the first code slice because it proves the UI SDK bet without touching the reader engine:
adapter, `Switch` pilot, agent bridge and bundle measurement. A0 starts in the same branch series;
it is the first reader slice, not a prerequisite for the adapter.

## Not doing

- No wholesale Base UI removal in one PR.
- No new package count.
- No second reader-settings schema.
- No universal DataClient.
- No UI SDK JavaScript/TypeScript import outside `packages/design-system/src/components/**` and
  `packages/design-system/src/agent.ts` (ADR 0004); the `@ui-sdk/core/layer.css` import lives
  only in the global stylesheet.
