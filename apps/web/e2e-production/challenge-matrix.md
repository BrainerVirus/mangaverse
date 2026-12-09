# Adversarial three-engine sweep (#492)

`apps/web/e2e-production/challenge-*.spec.ts` drives the production build
(`pnpm build` + `pnpm start`, with the E2E Supabase/gateway stub env from
`playwright.production.config.ts`) and attacks the flows the owner exercises by
hand. Every spec ends with an idle stability watch: after a quiet settle, a
15–20 s window with zero document navigations, zero provider requests, zero page
errors and zero console errors (provider resource errors are counted separately
and may only be declared, never blanket-ignored).

## Engines and projects

| Project           | Engine                      | Profile                                         | Specs                       |
| ----------------- | --------------------------- | ----------------------------------------------- | --------------------------- |
| `chromium`        | Chromium (desktop)          | 1280×720                                        | every `challenge-*.spec.ts` |
| `chromium-mobile` | Chromium (Pixel 7)          | 412×915, mobile, touch                          | every `challenge-*.spec.ts` |
| `webkit-mobile`   | WebKit (iPhone 14 Pro)      | 393×852, mobile, touch, service workers blocked | `challenge-smoke.spec.ts`   |
| `firefox`         | Firefox (desktop)           | 1280×720                                        | `challenge-smoke.spec.ts`   |
| `firefox-mobile`  | Firefox with phone viewport | 390×844, touch (no `isMobile` in Firefox)       | `challenge-smoke.spec.ts`   |

### WebKit/Firefox limits (proven in this sweep)

- Playwright WebKit cannot open an OPFS sync access handle inside a Worker on
  this host (`sync-access-failed: The operation failed for an unknown transient
  reason`), so the app correctly falls back to sql.js there. Real iOS Safari
  16.4+ takes the Worker path; that path is asserted on Chromium and Firefox.
- Once a service worker controls the page, Playwright WebKit does not route the
  app's provider `fetch` through `page.route` (it reaches the real network and
  gets a 403). The WebKit project therefore sets `serviceWorkers: 'block'`; the
  provider/shell/reader flows run on the fallback, and offline/service-worker
  behaviour is asserted on Chromium only.
- Firefox has no `isMobile` emulation in Playwright; the mobile project changes
  the viewport and touch flag only.

## Flow × engine matrix

| Flow (spec)                                                                         | chromium | chromium-mobile | webkit-mobile | firefox | firefox-mobile |
| ----------------------------------------------------------------------------------- | -------- | --------------- | ------------- | ------- | -------------- |
| First run, guidance, shell 390/320 (`challenge-smoke`)                              | yes      | yes             | yes           | yes     | yes            |
| Signed-out 403 discover, Retry once (`challenge-smoke`)                             | yes      | yes             | yes           | yes     | yes            |
| Reader turn/resize/resume (`challenge-smoke`)                                       | yes      | yes             | yes           | yes     | yes            |
| Discover fixture + detail save (`challenge-discover`)                               | yes      | yes             | —             | —       | —              |
| More sheet, dark mode, diagnostics export, backup export (`challenge-shell`)        | yes      | yes             | —             | —       | —              |
| Browser restart, tab takeover, offline library, offline download (`challenge-data`) | yes      | yes             | —             | —       | —              |
| OTP happy/wrong-code (`challenge-sync`)                                             | yes      | yes             | —             | —       | —              |
| Returning-profile focus churn (#491 probe, `challenge-loop`)                        | yes      | yes             | —             | —       | —              |

## Host mode

The browser data host exposes `globalThis.__mangaverseDataHost` (`owner` /
`relay`, absent on the sql.js fallback). Specs assert `owner` wherever the
behaviour depends on the Worker host (offline reload, downloaded reader,
restart) and report the role for the rest. On Playwright WebKit the smoke asserts
the documented fallback (`null`); the sync spec runs on the deliberate
`localQuickOnboarding` fallback and asserts the role is absent.
