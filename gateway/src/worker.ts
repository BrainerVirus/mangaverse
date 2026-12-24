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

/** Where an error was thrown, without its message, which can quote a URL. */
function stackFrames(error: unknown): readonly string[] {
  const lines = error instanceof Error ? (error.stack ?? '').split('\n') : [];
  return lines.filter((line) => /^\s+at .*:\d+:\d+\)?$/.test(line)).slice(0, 8);
}

export default {
  async fetch(request: Request, env: GatewayEnv): Promise<Response> {
    // `env` is stable per isolate; recreate only if a local harness swaps it.
    if (instance === undefined || instanceEnv !== env) {
      instance = createGateway(env, {
        // Never a URL, title, search, token or account id (test/request-privacy.test.mjs).
        log: (event) => console.log(JSON.stringify(event)),
      });
      instanceEnv = env;
    }
    try {
      return await instance.handle(request);
    } catch (error) {
      // Left uncaught, Cloudflare would store the message.
      const name = error instanceof Error ? error.name : 'unknown';
      console.log(JSON.stringify({ event: 'unhandled', name, stack: stackFrames(error) }));
      return Response.json({ error: 'internal_error' }, { status: 500 });
    }
  },
};
