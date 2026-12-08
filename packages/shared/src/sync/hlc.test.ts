import { describe, expect, it } from 'vitest';
import { adoptServerClock, advanceHlc, clampHlc, compareHlc, encodeHlc, parseHlc } from './hlc.js';

describe('HLC', () => {
  it('encodes and parses canonical text', () => {
    expect(encodeHlc(1_767_000_000_000, 3)).toBe('0001767000000000-000003');
    expect(parseHlc('0001767000000000-000003')).toEqual({
      wallMs: 1_767_000_000_000,
      counter: 3,
    });
    expect(parseHlc('not-a-clock')).toBeUndefined();
  });

  it('lexical order equals clock order', () => {
    expect(compareHlc(encodeHlc(100, 0), encodeHlc(100, 1))).toBeLessThan(0);
    expect(compareHlc(encodeHlc(101, 0), encodeHlc(100, 9))).toBeGreaterThan(0);
  });

  it('advances monotonically within one millisecond (counter tiebreak)', () => {
    const first = advanceHlc(null, 1000);
    expect(first.hlc).toBe(encodeHlc(1000, 0));
    const second = advanceHlc(first.hlc, 1000);
    expect(second.counter).toBe(1);
    expect(compareHlc(second.hlc, first.hlc)).toBeGreaterThan(0);
    // A later wall time restarts the counter.
    const third = advanceHlc(second.hlc, 1001);
    expect(third).toEqual({ hlc: encodeHlc(1001, 0), wallMs: 1001, counter: 0 });
  });

  it('never moves backwards for an earlier wall clock', () => {
    const clock = advanceHlc(encodeHlc(5000, 2), 4000);
    expect(clock.wallMs).toBe(5000);
    expect(clock.counter).toBe(3);
  });

  it('clamps a clock more than five minutes ahead of the server', () => {
    const serverNow = 1_000_000;
    const ahead = encodeHlc(serverNow + 6 * 60 * 1000, 7);
    expect(clampHlc(ahead, serverNow)).toBe(encodeHlc(serverNow + 5 * 60 * 1000, 7));
    // A clock behind or within the window is untouched.
    expect(clampHlc(encodeHlc(serverNow - 1000, 0), serverNow)).toBe(
      encodeHlc(serverNow - 1000, 0),
    );
    expect(clampHlc(encodeHlc(serverNow + 60 * 1000, 0), serverNow)).toBe(
      encodeHlc(serverNow + 60 * 1000, 0),
    );
  });

  it('adopts the greatest of local, server time and returned HLCs', () => {
    const adopted = adoptServerClock(encodeHlc(1000, 0), 2000, [encodeHlc(2500, 4)]);
    expect(parseHlc(adopted.hlc)?.wallMs).toBe(2500);
    expect(parseHlc(adopted.hlc)?.counter).toBeGreaterThan(4);
  });
});
