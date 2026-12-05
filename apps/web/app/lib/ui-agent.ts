import { createUiAgentBridge, type UiAgent } from '@app/design-system/behaviors';

declare global {
  var mangaverseE2E: boolean | undefined;
  var mangaverseAgent: UiAgent | undefined;
}

/**
 * The agent bridge is a development and E2E tool until the app has an explicit
 * permission model for external agents. It is created before the first render
 * so it sees every UI SDK control as it mounts, but it is only exposed on
 * `window` in dev or when the E2E harness opts in. No WebMCP registration:
 * a browser agent must go through the app's own approval surface later.
 */
const e2e = globalThis.mangaverseE2E === true;

const enabled = import.meta.env.DEV || e2e;

const uiAgent: UiAgent | null = enabled
  ? createUiAgentBridge({
      // Actions marked for a person stay denied until the app has a confirmation
      // surface; everything else is a local, reversible test action.
      allow: (step) => step.confirm === undefined,
    })
  : null;

if (uiAgent !== null) {
  globalThis.mangaverseAgent = uiAgent;
}
