import { createAgent } from '@ui-sdk/react/agent';

/** The bridge handle, kept opaque so app code does not import UI SDK types. */
export type UiAgent = ReturnType<typeof createAgent>;

/**
 * Creates the UI SDK agent bridge. This is the only design-system module that
 * imports the agent entry; app code calls this factory and decides whether to
 * expose the bridge. No WebMCP registration happens here.
 */
export function createUiAgentBridge(options?: Parameters<typeof createAgent>[0]): UiAgent {
  return createAgent(options);
}
