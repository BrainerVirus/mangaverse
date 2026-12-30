import { describe, expect, it } from 'vitest';
import type { PrefetchPageOutcome } from '@app/cache';

import { createPrefetchMemory } from './prefetch-memory.js';

type Failure = Extract<PrefetchPageOutcome, { status: 'failed' }>['failure'];
const failed = (extra: Partial<Failure> = {}): PrefetchPageOutcome => ({
  status: 'failed',
  failure: { code: 'network', message: 'The page could not be downloaded.', ...extra },
});
const fetched = (byteSize = 1): PrefetchPageOutcome => ({ status: 'fetched', byteSize });

function setup() {
  let time = 1_000_000;
  const memory = createPrefetchMemory(() => time);
  return { memory, wait: (ms: number) => (time += ms) };
}

describe('prefetch memory', () => {
  it('Given a page that failed, Then it rests, longer after each failure, and a page that came may be asked again', () => {
    const { memory, wait } = setup();
    memory.note(3, failed());
    expect([memory.mayAsk(3), memory.mayAsk(4)]).toEqual([false, true]);
    wait(5_000);
    expect(memory.mayAsk(3)).toBe(true);
    memory.note(3, failed());
    wait(5_000);
    expect(memory.mayAsk(3)).toBe(false);
    wait(15_000);
    expect(memory.mayAsk(3)).toBe(true);
    memory.note(3, fetched());
    memory.note(3, failed());
    wait(5_000);
    expect(memory.mayAsk(3)).toBe(true);
  });

  it('Given pages the source does not have, Then they are never asked for again and the source is not down', () => {
    const { memory, wait } = setup();
    for (const page of [1, 2, 3, 4, 5]) memory.note(page, failed({ gone: true }));
    expect(memory.sourceDown()).toBe(false);
    wait(24 * 60 * 60_000);
    expect(memory.mayAsk(1)).toBe(false);
  });

  it('Given three failures in a row, Then the source counts as down for a while, and one page that loads ends it', () => {
    const { memory, wait } = setup();
    memory.note(1, failed());
    memory.note(2, failed());
    memory.note(3, fetched());
    memory.note(4, failed());
    memory.note(5, failed());
    expect(memory.sourceDown()).toBe(false);
    memory.note(6, failed());
    expect(memory.sourceDown()).toBe(true);
    wait(5_000);
    expect(memory.sourceDown()).toBe(false);
    for (const page of [7, 8, 9]) memory.note(page, failed());
    wait(5_000);
    expect(memory.sourceDown()).toBe(true);
    memory.note(1, fetched());
    expect(memory.sourceDown()).toBe(false);
  });

  it('Given cancelled or rate-limited pages, Then nothing is held against them', () => {
    const { memory } = setup();
    for (const page of [1, 2, 3]) memory.note(page, failed({ cancelled: true }));
    for (const page of [4, 5, 6]) memory.note(page, failed({ rateLimited: true }));
    expect(memory.sourceDown()).toBe(false);
    expect([1, 4].map(memory.mayAsk)).toEqual([true, true]);
  });

  it('counts what was downloaded, not what was already here', () => {
    const { memory } = setup();
    memory.note(1, fetched(30));
    memory.note(2, { status: 'cached', byteSize: 500 });
    memory.note(3, fetched(12));
    expect(memory.downloadedBytes()).toBe(42);
  });
});
