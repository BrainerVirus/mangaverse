# ADR 0004: UI SDK as the core inside the design system (full adoption)

## Status

Accepted 2026-12-12. Supersedes ADR 0002. Owner direction: UI SDK as core, no wrapper,
no half-done adoption.

## Context

ADR 0002 (2026-12-05) adopted UI SDK behind a `behaviors/**` adapter folder with Base UI
as fallback, one family at a time. By 2026-12-11 every interactive family had migrated
behind the adapter (measured: zero `@base-ui` imports remained anywhere), each passing
its parity suite (unit + accessibility + frame-sampled production E2E). shadcn/ui also
shipped UI SDK as an official base (CLI 4.24, `ui-sdk-nova`) in the same week. The
adapter layer had become pure indirection: ~60–70% prop normalization that now lives
verbatim in the public components, with the public API frozen throughout.

## Decision

1. **The package is the boundary.** Only `packages/design-system/src/components/**` and
   `packages/design-system/src/agent.ts` may import `@ui-sdk/*` JavaScript/TypeScript
   entries. Features never import `@ui-sdk/*` directly — they compose
   `@app/design-system` components and variants. Enforced twice: `lint/ui-sdk-boundary.mjs`
   (repo-wide scan; CSS rule unchanged — only `globals.css` may import
   `@ui-sdk/core/layer.css`) and the `.oxlintrc.json` `no-restricted-imports` override
   (`motion/**` stays denied in both).
2. **Exact pin kept.** `@ui-sdk/react` + `@ui-sdk/core` stay at exact `0.1.0-beta.24`;
   a version bump is its own reviewed change (now including the Storybook docgen
   constraint: TS 7.0 needs the `react-docgen` fallback until TS 7.1 is stable).
3. **No fallback engine.** Base UI is gone; neither dependency is installed. Rollback
   proof per family is its parity suite (unit, accessibility, story play functions,
   frame-sampled E2E), not a second library.
4. **One family at a time, verbatim moves.** Each family migrated by moving its proven
   adapter code into its public component file unchanged (portal/hydration in Dialog,
   focus-return/Escape scoping in Sheet, Escape layering in Command, exit-frame holds
   in Select/Sheet, IME/Enter quirks in Input/Switch) with the public API frozen.
   Order was risk-ascending; Dialog/Sheet/Command last.
5. **Agent bridge stays local, lazy and opt-in** (carried from ADR 0002 decision 5):
   `createUiAgentBridge` lives in `src/agent.ts`, exposed via the `./agent` subpath,
   created in-browser but surfaced on `window` only in development/E2E. No WebMCP
   registration in production; destructive actions still require a person.
6. **Motion stays ours** (carried from ADR 0002 decision 6): only `layer.css` is
   imported; GSAP via `@app/design-system/motion` owns choreography.
7. **App-owned agent model kept** (carried from ADR 0002 decision 7): the bridge is
   transport; the app intent registry is the permission model.

## Consequences

- `packages/design-system/src/behaviors/` is deleted. Beta churn is absorbed at the
  package boundary plus per-family parity suites, not in an adapter folder.
- `registry.json` lists `@ui-sdk/react` for every SDK-backed item, so the shadcn
  registry provenance check covers the direct imports.
- New families are built directly on `@ui-sdk/react` parts inside `components/ui`
  from day one (with stories in Storybook before screens consume them).
- The exit point if UI SDK stalls: reintroduce an adapter per family behind the same
  public APIs — the moves were verbatim, so each is reversible family by family.

## Alternatives considered

- **Keep the adapter permanently.** Rejected: two prop vocabularies for one engine,
  and the owner directed full adoption with no wrapper layer.
- **Features import `@ui-sdk/react` directly.** Rejected: every feature would style
  unstyled parts itself, breaking DESIGN.md §7 (SDK props/classes must not become a
  feature-level styling API) and the lint no-restyle rules, and churning 98 consumer files.
- **Stay on ADR 0002's pilot gating indefinitely.** Rejected: the pilot's success
  criteria (parity per family) were met for all ten families; gating had done its job.
