# Handoff — full UI/UX redo (2026-12-11)

## Session stop — 2026-12-11 (read this first)

The working session was stopped on purpose at owner's request. Exact state at stop:

- **All local processes stopped**: production server (port 5319 free) and both cloudflared
  tunnels terminated. No tunnel URL is live. `.output` on disk is the round-3 build
  (pre-gate); rebuild before serving again (§4).
- **Test account deleted**: `manga-owner-test-mxjc7ll4d906d8e6@yopmail.com` removed and
  verified (hosted invitees back to exactly 1: the owner account, status `invited`,
  marker present, never signed in via UI). The owner tested with it successfully on
  2026-12-11 (sign-in, Discover, reader all loaded) before deletion.
- **Merged since the table below was written**: nothing after #568/#569 (both already in
  the table). Main tip at stop: `c064674f`.
- **Still open, in merge order**:
  1. **PR #571** `fix/web-account-gate` @ `22bb94a4` — gate stack tip (web-offline
     alignment committed and pushed after the stop instruction). Delta verdict on the
     previous head `566de200` is **failed** (`mxjcw5nc`: deterministic `web-offline`
     reds + `challenge-smoke:305` races) — superseded by this head. Next session:
     confirm CI green on `22bb94a4` (rerun documented flakes once if needed — shard
     8/8 timeouts and loading-shell paint timing), assign a delta verifier for
     `22bb94a4` (tree identity vs the verified slices + web-offline/challenge-smoke
     spot runs), then merge.
  2. **PR #568** `fix/discover-redesign` @ `c0755de1` — already merged to main as
     `c064674f`; its delta verifier was stopped mid-run with no verdict recorded
     (interim: CI 13/13 on the merged head, blob identity met). Nothing to do.
  3. **PR #575** `fix/otp-email-template` @ `b6057145` — verified live
     (`mxjctisn`, accepted); CI was still running at stop — merge after it goes
     green. Hosted application is still the manual dashboard paste described in
     §5 (not done yet).
  4. **PR #574** (this document) — merge when its CI is green.
  5. **PR #573** dependabot esbuild — unrelated, handle normally.
- **First commands in the new session**: `workit pr status --pr 571`,
  `workit pr status --pr 568`, `workit pr status --pr 575`, then
  `workit fanout status --name mobile-web-gate` and `--name mobile-ux-round3`.
  Verdicts recorded after the stop may exist in the ledger even if their reports
  never reached the old session.

---

Owner verdict after the round-3 retest tunnel: **function works, UI/UX is not acceptable.**
Verbatim complaints: "the components, surfaces, spacing, card sizes — almost all is trash."
Direction: **a full redo of the UI**, built on our glass system, with the character of
modern glass UI kits (glasscn-ui's five surface variants, shadcn-glass-ui's layered tokens —
patterns to adapt into our tokens, never copied code), while keeping every behavioral
guarantee the audits bought (frame-clean transitions, no flashes/loops, contrast ≥ 4.5:1,
44px targets, reduced-motion/transparency degradation).

This document is the complete state: what is merged, what is still pending, how to run and
validate the app, and the redo brief with evidence from the owner's real phone.

---

## 1. Current state

### Merged to `main` (tip `c064674f`)

Mobile audit rounds 1–3 + usage hardening, each slice independently verified on real
Chromium/WebKit engines with frame-sampled specs:

| PR   | Slice                                                                              |
| ---- | ---------------------------------------------------------------------------------- |
| #541 | Stable fallback DB handle (gateway tokens survive cross-tab syncs)                 |
| #542 | Sheet exit frames held (no close-reopen flash)                                     |
| #543 | Invite administration backend (owner CLI + endpoint)                               |
| #544 | Onboarding replay/focus fixes                                                      |
| #545 | Hub routes follow presented matches (no blank outlets)                             |
| #546 | Synchronous theme boot; hardened service-worker updates                            |
| #547 | Cmd+K palette press-time gate (no hidden palette on phones)                        |
| #548 | Discover/reader paint: no skeleton→cards hidden frame                              |
| #549 | Landing entry at `/` for signed-out web visitors                                   |
| #550 | Invite administration UI (Advanced → Invites, owner-only)                          |
| #551 | Theme saves queued while DB opens (reload-loop root cause)                         |
| #552 | Settings frame audit (test-only)                                                   |
| #553 | Search flicker fixes (placeholder refinement, deferred-term)                       |
| #554 | Wizard footer in-flow (no overlap/leak)                                            |
| #555 | IME composing Enter no longer loses focus                                          |
| #556 | Select popup exit-frame hold (no reopen flash)                                     |
| #557 | Landing→onboarding interposed-frame fix                                            |
| #558 | Signed-in Safari gateway race (two-tab rotation re-read)                           |
| #559 | Palette resurrect-after-resize fix                                                 |
| #560 | Notice sheet dismissal content held through exit + focus return                    |
| #561 | Reader chrome ghost/double/reduced-motion fixes + glass sheet transition root fix  |
| #562 | `transition-property: all` banned in lint (token rule + CSS companion)             |
| #563 | Reader spec rest-state sampling stability                                          |
| #564 | Gateway `/health` requires `HEALTH_TOKEN` secret (**deployed live**, see §4)       |
| #565 | Sign-in single-flight guard (no double OTP sends)                                  |
| #566 | Session pipeline: rotation root fix, gateway 401 recovery, typed session-expired   |
| #567 | Settings/Advanced divided lists, 16px cadence (density pass)                       |
| #568 | Discover/Search storefront: segmented tabs, cardless rails, compact sign-in prompt |
| #569 | Glass depth ladder tokens + dark nav contrast fix (4.90:1)                         |

