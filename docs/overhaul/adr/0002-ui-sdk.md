# ADR 0002: UI SDK as the behavior layer, behind an adapter

## Status

Accepted for a controlled pilot on 2026-12-05. The pilot is the `Switch` used by Reader Settings.
Expansion is gated by the parity checks in [reader-first-plan.md](../reader-first-plan.md).

> **Superseded by [ADR 0004](0004-ui-sdk-core.md) (2026-12-12).** The pilot succeeded and every
> family migrated, so the adapter folder this ADR mandated no longer exists: the design-system
> package itself is the boundary, components import UI SDK directly, and decisions 2 (exact
> pin), 5 (agent bridge local/opt-in), 6 (motion stays ours) and 7 (app-owned agent model)
> carry forward unchanged. Decisions 1, 3 and 4 are replaced — see ADR 0004.

## Context

MangaVerse uses shadcn/ui on Base UI (`base-nova`) with a token-based design system. The owner wants
to adopt Vercel UI SDK because it provides tested behaviors and an agent bridge, which is directly
useful for the app's long-term agent operability.

UI SDK is `0.1.0-beta.24` at the time of this decision. It is a separate headless behavior library,
not an official shadcn base. Its parts are unstyled, use `data-slot` and state attributes, and use
`data-starting-style` / `data-ending-style` for popup transitions. It ships its own agent bridge
(`createAgent`, `snapshot`, `act`, `query`) and per-component entries; there is no root import.

The app has 16 design-system primitives and 68 files importing the design-system barrel. A wholesale
swap would mix two popup/focus systems and make the reader's UI regressions untestable. The reader
also has a release milestone in progress, so the UI SDK work must not block it.

## Decision

1. **UI SDK-first for new behavior, behind one adapter.** Only
   `packages/design-system/src/behaviors/**` may import the UI SDK JavaScript/TypeScript entries.
   The global stylesheet imports `@ui-sdk/core/layer.css` once; no other CSS file does.
   `lint/ui-sdk-boundary.mjs`, run by `pnpm lint`, enforces both rules repo-wide. Public components
   keep their existing API and styling; the engine is an implementation detail.
2. **Exact pin.** Depend on `@ui-sdk/react@0.1.0-beta.24` and `@ui-sdk/core@0.1.0-beta.24` with
   exact versions, not a caret. A version bump is its own reviewed change.
3. **Base UI stays the fallback.** A component migrates only after its UI SDK replacement passes the
   same behavior, keyboard, focus, reduced-motion and accessibility tests. Base UI is removed from a
   component family only when no import remains. Dialog, Sheet/Drawer and Command migrate last.
4. **One control family at a time.** The pilot is the `Switch` on Reader Settings. The next family is
   `ToggleGroup` for reader mode and quick-panel choices. Selects, inputs and sliders follow.
5. **Agent bridge is local and opt-in.** `createAgent` is created in the browser, but the bridge is
   exposed on `window` only in development or when an E2E flag is set. No WebMCP registration in
   production. Destructive, install and export actions require a person; `data-agent-confirm` and a
   default-deny `allow` are the contract.
6. **Motion stays ours.** UI SDK transitions are styled with CSS attributes; GSAP remains the owner
   of choreography through `@app/design-system/motion`. We do not import UI SDK's `web.css`; we use
   `layer.css` only, so the app tokens and motion presets stay authoritative.
7. **The agent model is app-owned.** UI SDK exposes component actions, but the app's intent registry
   (`reader.nextPage`, `settings.set`, `library.add`, …) remains the source of truth for what an
   agent may do. The bridge is a transport, not the permission model.

## Consequences

- During the migration there are two headless libraries in the dependency tree. That is deliberate
  and temporary; each family has a named fallback and a removal condition.
- UI SDK beta churn is absorbed in one adapter, not across 68 consumer files.
- The reader route gains a small amount of JavaScript for the pilot; the reader chunk budget is
  measured before and after B0.
- If UI SDK stalls, the adapter is the exit point: keep Base UI behind the same public API and
  remove the adapter dependency.
- The agent bridge gives agents a structured view of UI SDK controls, but only app-approved actions
  are exposed. Private reading data stays out of snapshots by default.

## Alternatives considered

- **Replace Base UI wholesale now.** Rejected: too much blast radius during the reader milestone,
  two popup systems, beta churn, and no parity proof yet.
- **Stay on Base UI only.** Rejected by the owner's direction and by the agent-operability goal.
- **Build our own behavior layer.** Rejected: duplicates tested keyboard/focus work and does not
  give the agent bridge.
- **Use Rune.** Rune is a Rust/GPUI toolkit; it cannot run in the React app. Its token and review
  rules are used as a design checklist instead.
