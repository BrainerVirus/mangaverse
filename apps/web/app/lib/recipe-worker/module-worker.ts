import type { RecipeWorkerTransport } from '@app/extensions';

/**
 * The real transport: a separately served module Worker (S7, proposal §4
 * "Isolation"). Vite emits the entry as its own chunk; production CSP allows
 * `worker-src 'self'` only, in both the served shell and Electron (S7b), and
 * the chunk response itself carries a deny-connections worker policy.
 *
 * There is no inline fallback. If this environment cannot create the worker,
 * the host fails closed with `extensions.recipe.rpc.worker_unavailable` rather
 * than parsing a provider document on the UI thread.
 */
export function createModuleRecipeWorker(): RecipeWorkerTransport {
  if (typeof Worker === 'undefined') {
    throw new Error('Module workers are not available in this environment.');
  }
  const worker = new Worker(new URL('./engine-worker.ts', import.meta.url), {
    type: 'module',
    name: 'mangaverse-recipe-runtime',
  });
  return {
    post: (message) => {
      worker.postMessage(message);
    },
    subscribe: (handler) => {
      const listener = (event: MessageEvent<unknown>): void => {
        handler(event.data);
      };
      worker.addEventListener('message', listener);
      return () => worker.removeEventListener('message', listener);
    },
    terminate: () => worker.terminate(),
  };
}