### In flight at handoff time (do not lose these)

1. **PR #571 `fix/web-account-gate`** — the full web sign-in gate (owner decision
   `6d1280f9`): signed-out web users reach only the landing page; Electron exempt.
   Branch tip `566de200`. CI on that tip: 12/13 green, E2E 8/8 red only on
   `web-offline.spec.ts` signed-out flows. A spec-alignment worker is adapting
   `web-offline.spec.ts` on this branch (same pattern as prior alignments: sign in via
   shared fixture, assert gate semantics where the flow is genuinely signed-out).
   Delta verifier for the tip is running. **Merge order: finish that alignment →
   push → CI green (rerun documented flakes once if needed) → merge #571.**
2. **OTP email template slice** (`fix/otp-email-template`, worker `7889d21f` assigned):
   branded React-sourced sign-in code email → rendered HTML at
   `supabase/templates/magic_link.html`, screenshots light/dark. Hosted application is a
   manual dashboard paste (Auth → Email Templates → Magic Link) or Management API with a
   PAT — see §5. The current hosted template is the bare 7-line file; codes deliver fine.
3. **Owner test account (live, do not delete until owner confirms done):**
   `manga-owner-test-mxjc7ll4d906d8e6@yopmail.com` — invited, marker present. Owner used
   it successfully on 2026-12-11 (signed in, Discover + reader loaded). Delete with:
   `node scripts/sync/manage-invites.mjs --hosted remove --email <addr> --confirm <addr>`
   from repo root, then verify list total returns to 1.
4. **Dependabot PR #573** (esbuild bump) — unrelated, owner/CI to handle normally.

### Hosted state (measured)

- Supabase project `njczymadjemeswqrakvw`: one invitee only — the owner account
  (`ma***@passmail.net`, status `invited`, marker present, **never signed in** via UI yet;
  all validation used throwaway accounts). Signup disabled; OTP 6 digits / 600s;
  `rate_limit_email_sent` 4/hour; Resend custom SMTP.
- Resend: the `macbook` key (sending-only) works and is the SMTP credential in practice —
  code emails deliver (screenshot-proven). Read endpoints (`/domains`, `/emails`) 401 for
  sending-only keys; that is expected, not a dead key. Earlier "key invalid" claim was wrong.
- Gateway (Cloudflare Worker `mangaverse-gateway.cpincetti.workers.dev`): **health-token
  gate deployed** (version `656fc8da` + rotated secret). Verify:
  `curl https://mangaverse-gateway.cpincetti.workers.dev/health` → 401 without header;
  with `x-health-token: <secret>` → 200. The secret value is not recorded anywhere by
  design; rotate with `wrangler secret put HEALTH_TOKEN` from `gateway/`.
- Signed-out web usage cost today: ~zero hosted usage (direct provider calls go to
  MangaDex, gateway requires a session token, sync makes no calls signed-out). Sign-in
  attempts by strangers hit Supabase Auth once per submit (no account, no email, no MAU).

---

## 2. The UI/UX redo brief (owner's ask)

### Owner's words (paraphrased only for typos)

> "Works but the UI and UX is trash — the components, surfaces, spacing, card sizes,
> almost all is trash. I need a full redo of the UI… give glass components more character
> like the UI kits built on UI SDK that don't look like shadcn underneath."

Owner screenshots (2026-12-11, iPhone Safari, signed-in test account) — defects to fix,
in order of visibility:

1. **Sign-in card** (Settings → Sync, and the same primitive everywhere): enormous
   padding, oversized type, giant coral buttons, wasted vertical space. The card is
   ~90% of the viewport for four lines of content.
2. **Upload dialog**: body text runs edge-to-edge and is **clipped horizontally**
   (left/right cut off mid-word); the primary action is a full-bleed coral bar whose
   label (the email address) overflows and truncates. Real layout bug, not just taste.
