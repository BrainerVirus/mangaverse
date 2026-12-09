/**
 * Worker entry point. `wrangler dev` (local workerd) and `wrangler deploy` both
 * load this module.
 *
 * The gateway keeps its counters and caches in module scope, which is one
 * isolate's lifetime: limits are honest per-isolate figures (see README).
 */
import { createGateway, type GatewayEnv } from './gateway.ts';

let instance: ReturnType<typeof createGateway> | undefined;
let instanceEnv: GatewayEnv | undefined;

export default {
  async fetch(request: Request, env: GatewayEnv): Promise<Response> {
    // `env` is stable per isolate; recreate only if a local harness swaps it.
    if (instance === undefined || instanceEnv !== env) {
      instance = createGateway(env, {
        // Host and status only: never a URL, query or token.
        log: (event) => console.log(JSON.stringify(event)),
      });
      instanceEnv = env;
    }
    return instance.handle(request);
  },
};
