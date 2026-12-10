import { describe, expect, it } from 'vitest';
import {
  adoptServerClock,
  advanceHlc,
  calibratedNowMs,
  clampHlc,
  compareHlc,
  compareHlcOrder,
  encodeHlc,
  HLC_MAX_SERVER_OFFSET_MS,
  parseHlc,
  resolveServerOffset,
} from './hlc.js';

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

  it('rolls the counter into the next millisecond when it overflows', () => {
    const clock = advanceHlc(encodeHlc(5000, 999_999), 4000);
    expect(clock.wallMs).toBe(5001);
    expect(clock.counter).toBe(0);
    expect(compareHlc(clock.hlc, encodeHlc(5000, 999_999))).toBeGreaterThan(0);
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

  it('adopts a bounded offset only when the device clock is behind the server', () => {
    const local = 1_000_000;
    const hour = 60 * 60 * 1000;
    expect(resolveServerOffset(local, local + hour)).toBe(hour);
    // Ahead of or level with the server: no pull-back (the server clamps, D1).
    expect(resolveServerOffset(local, local - hour)).toBe(0);
    expect(resolveServerOffset(local, local)).toBe(0);
    // An absurd response cannot poison the clock far into the future.
    expect(resolveServerOffset(local, local + HLC_MAX_SERVER_OFFSET_MS + 1)).toBe(0);
    expect(resolveServerOffset(local, Number.NaN)).toBe(0);
    expect(resolveServerOffset(Number.NaN, local)).toBe(0);
  });

  it('calibrates a behind clock forward without ever moving it back', () => {
    const local = 1_000_000;
    const hour = 60 * 60 * 1000;
    expect(calibratedNowMs(local, hour)).toBe(local + hour);
    // No offset, an ahead offset, or a corrupt value leaves the local clock alone.
    expect(calibratedNowMs(local, null)).toBe(local);
    expect(calibratedNowMs(local, undefined)).toBe(local);
    expect(calibratedNowMs(local, 0)).toBe(local);
    expect(calibratedNowMs(local, -hour)).toBe(local);
    expect(calibratedNowMs(local, Number.NaN)).toBe(local);
    // A poisoned persisted offset is capped, never applied whole.
    expect(calibratedNowMs(local, HLC_MAX_SERVER_OFFSET_MS * 100)).toBe(
      local + HLC_MAX_SERVER_OFFSET_MS,
    );
  });

  it('breaks an equal HLC by device id like the server (hlc, device) merge', () => {
    const clock = encodeHlc(9000, 2);
    const low = '00000000-0000-4000-8000-000000000000';
    const high = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    expect(compareHlcOrder(clock, low, clock, high)).toBeLessThan(0);
    expect(compareHlcOrder(clock, high, clock, low)).toBeGreaterThan(0);
    expect(compareHlcOrder(clock, low, clock, low)).toBe(0);
    // A later clock still wins regardless of device.
    expect(compareHlcOrder(encodeHlc(9001, 0), low, clock, high)).toBeGreaterThan(0);
  });
});