3. **Onboarding step 1**: a tall black band under the Dynamic Island (safe-area/canvas
   mismatch — page background doesn't extend under the notch area correctly).
4. **Discover skeleton**: placeholder blocks are giant rounded rectangles far larger
   than cover cards (screenshot: one huge grey rounded panel dominating the viewport).
5. **Chapter list**: oversized rows, raw provider UUID printed as a subtitle
   (`79aba376-0181-…`), redundant checkmark icons with no labels, huge touch rows with
   tiny text. Provider card above it repeats the same inflated surfaces.
6. **Reader settings sheet**: pill buttons wrap awkwardly per-row with inconsistent
   widths; sheet reads as flat white card, not glass; slider row cramped at bottom.
7. **Global**: buttons/sections/cards all feel uniformly oversized; spacing rhythm is
   loose everywhere (24–32px gaps between everything); surfaces are flat white fills
   with one hairline border — the glass material from #569 exists in tokens but most
   surfaces don't use it or use it timidly.

### Redo principles (binding unless the owner says otherwise)

- **Tokens first, then primitives, then screens.** Fix the spacing/type/size scales in
  `packages/design-system/src/styles/globals.css` + `DESIGN.md` (the design authority —
  update it in the same PRs), then Button/Input/Card/ListRow/Sheet sizes, then screens.
- **Density with air**: compact paddings (cards ~12–16px, not 24–32), section gaps
  12–16px, rows 44–52px, headings sized by role. No arbitrary values — use scale steps.
- **Fewer cards**: lists divided by hairlines on the page background (pattern already
  landed in #567 for Settings); cards reserved for genuinely grouped tools.
- **Glass with character**: build on the #569 ladder (tint/bevel/caustic/rim/shade per
  tier). Shell chrome (tab bar, headers-in-context, sheets, dialogs, palette) should
  read as layered glass; content surfaces stay quiet. Wash stays default-palette-only
  (the `data-wash` rule). Every text-on-glass pairing ≥ 4.5:1 measured from final
  tokens composited over white AND black imagery (method in #569's fix round).
- **Frame-clean is non-negotiable**: every dismissal/transition frame-sampled on
  WebKit + Chromium mobile (sampler idiom in `sheet-link-navigation.spec.ts`,
  `discover-round3.spec.ts`). No reopen flashes, blank outlets, double chrome, or
  content leaking through chrome. Reduced motion resolves to end states instantly.
- **Lint stays at zero**: all rules in `AGENTS.md` §UI Pattern Rules incl.
  `no-transition-all` + `lint/css-conventions.mjs`. Baselines only shrink.
- **UI SDK boundary**: imports only under `packages/design-system/src/behaviors/**`;
  Base UI stays removed (ADR 0002). Public component APIs stay stable unless a slice
  explicitly versions the change.
- **Evidence per slice**: 390px light+dark screenshots before/after + frame specs.
  "Looks tighter" claims without captures will be rejected in review.

### Suggested slice order (tracer bullets, each independently landable)

1. **Tokens & type scale** — spacing steps, card/button/input paddings, heading sizes;
   measure the compound effect on Settings sign-in card + onboarding (the two worst
   screenshots). Small, high-leverage.
2. **Primitives density** — Button sizes, Input height/padding, Card padding variants,
   ListRow padding tones, Sheet padding; keep API, change defaults deliberately.
3. **Shell chrome** — tab bar + More sheet + palette surface treatment (glass ladder in
   anger, safe-area correctness incl. the black-band bug from screenshot 4).
4. **Sign-in/onboarding surfaces** — landing, sign-in form, upload dialog (fix the
   horizontal clipping), wizard steps (keep #554 footer contract).
5. **Discover/Search** — build on #568 anatomy: tighten rails, skeleton geometry
   matching real cards, segmented tabs polish.
6. **Library/detail/chapters** — chapter rows (hide raw UUIDs behind details copy,
   labeled states instead of bare checkmarks), provider card simplification.
7. **Reader chrome + settings sheet** — glass sheet treatment, pill group layout,
   slider row breathing room; reader stage itself stays calm/dark.
8. **Settings/Advanced** — extend #567 density to remaining padded sections
   (`SettingsSection` compact variant is a design-system decision — see §3).

Each slice: branch from current main, frame-sampled spec (reuse sampler idioms),
screenshots in PR body, independent verifier, merge. Fan out 2–3 at a time max;
design tokens slice lands first and others rebase onto it.

---

## 3. Known follow-ups (not started)

- **Library density**: `apps/web/app/features/library/components/LibrarySections.tsx`
  padded cards (Continue reading / Recently updated / Update panel) — owner's Library
  complaint untouched by #567 (ruling `mxib97q1`).
- **`SettingsSection` compact variant**: its `p-6` Card interior is the remaining bulk
  on every settings page (ruling `mxib9bu6`); design-system decision.
- **Forced-refresh wiring for gateway 401s**: production replacement lookup is a re-read,
  not a server refresh (ruling `mxib4e5z` in #566). Files: `sync-scheduler.ts`,
  `local-db-provider.tsx`, `features/sync/actions.ts`, db host procedures tuple.
- **Server-verified session hint** for signed-in hard loads (today: neutral surface
  until DB boots). Cookie can only be a hint; DB stays authoritative.
- **Cross-tab sign-out staleness**: other tab's scheduler pauses but its overview query
  isn't invalidated (`refetchOnWindowFocus: false`) — gate can stay open in tab B until
  reload. `pageshow`/bfcache re-check also unwired (verifier residuals on #571).
- **WebKit CI coverage**: stock `webkit-mobile` project only matches `challenge-smoke`;
  most specs launch WebKit internally or via scratch overlays. Committing a real
  `webkit-mobile` testMatch expansion is a separate slice.
- **Shard budget**: E2E job timeout raised 15→30m in #571's branch; watch shard times.
- **Docs alignment**: `docs/SPEC.md` local-first sign-in copy vs the new full gate;
  `challenge-matrix.md` signed-out rows updated in #568 branch — recheck after gate lands.

---

## 4. How to run and validate (exact recipes)

Environment traps: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `GATEWAY_URL` are **Vite
build-time inlines**. Export them from `.env.local` (names in §6) before building or
the bundle silently points at fake hosts.

```sh
# from repo root
export SUPABASE_URL=$(sed -n 's/^SUPABASE_URL=//p' .env.local)
export SUPABASE_ANON_KEY=$(sed -n 's/^SUPABASE_ANON_KEY=//p' .env.local)
export GATEWAY_URL=https://mangaverse-gateway.cpincetti.workers.dev
pnpm build                                   # packages dist must be fresh
pnpm --filter @app/web build                 # forced web rebuild (turbo may cache)
# serve production build:
#   cd apps/web && PORT=5319 node .output/server/index.mjs   (background)
# expose: cloudflared tunnel --url http://127.0.0.1:5319 --no-autoupdate  (background)
```

- Production E2E serves `packages/*/dist` via `playwright.production.config.ts`
  (`node e2e-production/serve-production.mjs`, pinned `E2E_PORT` per run). Rebuild
  packages after editing package sources or results go stale.
- Throwaway validation account recipe (used for signed-in tunnel proofs): invite via
  `node scripts/sync/manage-invites.mjs --hosted invite --no-send --email <addr>`,
  set a password via Admin API, password-grant a session in-memory, then drive the real
  sign-in UI with Playwright route-intercepting `/auth/v1/otp` (200 `{}`) and
  `/auth/v1/verify` (real session JSON) — the app then reads the real account generation
  and stores the session itself. Delete after: `... remove --email <addr> --confirm <addr>`,
  verify list total back to 1. **Never print tokens/codes; never commit `.env.local`.**
- Owner's real login: landing → Sign in if invited → owner email (`ma***@passmail.net`)
  → code from inbox (Resend SMTP, `macbook` key, domain verified — delivery proven).

---

## 5. Remaining ops items

- **OTP email template** (slice in flight): React-sourced branded template rendered to
  `supabase/templates/magic_link.html`. To apply on hosted: Supabase dashboard →
  Authentication → Email Templates → Magic Link → paste the committed HTML → Save
  (or `supabase config push` if your CLI is linked). Verify by requesting a code and
  viewing the received mail. Local dev already points there via `supabase/config.jsonc`.
- **Gateway health secret**: deployed and live-verified (401 no-token / 200 with-token).
  The value exists only as a Worker secret; hosts that ping `/health` must send
  `x-health-token`. Rotate anytime with `npx wrangler secret put HEALTH_TOKEN` in
  `gateway/` (no redeploy needed).
- **Dependabot #573** (esbuild): unrelated; CI will exercise it.

---

## 6. Reference

- Design authority: `DESIGN.md` (read first). Package boundaries + lint rules:
  `AGENTS.md`. Overhaul specs/order: `docs/overhaul/spec.md`, `roadmap.md`, `handoff.md`.
- Decisions: `6d1280f9` full web gate; `78e75e0d` signed-out/expired prompt states;
  `4a1e6d65` UX pass directive. Rulings cited inline are in the workit ledger.
- Env names (values live only in gitignored `.env.local` on the owner's Mac):
  `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`,
  `SUPABASE_DB_PASSWORD`.
- Worktrees from these rounds live under `~/.local/state/workit/worktrees/mangaverse/`;
  prune with `workit gc --worktrees --apply` once their branches are merged.
