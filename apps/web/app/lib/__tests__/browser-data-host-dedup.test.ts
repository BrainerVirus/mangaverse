import { describe, expect, it } from 'vitest';
import { createReplyDeduper } from '../browser-data-host/dedup.js';

function gate(): { wait: Promise<void>; release: () => void } {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

describe('browser data host request dedup', () => {
  it('Given a slow non-idempotent request delivered twice, When both deliveries run, Then it executes once and both get the same reply', async () => {
    const deduper = createReplyDeduper<string>();
    const pending = gate();
    let executions = 0;
    const execute = async (): Promise<string> => {
      executions += 1;
      await pending.wait;
      return 'reply';
    };

    // The first delivery is still flushing when the relay's 250 ms retry arrives.
    const first = deduper.run(7, execute);
    const second = deduper.run(7, execute);
    pending.release();

    expect(await Promise.all([first, second])).toEqual(['reply', 'reply']);
    expect(executions).toBe(1);

    // A later re-post of the completed id also returns the cached reply.
    expect(await deduper.run(7, execute)).toBe('reply');
    expect(executions).toBe(1);
  });

  it('Given a failed execution, When the same id is delivered again, Then it may execute again', async () => {
    const deduper = createReplyDeduper<string>();
    let executions = 0;
    const execute = async (): Promise<string> => {
      executions += 1;
      if (executions === 1) throw new Error('flush failed');
      return 'recovered';
    };

    await expect(deduper.run(9, execute)).rejects.toThrow('flush failed');
    expect(await deduper.run(9, execute)).toBe('recovered');
    expect(executions).toBe(2);
  });

  it('Given more completed ids than the bound, When the oldest is delivered again, Then the cache no longer holds it', async () => {
    const deduper = createReplyDeduper<number>(2);
    let executions = 0;
    const execute = (value: number) => async (): Promise<number> => {
      executions += 1;
      return value;
    };

    await deduper.run(1, execute(1));
    await deduper.run(2, execute(2));
    expect(deduper.size()).toBe(2);
    await deduper.run(3, execute(3));
    expect(deduper.size()).toBe(2);
    await deduper.run(1, execute(1));
    expect(executions).toBe(4);
  });
});
