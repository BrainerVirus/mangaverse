import type { UiAgent } from '@app/design-system/behaviors';

declare global {
  var mangaverseE2E: boolean | undefined;
  var mangaverseAgent: UiAgent | undefined;
}

/**
 * The agent bridge is a development and E2E tool until the app has an explicit
 * permission model for external agents. It is loaded lazily, only in dev or when
 * the E2E harness opts in, so production does not pay for the agent bundle and
 * does not expose a bridge. No WebMCP registration: a browser agent must go
 * through the app's own approval surface later.
 */
const e2e = globalThis.mangaverseE2E === true;

if (import.meta.env.DEV || e2e) {
  void import('@app/design-system/behaviors').then(({ createUiAgentBridge }) => {
    globalThis.mangaverseAgent = createUiAgentBridge({
      // Actions marked for a person stay denied until the app has a confirmation
      // surface; everything else is a local, reversible test action.
      allow: (step) => step.confirm === undefined,
    });
  });
}
