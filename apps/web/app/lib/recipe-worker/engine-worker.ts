import { createRecipeWorkerRuntime } from '@app/extensions-sdk/recipe';

/**
 * The shipped, app-owned recipe interpreter (S7, proposal §4 "Isolation").
 *
 * It is a regular module Worker, not a sandbox for downloaded JavaScript. The
 * only capability it has is the typed RPC channel: its requests become bounded
 * intents for the host, which owns the gate, transport and every credential.
 * There is deliberately no `fetch`, no dynamic `import()` and no storage API in
 * this entry.
 */

const scope = self as unknown as {
  postMessage: (message: unknown) => void;
  addEventListener: (type: 'message', listener: (event: MessageEvent<unknown>) => void) => void;
  removeEventListener: (type: 'message', listener: (event: MessageEvent<unknown>) => void) => void;
  close: () => void;
};

const runtime = createRecipeWorkerRuntime({
  port: {
    post: (message) => scope.postMessage(message),
    subscribe: (handler) => {
      const listener = (event: MessageEvent<unknown>): void => handler(event.data);
      scope.addEventListener('message', listener);
      return () => scope.removeEventListener('message', listener);
    },
    close: () => scope.close(),
  },
});

self.addEventListener('unhandledrejection', (event) => {
  event.preventDefault();
  runtime.dispose();
});
