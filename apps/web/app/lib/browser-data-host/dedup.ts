// Per-port request deduplication for the browser data host (F1). A relay tab re-posts
// the same request every 250 ms until it hears a reply; without this, a slow flush makes
// a non-idempotent procedure run twice. The Worker's ports have separate id spaces, so
// the deduper is created once per attached port and keyed by that port's request id.
export interface ReplyDeduper<T> {
  /**
   * Runs `execute` once per id. A duplicate delivery of an in-flight id shares the same
   * promise; a completed id returns the cached reply. The cache is bounded, so an id
   * older than the bound may execute again (the caller has long stopped retrying).
   */
  run(id: number, execute: () => Promise<T>): Promise<T>;
  /** Completed ids currently retained. Exposed for tests. */
  size(): number;
}

export const DEFAULT_DEDUP_LIMIT = 256;

export function createReplyDeduper<T>(limit = DEFAULT_DEDUP_LIMIT): ReplyDeduper<T> {
  const completed = new Map<number, T>();
  const inFlight = new Map<number, Promise<T>>();

  const remember = (id: number, value: T): T => {
    completed.set(id, value);
    // Map preserves insertion order; drop the oldest completed reply first.
    while (completed.size > limit) {
      const oldest = completed.keys().next().value;
      if (oldest === undefined) break;
      completed.delete(oldest);
    }
    return value;
  };

  return {
    run(id, execute) {
      if (completed.has(id)) {
        return Promise.resolve(completed.get(id) as T);
      }
      const running = inFlight.get(id);
      if (running !== undefined) return running;

      const promise = execute()
        .then((value) => remember(id, value))
        .finally(() => {
          inFlight.delete(id);
        });
      inFlight.set(id, promise);
      return promise;
    },
    size: () => completed.size,
  };
}
