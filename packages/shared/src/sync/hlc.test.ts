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

  it('clamps encoding inputs: negative wall and counter floor at 0, fractions truncate, counter caps', () => {
    expect(encodeHlc(-5000, -3)).toBe('0000000000000000-000000');
    expect(encodeHlc(1500.9, 2.9)).toBe('0000000000001500-000002');
    expect(encodeHlc(1000, 5_000_000)).toBe('0000000000001000-999999');
    expect(parseHlc(encodeHlc(0, 999_999))).toEqual({ wallMs: 0, counter: 999_999 });
  });

  it.each([
    '',
    'not-a-clock',
    '000000000000100-000001',
    '00000000000001000-000001',
    '0000000000001000-00001',
    '0000000000001000-0000001',
    '0000000000001000_000001',
    '0000000000001000-00000a',
    ' 0000000000001000-000001',
    '0000000000001000-000001 ',
  ])('rejects the malformed HLC %j', (value) => {
    expect(parseHlc(value)).toBeUndefined();
  });

  it('falls back to lexical order when either side will not parse', () => {
    expect(compareHlc('aaa', 'bbb')).toBeLessThan(0);
    expect(compareHlc('bbb', 'aaa')).toBeGreaterThan(0);
    expect(compareHlc('same', 'same')).toBe(0);
    expect(compareHlc(encodeHlc(1000, 0), encodeHlc(1000, 0))).toBe(0);
    // One malformed side: raw strings decide, so 'z...' loses to a canonical '0...'.
    expect(compareHlc('zzz', encodeHlc(1000, 0))).toBeGreaterThan(0);
    expect(compareHlc(encodeHlc(1000, 0), 'zzz')).toBeLessThan(0);
  });

  it('restarts from a malformed or absent previous clock', () => {
    expect(advanceHlc('garbage', 1500.9)).toEqual({
      hlc: encodeHlc(1500, 0),
      wallMs: 1500,
      counter: 0,
    });
    expect(advanceHlc(undefined, 2000).counter).toBe(0);
    expect(advanceHlc('', -10)).toEqual({
      hlc: encodeHlc(0, 0),
      wallMs: 0,
      counter: 0,
    });
  });

  it('clamps with a custom window and leaves malformed or in-window clocks untouched', () => {
    expect(clampHlc('nonsense', 1000)).toBe('nonsense');
    // Exactly at the ceiling stays; one millisecond past it clamps to the ceiling.
    // (The default window is five minutes, so the ceiling here is 1_300_000.)
    expect(clampHlc(encodeHlc(1_300_000, 4), 1_000_000)).toBe(encodeHlc(1_300_000, 4));
    expect(clampHlc(encodeHlc(1_300_001, 4), 1_000_000)).toBe(encodeHlc(1_300_000, 4));
    expect(clampHlc(encodeHlc(5000, 1), 1000, 0)).toBe(encodeHlc(1000, 1));
    expect(clampHlc(encodeHlc(5000, 1), 1000, 10_000)).toBe(encodeHlc(5000, 1));
  });

  it('adopts the server time when there is no local clock and nothing was returned', () => {
    const adopted = adoptServerClock(null, 2000, []);
    // Reference is the server time at counter 0; advancing at the same wall bumps it.
    expect(adopted).toEqual({ hlc: encodeHlc(2000, 1), wallMs: 2000, counter: 1 });
    const fromMalformedLast = adoptServerClock('garbage', 3000, []);
    expect(fromMalformedLast.wallMs).toBe(3000);
  });

  it('ignores malformed returned HLCs instead of adopting them', () => {
    const adopted = adoptServerClock(encodeHlc(1000, 2), 1500, ['junk', '', '0001-1']);
    expect(adopted.wallMs).toBe(1500);
    expect(adopted.counter).toBe(1);
  });

  it('keeps the local clock when it is ahead of the server and every returned HLC', () => {
    const adopted = adoptServerClock(encodeHlc(9000, 3), 2000, [encodeHlc(3000, 9)]);
    expect(adopted).toEqual({ hlc: encodeHlc(9000, 4), wallMs: 9000, counter: 4 });
  });

  it('prefers a later wall over a higher counter, and a higher counter on the same wall', () => {
    const laterWall = adoptServerClock(encodeHlc(1000, 999), 500, [encodeHlc(2000, 0)]);
    expect(laterWall.wallMs).toBe(2000);
    expect(laterWall.counter).toBe(1);
    const sameWallHigherCounter = adoptServerClock(encodeHlc(1000, 1), 500, [encodeHlc(1000, 5)]);
    expect(sameWallHigherCounter).toEqual({
      hlc: encodeHlc(1000, 6),
      wallMs: 1000,
      counter: 6,
    });
    // A lower counter on the winning wall does not replace the reference.
    const sameWallLowerCounter = adoptServerClock(encodeHlc(1000, 7), 500, [encodeHlc(1000, 5)]);
    expect(sameWallLowerCounter.counter).toBe(8);
  });

  it('resolves a fractional server offset by truncating, and caps a non-finite local base at 0', () => {
    expect(resolveServerOffset(1000, 2500.9)).toBe(1500);
    expect(resolveServerOffset(1000, 1000 + HLC_MAX_SERVER_OFFSET_MS)).toBe(
      HLC_MAX_SERVER_OFFSET_MS,
    );
    expect(calibratedNowMs(Number.NaN, 500)).toBe(500);
    expect(calibratedNowMs(1000.5, 2500.9)).toBe(3500.5);
    expect(calibratedNowMs(1000, Number.POSITIVE_INFINITY)).toBe(1000);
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
