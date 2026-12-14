/**
 * Worker entry point. `wrangler dev` (local workerd) and `wrangler deploy` both
 * load this module.
 *
 * The gateway keeps auth/JWKS/marker caches per isolate (bounded as in S4/S5),
 * but every quota counter lives in the one named `QuotaDurableObject` so
 * multiple isolates share exact account/site/daily budgets. A missing or
 * failing binding fails closed in the gateway.
 */
import { createGateway, type GatewayEnv } from './gateway.ts';
import { QuotaDurableObject } from './quota-do.ts';

export { QuotaDurableObject };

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
