/**
 * Lets other calls run while `wait` is pending, then resolves once it is this call's turn
 * again. Only for waiting: `wait` itself must not touch the database.
 */
export type OffQueue = <T>(wait: () => Promise<T>) => Promise<T>;

/** For a caller that has no queue to leave. */
export const stayInQueue: OffQueue = (wait) => wait();

export interface SerialQueue {
  /** Runs `task` after everything queued before it. Its failure stops only itself. */
  run<T>(task: (offQueue: OffQueue) => Promise<T>): Promise<T>;
  /** Resolves once every task queued so far is done, those waiting off the queue included. */
  idle(): Promise<void>;
}

/**
 * One task at a time, in arrival order. Both data hosts answer through one, so an async
 * repository never interleaves with another call. A task that waits for the network may
 * leave with `offQueue`: what it does between two waits is still never interleaved.
 */
export function createSerialQueue(): SerialQueue {
  let tail: Promise<void> = Promise.resolve();
  const unfinished = new Set<Promise<unknown>>();

  /** Resolves with the function that ends this turn. */
  const takeTurn = (): Promise<() => void> => {
    const previous = tail;
    let endTurn = () => {};
    tail = new Promise<void>((resolve) => {
      endTurn = resolve;
    });
    return previous.then(() => endTurn);
  };

  return {
    run(task) {
      const done = takeTurn().then((firstEnd) => {
        let endTurn = firstEnd;
        const offQueue: OffQueue = (wait) => {
          endTurn();
          return wait().finally(async () => {
            endTurn = await takeTurn();
          });
        };
        return Promise.resolve()
          .then(() => task(offQueue))
          .finally(() => endTurn());
      });
      const settled = done.then(
        () => undefined,
        () => undefined,
      );
      unfinished.add(settled);
      void settled.then(() => unfinished.delete(settled));
      return done;
    },
    idle: () => Promise.all(unfinished).then(() => undefined),
  };
}
