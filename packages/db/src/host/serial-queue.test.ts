import { describe, expect, it } from 'vitest';
import { createSerialQueue } from './serial-queue.js';

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('serial queue', () => {
  it('runs one task at a time, in order, and goes on after one that fails', async () => {
    const queue = createSerialQueue();
    const log: string[] = [];
    const task = (name: string) => async () => {
      log.push(`${name} starts`);
      await settle();
      log.push(`${name} ends`);
    };
    const first = queue.run(task('a'));
    const failed = queue.run(() => Promise.reject(new Error('broken')));
    const last = queue.run(task('b'));
    await expect(failed).rejects.toThrow('broken');
    await Promise.all([first, last]);
    expect(log).toEqual(['a starts', 'a ends', 'b starts', 'b ends']);
  });

  it('lets others in only while a task waits off the queue', async () => {
    const queue = createSerialQueue();
    const network = deferred<string>();
    const slow = deferred<void>();
    const log: string[] = [];
    const pass = queue.run(async (offQueue) => {
      log.push('pass asks');
      const answer = await offQueue(() => network.promise);
      log.push(`pass has ${answer}`);
      await settle();
      log.push('pass ends');
    });
    const other = queue.run(async () => {
      log.push('other starts');
      await slow.promise;
      log.push('other ends');
    });
    await settle();
    // The answer is here, but the pass waits until the other task is done.
    network.resolve('answer');
    await settle();
    expect(log).toEqual(['pass asks', 'other starts']);
    slow.resolve();
    const last = queue.run(async () => {
      log.push('last');
    });
    await Promise.all([pass, other, last]);
    expect(log).toEqual([
      'pass asks',
      'other starts',
      'other ends',
      'pass has answer',
      'pass ends',
      'last',
    ]);
  });

  it('takes its turn again after a wait that failed, and is idle only when all is done', async () => {
    const queue = createSerialQueue();
    const network = deferred<never>();
    let idle = false;
    const pass = queue.run((offQueue) => offQueue(() => network.promise).catch(() => 'offline'));
    const waiting = queue.idle().then(() => {
      idle = true;
    });
    await settle();
    expect(idle).toBe(false);
    network.reject(new Error('down'));
    expect(await pass).toBe('offline');
    await waiting;
  });
});
