/**
 * Hybrid logical clock helpers for cross-device sync (docs/overhaul/08-sync.md, S6).
 *
 * The canonical text is 16 zero-padded epoch milliseconds, a hyphen, then a 6-digit
 * counter (`0000017670000000-000000`), so lexical order equals clock order. The
 * server clamps a wall clock more than five minutes ahead of its own and returns the
 * stored value; clients adopt the returned value to calibrate.
 *
 * Everything here is pure so it can be unit tested without a database and shared by
 * the local outbox and the push/pull engine.
 */

/** The server clamps a wall clock farther than this ahead of its time (server RPC). */
export const HLC_MAX_AHEAD_MS = 5 * 60 * 1000;

const HLC_PATTERN = /^(\d{16})-(\d{6})$/;

export interface HlcValue {
  readonly wallMs: number;
  readonly counter: number;
}

export interface HlcClock {
  readonly hlc: string;
  readonly wallMs: number;
  readonly counter: number;
}

/** Encodes a wall time and counter into canonical HLC text. */
export function encodeHlc(wallMs: number, counter: number): string {
  const wall = Math.max(0, Math.trunc(wallMs));
  const count = Math.max(0, Math.min(999_999, Math.trunc(counter)));
  return `${String(wall).padStart(16, '0')}-${String(count).padStart(6, '0')}`;
}

/** Parses canonical HLC text, or `undefined` when it is malformed. */
export function parseHlc(hlc: string): HlcValue | undefined {
  const match = HLC_PATTERN.exec(hlc);
  if (match === null) return undefined;
  return { wallMs: Number(match[1]), counter: Number(match[2]) };
}

/** Compares two canonical HLC strings by their value, not their JS string sort. */
export function compareHlc(left: string, right: string): number {
  const a = parseHlc(left);
  const b = parseHlc(right);
  if (a === undefined || b === undefined) return left < right ? -1 : left > right ? 1 : 0;
  if (a.wallMs !== b.wallMs) return a.wallMs < b.wallMs ? -1 : 1;
  if (a.counter !== b.counter) return a.counter < b.counter ? -1 : 1;
  return 0;
}

/**
 * Advances a device clock monotonically. A later wall time starts a new counter; an
 * equal or earlier wall time increments the counter, so two events in the same
 * millisecond still order. This is the local side of S6; the clamp is applied on push
 * and again against the server's returned HLC.
 */
export function advanceHlc(last: string | null | undefined, nowMs: number): HlcClock {
  const previous = last === null || last === undefined ? undefined : parseHlc(last);
  if (previous === undefined) {
    return { hlc: encodeHlc(nowMs, 0), wallMs: Math.max(0, Math.trunc(nowMs)), counter: 0 };
  }
  if (nowMs > previous.wallMs) {
    return { hlc: encodeHlc(nowMs, 0), wallMs: Math.trunc(nowMs), counter: 0 };
  }
  const counter = previous.counter >= 999_999 ? 0 : previous.counter + 1;
  const wallMs = previous.counter >= 999_999 ? previous.wallMs + 1 : previous.wallMs;
  return { hlc: encodeHlc(wallMs, counter), wallMs, counter };
}

/**
 * Pulls a wall clock at most `maxAheadMs` past `serverNowMs`, keeping the counter.
 * Mirrors the server's own `v_max_ms` clamp so a badly wrong device clock cannot win
 * indefinitely (S6). A clock behind the server is left alone; sync is not a time
 * authority in the other direction.
 */
export function clampHlc(hlc: string, serverNowMs: number, maxAheadMs = HLC_MAX_AHEAD_MS): string {
  const parsed = parseHlc(hlc);
  if (parsed === undefined) return hlc;
  const ceiling = serverNowMs + maxAheadMs;
  if (parsed.wallMs <= ceiling) return hlc;
  return encodeHlc(ceiling, parsed.counter);
}

/**
 * The device that wins a tie: the server merges on `(hlc, device_id)` and a uuid compares
 * as text, so a higher device id wins an equal HLC. This must be applied wherever the
 * client decides a winner, or two devices with equal clocks diverge permanently.
 */
export function compareHlcOrder(
  leftHlc: string,
  leftDevice: string,
  rightHlc: string,
  rightDevice: string,
): number {
  const byClock = compareHlc(leftHlc, rightHlc);
  if (byClock !== 0) return byClock;
  return leftDevice < rightDevice ? -1 : leftDevice > rightDevice ? 1 : 0;
}

/**
 * The clock a device adopts after a push: the greatest of its own clock, the server
 * time, and the server-returned HLCs. This keeps the local clock ahead of everything
 * it has seen so the next event still orders after the server's last write.
 */
export function adoptServerClock(
  last: string | null | undefined,
  serverTimeMs: number,
  returned: readonly string[],
): HlcClock {
  let reference = last === null || last === undefined ? undefined : parseHlc(last);
  const consider = (candidate: HlcValue | undefined): void => {
    if (candidate === undefined) return;
    if (reference === undefined) {
      reference = candidate;
      return;
    }
    if (
      candidate.wallMs > reference.wallMs ||
      (candidate.wallMs === reference.wallMs && candidate.counter > reference.counter)
    ) {
      reference = candidate;
    }
  };
  consider(parseHlc(encodeHlc(serverTimeMs, 0)));
  for (const hlc of returned) consider(parseHlc(hlc));
  return advanceHlc(encodeHlc(reference?.wallMs ?? 0, reference?.counter ?? 0), serverTimeMs);
}
